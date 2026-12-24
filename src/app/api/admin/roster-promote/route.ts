import { NextRequest, NextResponse } from "next/server";
import { validateSaiUniversityEmail } from "@/lib/auth/domain";
import { readFirstSheetRows } from "@/lib/parser/sheetParser";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

export const maxDuration = 60;

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".xlsx", ".xls", ".csv"]);

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const demo = isDemoMode();
  let user = null;
  if (!demo) {
    user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!["admin", "exam_cell"].includes(user.role)) {
      return NextResponse.json({ error: "Admin or Exam Cell access required." }, { status: 403 });
    }
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Attach a valid CSV or Excel roster file (max 5 MB)." }, { status: 400 });
  }
  const dotIdx = file.name.lastIndexOf(".");
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : "";
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return NextResponse.json({ error: "Only .xlsx, .xls, and .csv files are supported." }, { status: 400 });
  }

  const buf = Buffer.from(await file.arrayBuffer());

  // A corrupt or sheet-less attachment used to throw straight out of the
  // handler, so the admin got a bare 500 with nothing to act on. Read it the
  // way the roster route does and answer 400 with the reason.
  let rows: Array<Record<string, unknown>>;
  try {
    rows = readFirstSheetRows(buf, "roster file");
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not read the roster file." },
      { status: 400 }
    );
  }

  if (demo || !user) {
    return NextResponse.json({
      ok: true,
      demo: true,
      promotedCount: rows.length,
      message: `Demo Mode: Verified ${rows.length} student 3-stage ID promotion row(s).`,
    });
  }

  const supabase = getSupabaseAdmin();
  let promotedCount = 0;
  let failedCount = 0;
  let notFoundCount = 0;

  for (const r of rows) {
    const appNo = String(r["Application No"] || r["application_no"] || "").trim().toUpperCase() || null;
    const provNo = String(r["Provisional No"] || r["provisional_no"] || "").trim().toUpperCase() || null;
    const prn = String(r["PRN"] || r["prn"] || "").trim().toUpperCase() || null;
    const rawEmail = String(r["Email"] || r["email"] || "").trim().toLowerCase() || null;

    if (!prn && !provNo) continue;

    let validatedEmail: string | null = null;
    if (rawEmail) {
      const check = validateSaiUniversityEmail(rawEmail);
      if (check.valid) {
        validatedEmail = check.normalizedEmail;
      } else {
        failedCount++;
        continue;
      }
    }

    let studentId: string | null = null;
    let lookupFailed = false;
    if (appNo) {
      const { data, error } = await supabase.from("students").select("id").eq("application_no", appNo).maybeSingle();
      if (error) {
        lookupFailed = true;
      } else {
        studentId = data?.id ?? null;
      }
    }
    if (!lookupFailed && !studentId && provNo) {
      const { data, error } = await supabase.from("students").select("id").eq("provisional_no", provNo).maybeSingle();
      if (error) {
        lookupFailed = true;
      } else {
        studentId = data?.id ?? null;
      }
    }
    if (!lookupFailed && !studentId && validatedEmail) {
      const { data, error } = await supabase.from("students").select("id").eq("email", validatedEmail).maybeSingle();
      if (error) {
        lookupFailed = true;
      } else {
        studentId = data?.id ?? null;
      }
    }

    if (lookupFailed) {
      failedCount++;
      continue;
    }

    if (!studentId) {
      notFoundCount++;
      continue;
    }

    const patch: {
      provisional_no?: string;
      prn?: string;
      email?: string;
      updated_at: string;
    } = {
      updated_at: new Date().toISOString(),
    };
    if (provNo) patch.provisional_no = provNo;
    if (prn) patch.prn = prn;
    if (validatedEmail) patch.email = validatedEmail;

    const { error } = await supabase.from("students").update(patch).eq("id", studentId);
    if (error) {
      failedCount++;
    } else {
      promotedCount++;
    }
  }

  await logSecurityEvent(user.id, "ROSTER_3STAGE_PROMOTED", file.name.slice(0, 120), getClientIp(req), {
    totalRows: rows.length,
    promotedCount,
    failedCount,
    notFoundCount,
  });

  return NextResponse.json({ ok: true, promotedCount, failedCount, notFoundCount, totalRows: rows.length });
}
