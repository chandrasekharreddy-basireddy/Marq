import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import { duplicateAssessmentTitles } from "@/lib/academics/planTitles";

export const maxDuration = 30;

const schema = z.object({
  groups: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        weightPct: z.number().min(0).max(100),
        bestOfN: z.number().int().min(1).max(20).nullable().optional(),
        assessments: z
          .array(
            z.object({
              title: z.string().trim().min(1).max(80),
              maxMarks: z.number().positive().max(500),
            })
          )
          .min(1),
      })
    )
    .min(1),
});

type Ctx = { params: Promise<{ id: string }> };

/**
 * Saves the assessment plan for an offering: which columns belong to which group,
 * the group's share of the course, and how many count.
 *
 * The gate is here rather than in the browser: a plan whose groups do not add up
 * to 100 is refused, because a course scored out of 85 or 115 produces grades
 * nobody can defend.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  if (!verifyCsrfOrigin(req)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  if (isDemoMode()) return NextResponse.json({ ok: true, demo: true });

  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  // A teaching assistant marks work; they do not decide what it is worth.
  if (!["faculty", "admin", "exam_cell"].includes(user.role)) {
    return NextResponse.json({ error: "Faculty access required." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "A plan with groups and weights is required." }, { status: 400 });

  // Marks arrive through the term — quizzes now, mid-terms later — so a plan may
  // be partial. It may never exceed 100, and the final publish needs it at 100.
  const total = parsed.data.groups.reduce((sum, g) => sum + g.weightPct, 0);
  if (total > 100.01) {
    return NextResponse.json(
      { error: `The groups add up to ${total}%, which is over 100%.` },
      { status: 400 }
    );
  }
  for (const group of parsed.data.groups) {
    const best = group.bestOfN ?? group.assessments.length;
    if (best > group.assessments.length) {
      return NextResponse.json(
        { error: `${group.name}: cannot take the best ${best} of ${group.assessments.length}.` },
        { status: 400 }
      );
    }
  }

  // One assessment, one group. The plan is written by title, so a title that
  // appears twice moves the same assessment row twice: the later group takes it,
  // the earlier one is saved empty, its weight drops out of the course total and
  // the course can never be complete again.
  const titles = parsed.data.groups.flatMap((g) => g.assessments.map((a) => a.title));
  const duplicateTitles = duplicateAssessmentTitles(titles);
  if (duplicateTitles.length > 0) {
    return NextResponse.json(
      {
        error: `"${duplicateTitles[0]}" appears more than once in this plan. Each assessment belongs to one group.`,
        duplicates: duplicateTitles,
      },
      { status: 400 }
    );
  }

  const { id: offeringId } = await ctx.params;
  const supabase = getSupabaseAdmin();

  const { data: offering } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id, semester, courses!inner(school_code)")
    .eq("id", offeringId)
    .maybeSingle();
  if (!offering) return NextResponse.json({ error: "Offering not found." }, { status: 404 });

  if (user.role === "faculty" || user.role === "ta") {
    const access = await resolveOfferingAccess(
      user.id,
      user.role,
      {
        id: offering.id as string,
        faculty_user_id: offering.faculty_user_id as string | null,
        school_code: (offering.courses as unknown as { school_code: string }).school_code,
      },
      user.schoolCode
    );
    if (!access.allowed) return NextResponse.json({ error: "You are not assigned to this offering." }, { status: 403 });
  }

  // A frozen semester accepts no new results and no rewritten weights.
  {
    const { data: term } = await supabase
      .from("semesters")
      .select("is_locked")
      .eq("name", offering.semester.trim())
      .maybeSingle();
    if (term?.is_locked) {
      return NextResponse.json(
        { error: `${offering.semester} is frozen. Ask the exam cell to reopen it.` },
        { status: 423 }
      );
    }
  }

  // Everything that can refuse this request is settled before anything is
  // removed. A 409 used to arrive after the old plan had already been deleted,
  // leaving the course with no plan at all.
  const { data: oldGroups } = await supabase
    .from("assessment_groups")
    .select("id")
    .eq("offering_id", offeringId);
  const oldGroupIds = (oldGroups ?? []).map((g) => g.id as string);

  const { data: existingRows, error: existingErr } = await supabase
    .from("assessments")
    .select("id, title, workflow_state, group_id")
    .eq("offering_id", offeringId)
    .in("title", titles);
  if (existingErr) {
    return NextResponse.json({ error: "Could not read the current assessments." }, { status: 500 });
  }

  const byTitle = new Map<string, { id: string; workflow_state: string | null; group_id: string | null }>();
  for (const row of existingRows ?? []) {
    byTitle.set(row.title as string, {
      id: row.id as string,
      workflow_state: (row.workflow_state as string) ?? null,
      group_id: (row.group_id as string) ?? null,
    });
  }
  for (const [title, row] of byTitle) {
    if (["submitted", "approved", "published"].includes(row.workflow_state ?? "")) {
      return NextResponse.json(
        { error: `"${title}" is already ${row.workflow_state}. Recall it before changing the plan.` },
        { status: 409 }
      );
    }
  }

  // Write the new plan first and retire the old groups only once it is saved,
  // so a failure part-way leaves the previous plan intact.
  const createdGroupIds: string[] = [];
  const movedAssessments: Array<{ id: string; group_id: string | null }> = [];
  const rollback = async () => {
    for (const row of movedAssessments) {
      await supabase.from("assessments").update({ group_id: row.group_id }).eq("id", row.id);
    }
    if (createdGroupIds.length > 0) {
      await supabase.from("assessment_groups").delete().in("id", createdGroupIds);
    }
  };

  let position = 0;
  for (const group of parsed.data.groups) {
    const { data: created, error: groupErr } = await supabase
      .from("assessment_groups")
      .insert({
        offering_id: offeringId,
        name: group.name,
        weight_pct: group.weightPct,
        best_of_n: group.bestOfN ?? group.assessments.length,
        position: position++,
      })
      .select("id")
      .single();

    if (groupErr || !created) {
      await rollback();
      return NextResponse.json({ error: `Could not save the group "${group.name}".` }, { status: 500 });
    }
    createdGroupIds.push(created.id as string);

    for (const assessment of group.assessments) {
      const existing = byTitle.get(assessment.title);

      if (existing) {
        movedAssessments.push({ id: existing.id, group_id: existing.group_id });
        const { error: updErr } = await supabase
          .from("assessments")
          .update({ max_marks: assessment.maxMarks, group_id: created.id })
          .eq("id", existing.id);
        if (updErr) {
          await rollback();
          return NextResponse.json({ error: `Could not update "${assessment.title}".` }, { status: 500 });
        }
      } else {
        const { error: insErr } = await supabase.from("assessments").insert({
          offering_id: offeringId,
          title: assessment.title,
          max_marks: assessment.maxMarks,
          weightage_pct: 0,
          component_type: "continuous",
          status: "draft",
          workflow_state: "draft",
          group_id: created.id,
        });
        if (insErr) {
          await rollback();
          return NextResponse.json({ error: `Could not add "${assessment.title}".` }, { status: 500 });
        }
      }
    }
  }

  // The new plan is in place; drop the groups it replaced.
  if (oldGroupIds.length > 0) {
    await supabase.from("assessment_groups").delete().in("id", oldGroupIds);
  }

  return NextResponse.json({
    ok: true,
    groups: parsed.data.groups.length,
    total,
    complete: Math.abs(total - 100) < 0.01,
  });
}

/** The plan as it stands, so the gate can open pre-filled. */
export async function GET(req: NextRequest, ctx: Ctx) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  const { id: offeringId } = await ctx.params;
  const supabase = getSupabaseAdmin();

  const { data: offering } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id, courses!inner(school_code)")
    .eq("id", offeringId)
    .maybeSingle();
  if (!offering) return NextResponse.json({ error: "Offering not found." }, { status: 404 });

  // The plan names every assessment in the course, so only people attached to
  // the course may read it.
  const access = await resolveOfferingAccess(
    user.id,
    user.role,
    {
      id: offering.id as string,
      faculty_user_id: offering.faculty_user_id as string | null,
      school_code: (offering.courses as unknown as { school_code: string }).school_code,
    },
    user.schoolCode
  );
  if (!access.allowed) {
    return NextResponse.json({ error: "You are not assigned to this offering." }, { status: 403 });
  }

  const [{ data: groups }, { data: assessments }] = await Promise.all([
    supabase
      .from("assessment_groups")
      .select("id, name, weight_pct, best_of_n, position")
      .eq("offering_id", offeringId)
      .order("position"),
    supabase
      .from("assessments")
      .select("id, title, max_marks, group_id, workflow_state")
      .eq("offering_id", offeringId)
      .order("created_at"),
  ]);

  return NextResponse.json({
    total: (groups ?? []).reduce((sum, g) => sum + Number(g.weight_pct), 0),
    groups: (groups ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      weightPct: Number(g.weight_pct),
      bestOfN: g.best_of_n,
      assessments: (assessments ?? [])
        .filter((a) => a.group_id === g.id)
        .map((a) => ({ title: a.title, maxMarks: Number(a.max_marks), state: a.workflow_state })),
    })),
    ungrouped: (assessments ?? [])
      .filter((a) => !a.group_id)
      .map((a) => ({ title: a.title, maxMarks: Number(a.max_marks), state: a.workflow_state })),
  }, { headers: { "Cache-Control": "no-store, private" } });
}
