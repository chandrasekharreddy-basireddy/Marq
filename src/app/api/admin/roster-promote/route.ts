import { NextRequest, NextResponse } from "next/server";
import { readFirstSheetRows } from "@/lib/parser/sheetParser";
import { getClientIp, getSessionUser, logSecurityEvent, verifyCsrfOrigin } from "@/lib/auth/session";
import { getSupabaseAdmin, isDemoMode } from "@/lib/db/supabase";

const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const demo = isDemoMode();
  let user = null;
  if (!demo) {
    user = await getSessionUser();
    if (!user || !["admin", "exam_cell"].includes(user.role)) {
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

  for (const r of rows) {
    const appNo = String(r["Application No"] || r["application_no"] || "").trim() || null;
    const provNo = String(r["Provisional No"] || r["provisional_no"] || "").trim() || null;
    const prn = String(r["PRN"] || r["prn"] || "").trim() || null;
    const email = String(r["Email"] || r["email"] || "").trim().toLowerCase() || null;

    if (!prn && !provNo) continue;

    let studentId: string | null = null;
    if (appNo) {
      const { data } = await supabase.from("students").select("id").eq("application_no", appNo).maybeSingle();
      studentId = data?.id ?? null;
    }
    if (!studentId && provNo) {
      const { data } = await supabase.from("students").select("id").eq("provisional_no", provNo).maybeSingle();
      studentId = data?.id ?? null;
    }
    if (!studentId && email) {
      const { data } = await supabase.from("students").select("id").eq("email", email).maybeSingle();
      studentId = data?.id ?? null;
    }

    if (studentId) {
      const { error } = await supabase
        .from("students")
        .update({
          provisional_no: provNo ?? undefined,
          prn: prn ?? undefined,
          email: email ?? undefined,
          updated_at: new Date().toISOString(),
        })
        .eq("id", studentId);
      if (!error) promotedCount++;
    }
  }

  await logSecurityEvent(user.id, "ROSTER_3STAGE_PROMOTED", file.name.slice(0, 120), getClientIp(req), {
    totalRows: rows.length,
    promotedCount,
  });

  return NextResponse.json({ ok: true, promotedCount, totalRows: rows.length });
}
