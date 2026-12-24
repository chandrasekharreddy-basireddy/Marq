import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";
import { fetchAllRows } from "@/lib/db/paged";
import { parseMarksheetBuffer } from "@/lib/parser/sheetParser";
import { isAttendanceWorkbook, parseAttendanceBuffer } from "@/lib/parser/attendanceParser";
import { resolveOfferingAccess } from "@/lib/auth/offeringAccess";
import { parseAttendanceNumbers, DEFAULT_ATTENDANCE_THRESHOLD } from "@/lib/academics/attendance";
import type { Role } from "@/lib/auth/permissions";
import type { TablesInsert } from "@/lib/db/database.types";
import { reportServerError } from "@/lib/observability/sentry";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".xlsx", ".xls", ".csv"]);
const UPSERT_CHUNK = 200;
// Committing a full class sheet writes hundreds of mark cells; the default 10s limit is not enough.
export const maxDuration = 60;

async function assertOfferingUploadAccess(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  user: { id: string; role: Role; schoolCode: string | null },
  offering: { id: string; faculty_user_id: string | null; semester: string; school_code?: string | null }
): Promise<NextResponse | null> {
  // Owners, co-teachers and TAs all pass; anyone else does not.
  const access = await resolveOfferingAccess(
    user.id,
    user.role,
    {
      id: offering.id,
      faculty_user_id: offering.faculty_user_id,
      school_code: offering.school_code,
    },
    user.schoolCode
  );
  if (!access.allowed) {
    return NextResponse.json({ error: "You are not assigned to this course offering." }, { status: 403 });
  }
  const { data: semRow, error: semErr } = await supabase
    .from("semesters")
    .select("is_locked")
    .eq("name", offering.semester.trim())
    .maybeSingle();
  if (semErr) {
    return NextResponse.json({ error: "Could not check semester lock status." }, { status: 500 });
  }
  if (semRow?.is_locked) {
    return NextResponse.json({ error: `Semester '${offering.semester}' is frozen. Uploads are disabled.` }, { status: 423 });
  }
  return null;
}

