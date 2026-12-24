import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase";
import { requireRoles, jsonError } from "@/lib/auth/guard";
import { getClientIp, logSecurityEvent } from "@/lib/auth/session";
import { fetchAllRows } from "@/lib/db/paged";
import { parseMarksheetBuffer } from "@/lib/parser/sheetParser";

type Ctx = { params: Promise<{ id: string }> };

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".xlsx", ".xls", ".csv"]);
const CHUNK = 200;

interface RosterRow {
  prn: string | null;
  provisionalNo: string | null;
  applicationNo: string | null;
  email: string | null;
  fullName: string | null;
  section: string | null;
}

interface PlannedRow extends RosterRow {
  action: "existing" | "create" | "enrolled" | "skip";
  reason?: string;
}

function identityKeys(row: RosterRow): string[] {
  const keys: string[] = [];
  if (row.prn) keys.push(`prn:${row.prn.trim().toUpperCase()}`);
  if (row.provisionalNo) keys.push(`prov:${row.provisionalNo.trim().toUpperCase()}`);
  if (row.applicationNo) keys.push(`app:${row.applicationNo.trim().toUpperCase()}`);
  if (row.email) keys.push(`email:${row.email.trim().toLowerCase()}`);
  return keys;
}

/** Batch-year guess: "2025SCDS0042" was admitted in 2025, so graduates in 2029. */
function batchYearFor(prn: string | null): number {
  const match = prn?.match(/^(\d{4})/);
  const admissionYear = match ? Number(match[1]) : new Date().getFullYear();
  return admissionYear + 4;
}

