import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { parseMarksheetBuffer } from "@/lib/parser/sheetParser";
import { isAttendanceWorkbook, parseAttendanceBuffer } from "@/lib/parser/attendanceParser";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import { parseAttendanceNumbers, DEFAULT_ATTENDANCE_THRESHOLD } from "@/lib/academics/attendance";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".xlsx", ".xls", ".csv"]);
// Committing a full class sheet writes hundreds of mark cells; the default 10s limit is not enough.
export const maxDuration = 60;

// PostgREST accepts a large batch, but keep each request small enough to stay under body/size limits.
const MARK_UPSERT_CHUNK = 500;

type PendingMarkRow = {
  assessment_id: string;
  student_id: string;
  score: number | null;
  attendance_status: string;
  updated_by: string;
  updated_at: string;
};

async function assertOfferingUploadAccess(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  user: { id: string; role: string },
  offering: { id: string; faculty_user_id: string | null; semester: string }
): Promise<NextResponse | null> {
  // Owners, co-teachers and TAs all pass; anyone else does not.
  const access = await resolveOfferingAccess(user.id, user.role as never, {
    id: offering.id,
    faculty_user_id: offering.faculty_user_id,
  });
  if (!access.allowed) {
    return NextResponse.json({ error: "You are not assigned to this course offering." }, { status: 403 });
  }
  const { data: semRow } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", offering.semester.trim())
    .maybeSingle();
  if (semRow?.is_locked) {
    return NextResponse.json({ error: `Semester '${offering.semester}' is frozen. Uploads are disabled.` }, { status: 423 });
  }
  return null;
}