async function getEnrolledStudentMaps(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  offeringId: string
) {
  // Scope strictly to enrolled students for this offering and page past PostgREST's 1000-row cap.
  const enrolledRows = await fetchAllRows((from, to) =>
    supabase
      .from("enrollments")
      .select("id, students!inner(id, prn, provisional_no, application_no, email)")
      .eq("offering_id", offeringId)
      .order("id")
      .range(from, to)
  );

  const byPrn = new Map<string, string>();
  const byProv = new Map<string, string>();
  const byApp = new Map<string, string>();
  const byEmail = new Map<string, string>();

  for (const row of enrolledRows) {
    const s = row.students;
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
  let user: Awaited<ReturnType<typeof getSessionUser>> = null;

  if (!demo) {
    user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (user.role !== "ta" && user.role !== "faculty" && user.role !== "admin") {
      return NextResponse.json({ error: "TA, Faculty, or Admin authentication required." }, { status: 403 });
    }
    if (!(await checkRateLimit(`upload:${user.id}`, 20, 60))) {
      return NextResponse.json({ error: "Too many uploads. Wait a minute and try again." }, { status: 429 });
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

  // Attendance Sheet Pass-Through (with shared TA & Semester Freeze guards)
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
    const { data: offering, error: offErr } = await supabase
      .from("course_offerings")
      .select("id, faculty_user_id, semester, section_label, courses!inner(school_code)")
      .eq("id", offeringId)
      .maybeSingle();
    if (offErr) return NextResponse.json({ error: "Could not load course offering." }, { status: 500 });
    if (!offering) return NextResponse.json({ error: "Course offering not found." }, { status: 404 });

    const denied = await assertOfferingUploadAccess(supabase, user, {
      id: offering.id,
      faculty_user_id: offering.faculty_user_id,
      semester: offering.semester,
      school_code: offering.courses.school_code,
    });
    if (denied) return denied;

    let maps;
    try {
      maps = await getEnrolledStudentMaps(supabase, offeringId);
    } catch (err) {
      reportServerError(err, { area: "upload", operation: "attendance_roster_load", offeringId });
      return NextResponse.json({ error: "Could not load enrolled roster." }, { status: 500 });
    }
    const { byPrn, byProv, byApp, byEmail } = maps;
    const seen = new Set<string>();
    const payloads: Array<TablesInsert<"attendance_snapshots">> = [];
    for (const row of attParsed.rows) {
      const sid =
        (row.prn && byPrn.get(row.prn.toUpperCase())) ||
        (row.provisionalNo && byProv.get(row.provisionalNo.toUpperCase())) ||
        (row.applicationNo && byApp.get(row.applicationNo.toUpperCase())) ||
        (row.email && byEmail.get(row.email.toLowerCase())) ||
        null;
      if (!sid || seen.has(sid)) continue;
      seen.add(sid);
      const numbers = parseAttendanceNumbers(row.values);
      payloads.push({
        offering_id: offeringId,
        student_id: sid,
        source_filename: file.name.slice(0, 180),
        columns_json: row.values as unknown as TablesInsert<"attendance_snapshots">["columns_json"],
        classes_held: numbers.classesHeld,
        classes_attended: numbers.classesAttended,
        attendance_pct: numbers.pct,
        threshold_pct: DEFAULT_ATTENDANCE_THRESHOLD,
        uploaded_by: user.id,
        updated_at: new Date().toISOString(),
      });
    }

    let matchedRows = 0;
    for (let i = 0; i < payloads.length; i += UPSERT_CHUNK) {
      const slice = payloads.slice(i, i + UPSERT_CHUNK);
      const { error: upErr } = await supabase
        .from("attendance_snapshots")
        .upsert(slice, { onConflict: "offering_id,student_id" });
      if (upErr) {
        reportServerError(upErr, { area: "upload", operation: "attendance_snapshot_upsert", offeringId });
        return NextResponse.json({ error: "Could not save attendance snapshots." }, { status: 500 });
      }
      matchedRows += slice.length;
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
  const { data: offering, error: offErr } = await supabase
    .from("course_offerings")
    .select("id, faculty_user_id, semester, section_label, courses!inner(school_code)")
    .eq("id", offeringId)
    .maybeSingle();

  if (offErr) {
    return NextResponse.json({ error: "Could not load course offering." }, { status: 500 });
  }
  if (!offering) {
    return NextResponse.json({ error: "Course offering not found." }, { status: 404 });
  }

  const denied = await assertOfferingUploadAccess(supabase, user, {
    id: offering.id,
    faculty_user_id: offering.faculty_user_id,
    semester: offering.semester,
    school_code: offering.courses.school_code,
  });
  if (denied) return denied;

  // Validate existing assessment states and deadlines for the columns being uploaded
  // (case-folded), without pre-inserting draft rows outside the commit_marksheet transaction.
  const normKey = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
  const uploadedKeys = new Set(parsed.assessmentColumns.map((c) => normKey(c.title)));
  const assessmentMap = new Map<string, { title: string; maxMarks: number }>();

  const { data: existingAssessments, error: lookupErr } = await supabase
    .from("assessments")
    .select("id, title, status, workflow_state, max_marks, submission_deadline")
    .eq("offering_id", offeringId);

  if (lookupErr) {
    return NextResponse.json({ error: "Could not load existing assessments for this offering." }, { status: 500 });
  }

  const existingByKey = new Map<
    string,
    { id: string; title: string; status: string; workflow_state: string; max_marks: number; submission_deadline: string | null }
  >();
  for (const row of existingAssessments ?? []) {
    existingByKey.set(normKey(row.title as string), {
      id: row.id as string,
      title: row.title as string,
      status: row.status as string,
      workflow_state: (row.workflow_state as string) ?? "draft",
      max_marks: Number(row.max_marks),
      submission_deadline: (row.submission_deadline as string) ?? null,
    });
  }

  const nowMs = Date.now();
  const closedTargeted: string[] = [];
  for (const col of parsed.assessmentColumns) {
    const existing = existingByKey.get(normKey(col.title));
    if (existing) {
      const effectiveState = existing.status === "published" ? "published" : existing.workflow_state;
      if (["submitted", "approved", "published"].includes(effectiveState)) {
        return NextResponse.json(
          {
            error: `${existing.title} is ${effectiveState}. Recall it before re-uploading marks for it.`,
          },
          { status: 409 }
        );
      }
      if (existing.submission_deadline && new Date(existing.submission_deadline).getTime() < nowMs && uploadedKeys.has(normKey(col.title))) {
        closedTargeted.push(existing.title);
      }
      assessmentMap.set(col.title, { title: existing.title, maxMarks: existing.max_marks });
    } else {
      assessmentMap.set(col.title, { title: col.title, maxMarks: col.maxMarks });
    }
  }
  if (closedTargeted.length > 0) {
    return NextResponse.json(
      {
        error: `The submission window closed for ${closedTargeted.join(", ")}. Ask the exam cell to reopen it.`,
      },
      { status: 423 }
    );
  }

  // Warn about duplicate rows in the sheet.
  {
    const seen = new Map<string, number>();
    const duplicates: string[] = [];
    for (const row of parsed.rows) {
      const key = (row.prn ?? row.provisionalNo ?? row.applicationNo ?? row.email ?? row.fullName ?? "").toUpperCase();
      if (!key) continue;
      const count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      if (count === 2) duplicates.push(row.prn ?? row.provisionalNo ?? row.fullName ?? key);
    }
    if (duplicates.length > 0) {
      parsed.warnings.push(
        `${duplicates.length} student(s) appear more than once in this sheet (${duplicates.slice(0, 5).join(", ")}). The first row for each is kept.`
      );
    }
  }

  let matchedRows = 0;
  let unmatchedRows = 0;
  let provisionalRows = 0;
  let skippedOutOfRange = 0;
  let skippedNoId = 0;

  // One transaction for the whole commit: assessments, placeholder students,
  // enrolments and marks all land together or roll back together.
  const assessmentPayload = Array.from(assessmentMap.values()).map((a) => ({
    title: a.title,
    max_marks: a.maxMarks,
  }));
  const rowPayload = parsed.rows.map((r) => ({
    prn: r.prn,
    provisional_no: r.provisionalNo,
    application_no: r.applicationNo,
    full_name: r.fullName,
    email: r.email ? r.email.trim().toLowerCase() : null,
    section: r.section,
    scores: r.scores.map((cell) => ({
      title: assessmentMap.get(cell.assessmentTitle)?.title ?? cell.assessmentTitle,
      score: cell.score,
      status: cell.attendanceStatus,
    })),
  }));

  let updatedCells = 0;
  let commitFailed = false;
  const { data: commitData, error: commitErr } = await supabase.rpc("commit_marksheet", {
    p_offering: offeringId,
    p_actor: user.id,
    p_assessments: assessmentPayload,
    p_rows: rowPayload,
  });

  if (commitErr) {
    commitFailed = true;
    reportServerError(commitErr, {
      area: "upload",
      operation: "commit_marksheet",
      offeringId,
      extra: {
        rowCount: rowPayload.length,
        assessmentCount: assessmentPayload.length,
        archetype: parsed.archetype,
      },
    });
  } else {
    const result = commitData as {
      marks?: number;
      created?: number;
      matched?: number;
      skipped?: number;
      skipped_out_of_range?: number;
      skipped_no_id?: number;
    } | null;
    updatedCells = Number(result?.marks ?? 0);
    provisionalRows = Number(result?.created ?? 0);
    matchedRows = Number(result?.matched ?? 0) + provisionalRows;
    skippedOutOfRange = Number(result?.skipped_out_of_range ?? result?.skipped ?? 0);
    skippedNoId = Number(result?.skipped_no_id ?? 0);
    unmatchedRows = Math.max(0, parsed.rows.length - matchedRows);
  }

  const { error: auditErr } = await supabase.from("upload_audit_logs").insert({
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
  if (auditErr) {
    reportServerError(auditErr, {
      area: "upload",
      operation: "upload_audit_logs_insert",
      offeringId,
    });
  }

  await logSecurityEvent(user.id, "SHEET_UPLOADED", offeringId, getClientIp(req), {
    filename: file.name.slice(0, 120),
    matchedRows,
    unmatchedRows,
    provisionalRows,
    updatedCells,
    skippedOutOfRange,
    skippedNoId,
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
  if (!commitFailed && matchedRows === 0) {
    warnings.unshift("No row matched an enrolled student — nothing was written. Check the PRN column.");
  }

  const summary = {
    matchedRows,
    unmatchedRows,
    updatedCells,
    attemptedCells: updatedCells,
    skippedOutOfRange,
    skippedNoId,
    archetype: parsed.archetype,
  };

  if (commitFailed) {
    return NextResponse.json(
      {
        ok: false,
        committed: true,
        partial: true,
        error: "The commit was rolled back — nothing was saved. Verify the sheet values and retry.",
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