/**
 * POST /api/admin/offerings/[id]/roster
 *
 * multipart: file (.xlsx/.xls/.csv), commit ("true" to write, anything else to preview)
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  const guard = await requireRoles(req, ["admin", "exam_cell"]);
  if (guard instanceof NextResponse) return guard;

  const { id: offeringId } = await ctx.params;
  if (!z.string().uuid().safeParse(offeringId).success) return jsonError("Invalid offering id.");
  const supabase = getSupabaseAdmin();

  const { data: offering, error: offErr } = await supabase
    .from("course_offerings")
    .select("id, semester, section_label, section_kind, courses!inner(id, code, title, school_code)")
    .eq("id", offeringId)
    .maybeSingle();

  if (offErr) return jsonError("Could not load offering.", 500);
  if (!offering) return jsonError("Offering not found.", 404);

  const course = (offering as unknown as { courses: { school_code: string; code: string } }).courses;
  const semester = (offering as { semester: string }).semester;

  const { data: semRow, error: semErr } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", semester.trim())
    .maybeSingle();
  if (semErr) return jsonError("Could not check semester lock status.", 500);
  if (semRow?.is_locked) {
    return NextResponse.json({ error: `Semester '${semester}' is frozen. Roster import is closed.` }, { status: 423 });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return jsonError("Expected multipart/form-data.");
  }

  const file = formData.get("file");
  const commit = String(formData.get("commit") ?? "false") === "true";
  if (!(file instanceof File)) return jsonError("Attach a roster .xlsx, .xls or .csv file.");
  if (file.size === 0 || file.size > MAX_FILE_BYTES) return jsonError("File must be between 1 byte and 5 MB.");
  const dotIdx = file.name.lastIndexOf(".");
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : "";
  if (!ALLOWED_EXTENSIONS.has(ext)) return jsonError("Only .xlsx, .xls, and .csv files are supported.");

  const buffer = Buffer.from(await file.arrayBuffer());

  let parsed;
  try {
    parsed = parseMarksheetBuffer(buffer, file.name, { allowZeroAssessments: true });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "Could not read the roster file.");
  }

  const rows: RosterRow[] = parsed.rows
    .map((r) => ({
      prn: r.prn ? r.prn.trim().toUpperCase() : null,
      provisionalNo: r.provisionalNo ? r.provisionalNo.trim().toUpperCase() : null,
      applicationNo: r.applicationNo ? r.applicationNo.trim().toUpperCase() : null,
      email: r.email ? r.email.trim().toLowerCase() : null,
      fullName: r.fullName,
      section: r.section,
    }))
    .filter((r) => r.prn || r.provisionalNo || r.applicationNo || r.email || r.fullName);

  if (rows.length === 0) return jsonError("No student rows found in that file.");

  // ---- resolve which rows already exist -------------------------------------
  const existing = new Map<string, string>(); // identity key -> student id
  const alreadyEnrolled = new Set<string>();

  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const prns = slice.map((r) => r.prn).filter(Boolean) as string[];
    const provs = slice.map((r) => r.provisionalNo).filter(Boolean) as string[];
    const apps = slice.map((r) => r.applicationNo).filter(Boolean) as string[];
    const emails = slice.map((r) => r.email).filter(Boolean) as string[];

    const queries: Array<PromiseLike<{ data: unknown[] | null; error: unknown }>> = [];
    if (prns.length) queries.push(supabase.from("students").select("id, prn").in("prn", prns));
    if (provs.length) queries.push(supabase.from("students").select("id, provisional_no").in("provisional_no", provs));
    if (apps.length) queries.push(supabase.from("students").select("id, application_no").in("application_no", apps));
    if (emails.length) queries.push(supabase.from("students").select("id, email").in("email", emails));

    const results = await Promise.all(queries);
    for (const res of results) {
      if (res.error) return jsonError("Could not look up existing roster entries.", 500);
      for (const raw of res.data ?? []) {
        const s = raw as { id: string; prn?: string; provisional_no?: string; application_no?: string; email?: string };
        if (s.prn) existing.set(`prn:${s.prn.toUpperCase()}`, s.id);
        if (s.provisional_no) existing.set(`prov:${s.provisional_no.toUpperCase()}`, s.id);
        if (s.application_no) existing.set(`app:${s.application_no.toUpperCase()}`, s.id);
        if (s.email) existing.set(`email:${s.email.toLowerCase()}`, s.id);
      }
    }
  }

  let enrolmentRows: Array<{ id: string; student_id: string }>;
  try {
    enrolmentRows = await fetchAllRows<{ id: string; student_id: string }>((from, to) =>
      supabase.from("enrollments").select("id, student_id").eq("offering_id", offeringId).order("id").range(from, to)
    );
  } catch {
    return jsonError("Could not load existing enrolments.", 500);
  }
  for (const row of enrolmentRows) alreadyEnrolled.add(row.student_id);

  const seenNewKeys = new Set<string>();
  const plan: PlannedRow[] = rows.map((row) => {
    const keys = identityKeys(row);
    const found = keys.map((k) => existing.get(k)).find(Boolean);
    if (found) {
      return { ...row, action: alreadyEnrolled.has(found) ? "skip" : "enrolled", reason: alreadyEnrolled.has(found) ? "already enrolled" : undefined };
    }
    if (!row.fullName) return { ...row, action: "skip", reason: "no name and no match" };
    if (keys.some((k) => seenNewKeys.has(k))) {
      return { ...row, action: "skip", reason: "duplicate row in file" };
    }
    for (const k of keys) seenNewKeys.add(k);
    return { ...row, action: "create" };
  });

  const counts = {
    totalRows: rows.length,
    existing: plan.filter((p) => p.action === "enrolled").length,
    toCreate: plan.filter((p) => p.action === "create").length,
    alreadyEnrolled: plan.filter((p) => p.action === "skip").length,
  };

  if (!commit) {
    return NextResponse.json({
      ok: true,
      committed: false,
      counts,
      preview: plan.slice(0, 25),
      warnings: parsed.warnings,
    });
  }

  // ---- commit ---------------------------------------------------------------
  let created = 0;
  let enrolled = 0;
  const errors: string[] = [];

  // 1. Create the students that do not exist yet, in chunks.
  const toCreate = plan.filter((p) => p.action === "create");
  for (let i = 0; i < toCreate.length; i += CHUNK) {
    const slice = toCreate.slice(i, i + CHUNK).map((row) => ({
      email: row.email,
      full_name: row.fullName as string,
      school_code: course.school_code,
      batch_year: batchYearFor(row.prn),
      application_no: row.applicationNo,
      provisional_no: row.provisionalNo,
      prn: row.prn,
      // A lab import must not overwrite the theory section (and vice versa).
      theory_section: offering.section_kind === "theory" ? row.section : null,
      lab_section: offering.section_kind === "lab" ? row.section : null,
    }));

    const { data: inserted, error } = await supabase
      .from("students")
      .insert(slice)
      .select("id, prn, email, provisional_no, application_no");

    if (error) {
      // One bad row (usually a duplicate PRN) must not lose the whole batch:
      // fall back to one-by-one so the rest still import.
      for (const row of slice) {
        const { data: one, error: rowErr } = await supabase
          .from("students")
          .insert(row)
          .select("id, prn, email, provisional_no, application_no")
          .single();
        if (rowErr) {
          errors.push(`${row.prn || row.email || row.full_name}: could not be saved`);
          continue;
        }
        created++;
        if (one.prn) existing.set(`prn:${(one.prn as string).toUpperCase()}`, one.id as string);
        if (one.email) existing.set(`email:${(one.email as string).toLowerCase()}`, one.id as string);
        if (one.provisional_no) existing.set(`prov:${(one.provisional_no as string).toUpperCase()}`, one.id as string);
        if (one.application_no) existing.set(`app:${(one.application_no as string).toUpperCase()}`, one.id as string);
      }
      continue;
    }

    for (const one of inserted ?? []) {
      created++;
      if (one.prn) existing.set(`prn:${(one.prn as string).toUpperCase()}`, one.id as string);
      if (one.email) existing.set(`email:${(one.email as string).toLowerCase()}`, one.id as string);
      if (one.provisional_no) existing.set(`prov:${(one.provisional_no as string).toUpperCase()}`, one.id as string);
      if (one.application_no) existing.set(`app:${(one.application_no as string).toUpperCase()}`, one.id as string);
    }
  }

  // 2. Enrol everyone we can now resolve.
  const enrolmentRowsToInsert: Array<{ student_id: string; offering_id: string }> = [];
  const seen = new Set<string>();
  for (const row of plan) {
    if (row.action === "skip") continue;
    const keys = identityKeys(row);
    const studentId = keys.map((k) => existing.get(k)).find(Boolean);
    if (!studentId || seen.has(studentId)) continue;
    seen.add(studentId);
    enrolmentRowsToInsert.push({ student_id: studentId, offering_id: offeringId });
  }

  for (let i = 0; i < enrolmentRowsToInsert.length; i += CHUNK) {
    const slice = enrolmentRowsToInsert.slice(i, i + CHUNK);
    const { error } = await supabase
      .from("enrollments")
      .upsert(slice, { onConflict: "student_id,offering_id", ignoreDuplicates: true });
    if (error) errors.push("Could not save a batch of enrolments.");
    else enrolled += slice.length;
  }

  await logSecurityEvent(guard.id, "ROSTER_IMPORTED", offeringId, getClientIp(req), {
    filename: file.name.slice(0, 120),
    created,
    enrolled,
    errors: errors.length,
  });

  return NextResponse.json({
    ok: true,
    committed: true,
    counts: { ...counts, created, enrolled, errors: errors.length },
    errors: errors.slice(0, 20),
    warnings: parsed.warnings,
  });
}