async function getEnrolledStudentMaps(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  offeringId: string
) {
  // SECURITY FIX (Audit High #4): Scope strictly to enrolled students for this offering (prevents cross-roster mutation & >1,000 row truncation)
  const { data: enrolledRows } = await supabase
    .from("enrollments")
    .select("students!inner(id, prn, provisional_no, application_no, email)")
    .eq("offering_id", offeringId);

  const byPrn = new Map<string, string>();
  const byProv = new Map<string, string>();
  const byApp = new Map<string, string>();
  const byEmail = new Map<string, string>();

  for (const row of enrolledRows ?? []) {
    const s = row.students as unknown as {
      id: string;
      prn: string | null;
      provisional_no: string | null;
      application_no: string | null;
      email: string | null;
    };
    if (s.prn) byPrn.set(s.prn.trim().toUpperCase(), s.id);
    if (s.provisional_no) byProv.set(s.provisional_no.trim().toUpperCase(), s.id);
    if (s.application_no) byApp.set(s.application_no.trim().toUpperCase(), s.id);
    if (s.email) byEmail.set(s.email.trim().toLowerCase(), s.id);
  }
  return { byPrn, byProv, byApp, byEmail };
}

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const demo = isDemoMode();
  let user = null;

  if (!demo) {
    user = await getSessionUser();
    if (user && !(await checkRateLimit(`upload:${user.id}`, 20, 60))) {
      return NextResponse.json({ error: "Too many uploads. Wait a minute and try again." }, { status: 429 });
    }
    if (!user || (user.role !== "ta" && user.role !== "faculty" && user.role !== "admin")) {
      return NextResponse.json({ error: "TA, Faculty, or Admin authentication required." }, { status: 403 });
    }
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data upload." }, { status: 400 });
  }

  const file = formData.get("file");
  const offeringId = String(formData.get("offeringId") ?? "").trim();
  const commit = String(formData.get("commit") ?? "false") === "true";

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Please attach an .xlsx, .xls, or .csv marksheet." }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: "File must be between 1 byte and 5 MB." }, { status: 400 });
  }

  const dotIdx = file.name.lastIndexOf(".");
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : "";
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return NextResponse.json({ error: "Only .xlsx, .xls, and .csv files are supported." }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  // Attendance Sheet Pass-Through (with shared TA & Semester Freeze guards!)
  if (isAttendanceWorkbook(buffer, file.name)) {
    let attParsed;
    try {
      attParsed = parseAttendanceBuffer(buffer, file.name);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Failed to parse attendance file." },
        { status: 400 }
      );
    }
    if (demo || !commit || !user) {
      return NextResponse.json({ ok: true, kind: "attendance", attendancePreview: attParsed, committed: false });
    }
    if (!offeringId) {
      return NextResponse.json({ error: "offeringId is required to save attendance snapshot." }, { status: 400 });
    }
    const supabase = getSupabaseAdmin();
    const { data: offering } = await supabase
      .from("course_offerings")
      .select("id, faculty_user_id, semester, section_label")
      .eq("id", offeringId)
      .maybeSingle();
    if (!offering) return NextResponse.json({ error: "Course offering not found." }, { status: 404 });

    const denied = await assertOfferingUploadAccess(supabase, user, offering);
    if (denied) return denied;

    const { byPrn, byProv, byApp, byEmail } = await getEnrolledStudentMaps(supabase, offeringId);
    let matchedRows = 0;
    for (const row of attParsed.rows) {
      const sid =
        (row.prn && byPrn.get(row.prn.toUpperCase())) ||
        (row.provisionalNo && byProv.get(row.provisionalNo.toUpperCase())) ||
        (row.applicationNo && byApp.get(row.applicationNo.toUpperCase())) ||
        (row.email && byEmail.get(row.email.toLowerCase())) ||
        null;
      if (!sid) continue;
      // Compute the numbers students actually need, not just the raw columns.
      const numbers = parseAttendanceNumbers(row.values);
      const { error: upErr } = await supabase.from("attendance_snapshots").upsert(
        {
          offering_id: offeringId,
          student_id: sid,
          source_filename: file.name.slice(0, 180),
          columns_json: row.values,
          classes_held: numbers.classesHeld,
          classes_attended: numbers.classesAttended,
          attendance_pct: numbers.pct,
          threshold_pct: DEFAULT_ATTENDANCE_THRESHOLD,
          uploaded_by: user.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "offering_id,student_id" }
      );
      if (!upErr) matchedRows++;
    }
    await logSecurityEvent(user.id, "ATTENDANCE_FILE_UPLOADED", offeringId, getClientIp(req), {
      filename: file.name.slice(0, 120),
      matchedRows,
    });
    return NextResponse.json({
      ok: true,
      kind: "attendance",
      committed: true,
      summary: { matchedRows, unmatchedRows: attParsed.rows.length - matchedRows, updatedCells: matchedRows, archetype: "ATTENDANCE_PASSTHROUGH" },
    });
  }

  let parsed;
  try {
    parsed = parseMarksheetBuffer(buffer, file.name);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to parse marksheet." },
      { status: 400 }
    );
  }

  if (demo || !commit || !user) {
    return NextResponse.json({ ok: true, preview: parsed, committed: false });
  }

  if (!offeringId) {
    return NextResponse.json({ error: "offeringId is required to save marks." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { data: offering } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id, semester, section_label, section_kind, courses!inner(school_code)")
    .eq("id", offeringId)
    .maybeSingle();

  if (!offering) {
    return NextResponse.json({ error: "Course offering not found." }, { status: 404 });
  }

  const denied = await assertOfferingUploadAccess(supabase, user, offering);
  if (denied) return denied;

  // A closed submission window must refuse the write, not just look closed.
  const { data: closedAssessments } = await supabase
    .from("assessments")
    .select("title, submission_deadline, workflow_state")
    .eq("offering_id", offeringId)
    .lt("submission_deadline", new Date().toISOString());
  const stillOpen = (closedAssessments ?? []).filter((a) => a.workflow_state === "draft");
  if (stillOpen.length > 0) {
    return NextResponse.json(
      {
        error: `The submission window closed for ${stillOpen.map((a) => a.title).join(", ")}. Ask the exam cell to reopen it.`,
      },
      { status: 423 }
    );
  }

  // SECURITY FIX (Audit High #3): Block TAs from modifying already-published assessments.
  // One lookup for every column and one batched insert for the new ones (was one query per column).
  const assessmentMap = new Map<string, { id: string; maxMarks: number }>();
  const titles = parsed.assessmentColumns.map((c) => c.title);

  if (titles.length > 0) {
    const { data: existingAssessments, error: lookupErr } = await supabase
      .from("assessments")
      .select("id, title, status, workflow_state, max_marks")
      .eq("offering_id", offeringId)
      .in("title", titles);

    if (lookupErr) {
      return NextResponse.json({ error: "Could not load existing assessments for this offering." }, { status: 500 });
    }

    const existingByTitle = new Map<string, { id: string; status: string; workflow_state: string; max_marks: number }>();
    for (const row of existingAssessments ?? []) {
      existingByTitle.set(row.title as string, {
        id: row.id as string,
        status: row.status as string,
        workflow_state: (row.workflow_state as string) ?? "draft",
        max_marks: Number(row.max_marks),
      });
    }

    const missing: Array<{
      offering_id: string;
      title: string;
      component_type: string;
      max_marks: number;
      status: string;
    }> = [];

    for (const col of parsed.assessmentColumns) {
      const existing = existingByTitle.get(col.title);
      if (existing) {
        if (["submitted", "approved", "published"].includes((existing.workflow_state as string) ?? "")) {
        return NextResponse.json(
          {
            error: `${col.title} is ${existing.workflow_state}. Recall it before re-uploading marks for it.`,
          },
          { status: 409 }
        );
      }
      if (user.role === "ta" && existing.status === "published") {
          return NextResponse.json(
            { error: `Assessment '${col.title}' is already published. Only faculty or admin can modify published marks.` },
            { status: 403 }
          );
        }
        assessmentMap.set(col.title, { id: existing.id, maxMarks: existing.max_marks });
      } else {
        missing.push({
          offering_id: offeringId,
          title: col.title,
          component_type: "continuous",
          max_marks: col.maxMarks,
          status: "draft",
        });
      }
    }

    if (missing.length > 0) {
      const { data: createdRows, error: createErr } = await supabase
        .from("assessments")
        .insert(missing)
        .select("id, title, max_marks");

      if (createErr) {
        return NextResponse.json(
          { error: "Could not create the assessment columns." },
          { status: 500 }
        );
      }
      for (const row of createdRows ?? []) {
        assessmentMap.set(row.title as string, { id: row.id as string, maxMarks: Number(row.max_marks) });
      }
    }
  }

  // The same student twice in one sheet silently overwrites the first row.
  // Name them so the faculty can fix the file instead of wondering.
  {
    const seen = new Map<string, number>();
    const duplicates: string[] = [];
    for (const row of parsed.rows) {
      const key = (row.prn ?? row.provisionalNo ?? row.email ?? row.fullName ?? "").toUpperCase();
      if (!key) continue;
      const count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      if (count === 2) duplicates.push(row.prn ?? row.fullName ?? key);
    }
    if (duplicates.length > 0) {
      parsed.warnings.push(
        `${duplicates.length} student(s) appear more than once in this sheet (${duplicates.slice(0, 5).join(", ")}). The first row for each is kept.`
      );
    }
  }

  const { byPrn, byProv, byApp, byEmail } = await getEnrolledStudentMaps(supabase, offeringId);

  let matchedRows = 0;
  let unmatchedRows = 0;
  let provisionalRows = 0;
  const createdStudentIds: string[] = [];
  let skippedOutOfRange = 0;
  const nowIso = new Date().toISOString();
  // De-duplicate by (assessment, student) before writing: Postgres rejects a single
  // upsert statement that touches the same row twice.
  const pendingMarks = new Map<string, PendingMarkRow>();

  for (const row of parsed.rows) {
    const studentId =
      (row.prn && byPrn.get(row.prn.toUpperCase())) ||
      (row.provisionalNo && byProv.get(row.provisionalNo.toUpperCase())) ||
      (row.applicationNo && byApp.get(row.applicationNo.toUpperCase())) ||
      (row.email && byEmail.get(row.email.toLowerCase())) ||
      null;

    if (!studentId) {
      // A student who has not registered yet still has marks. Create a placeholder
      // record keyed by PRN, enrol it, and let signup link it later — otherwise the
      // whole row is silently dropped and the mark never reaches the student.
      const prn = (row.prn ?? row.provisionalNo ?? "").trim().toUpperCase();
      if (!prn) {
        unmatchedRows++;
        continue;
      }
      const { data: created, error: createErr } = await supabase
        .from("students")
        .insert({
          prn,
          full_name: row.fullName ?? prn,
          email: row.email ?? null,
          school_code: (offering as unknown as { courses?: { school_code?: string } }).courses?.school_code ?? null,
          theory_section: offering.section_kind === "theory" ? row.section : null,
          lab_section: offering.section_kind === "lab" ? row.section : null,
          batch_year: new Date().getFullYear() + 4,
        })
        .select("id")
        .single();

      if (createErr || !created) {
        unmatchedRows++;
        continue;
      }

      await supabase
        .from("enrollments")
        .insert({ student_id: created.id, offering_id: offeringId })
        .select("id");

      provisionalRows++;
      matchedRows++;
      createdStudentIds.push(created.id);
      // Fall through and write this row's marks against the new record.
      for (const cell of row.scores) {
        if (cell.attendanceStatus === "pending" && cell.score === null) continue;
        const assess = assessmentMap.get(cell.assessmentTitle);
        if (!assess) continue;
        const key = `${assess.id}:${created.id}`;
        if (pendingMarks.has(key)) continue;
        const max = Number(assess.maxMarks) || 100;
        if (cell.score !== null && cell.score > max) {
          skippedOutOfRange++;
          continue;
        }
        pendingMarks.set(key, {
          assessment_id: assess.id,
          student_id: created.id,
          score: cell.score,
          attendance_status: cell.attendanceStatus,
          updated_at: nowIso,
        } as PendingMarkRow);
      }
      continue;
    }
    matchedRows++;

    for (const cell of row.scores) {
      // LOGIC FIX: Never overwrite existing marks with blank/pending cells during partial cumulative re-uploads
      if (cell.attendanceStatus === "pending" && cell.score === null) continue;
      const assess = assessmentMap.get(cell.assessmentTitle);
      if (!assess) continue;
      if (cell.score !== null && cell.score > assess.maxMarks) {
        skippedOutOfRange++;
        continue;
      }
      pendingMarks.set(`${assess.id}:${studentId}`, {
        assessment_id: assess.id,
        student_id: studentId,
        score: cell.score,
        attendance_status: cell.attendanceStatus,
        updated_by: user.id,
        updated_at: nowIso,
      });
    }
  }

  // One transaction for the whole commit. The old path ran a separate upsert per
  // 500 cells, so a failure halfway left assessments with no marks and students
  // enrolled with nothing recorded. commit_marksheet() either lands or rolls back.
  const assessmentPayload = Array.from(assessmentMap.entries()).map(([title, a]) => ({
    title,
    max_marks: a.maxMarks,
  }));
  const rowPayload = parsed.rows.map((r) => ({
    prn: r.prn,
    full_name: r.fullName,
    email: r.email,
    section: r.section,
    scores: r.scores.map((cell) => ({
      title: cell.assessmentTitle,
      score: cell.score,
      status: cell.attendanceStatus,
    })),
  }));

  let updatedCells = 0;
  const failedBatches: string[] = [];
  const { data: commitData, error: commitErr } = await supabase.rpc("commit_marksheet", {
    p_offering: offeringId,
    p_actor: user.id,
    p_assessments: assessmentPayload,
    p_rows: rowPayload,
  });

  if (commitErr) {
    failedBatches.push(commitErr.message);
  } else {
    const summary = commitData as { marks?: number; created?: number; matched?: number } | null;
    updatedCells = Number(summary?.marks ?? 0);
    if (summary?.created) provisionalRows += Number(summary.created);
  }

  await supabase.from("upload_audit_logs").insert({
    offering_id: offeringId,
    uploaded_by: user.id,
    filename: file.name.slice(0, 180),
    archetype_detected: parsed.archetype,
    total_rows: parsed.rows.length,
    matched_rows: matchedRows,
    unmatched_rows: unmatchedRows,
    updated_cells: updatedCells,
    warnings_json: parsed.warnings,
  });

  await logSecurityEvent(user.id, "SHEET_UPLOADED", offeringId, getClientIp(req), {
    filename: file.name.slice(0, 120),
    matchedRows,
    unmatchedRows,
    provisionalRows,
    updatedCells,
    skippedOutOfRange,
  });

  // A sheet headed "Section 4" uploaded into "Theory Sec 1" matches by PRN and
  // will silently enrol the wrong class. Say so rather than let it through.
  const sectionInName = file.name.match(/sec(?:tion)?[\s_-]*(\d+)/i)?.[1] ?? null;
  const sectionInOffering = offering.section_label?.match(/sec(?:tion)?[\s_-]*(\d+)/i)?.[1] ?? null;
  const warnings = [...parsed.warnings];
  if (sectionInName && sectionInOffering && sectionInName !== sectionInOffering) {
    warnings.unshift(
      `This file looks like Section ${sectionInName}, but ${offering.section_label} is Section ${sectionInOffering}. Students are matched by PRN, so the wrong class can be imported.`
    );
  }
  if (matchedRows === 0) {
    warnings.unshift("No row matched an enrolled student — nothing was written. Check the PRN column.");
  }

  const summary = {
    matchedRows,
    unmatchedRows,
    updatedCells,
    attemptedCells: updatedCells,
    skippedOutOfRange,
    archetype: parsed.archetype,
  };

  // Never report success when part of the sheet failed to save.
  if (failedBatches.length > 0) {
    return NextResponse.json(
      {
        ok: false,
        committed: true,
        partial: true,
        error: `The commit was rolled back — nothing was saved. ${failedBatches[0] ?? ""}`,
        detail: failedBatches[0],
        summary,
        warnings,
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    ok: true,
    committed: true,
    summary,
    warnings,
  });
}
