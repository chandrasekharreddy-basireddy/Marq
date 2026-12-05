import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { validateSaiUniversityEmail } from "../src/lib/auth/domain";
import {
  generateOtpCode,
  hashPassword,
  hashSecretToken,
  validatePasswordStrength,
  verifyPassword,
} from "../src/lib/auth/crypto";
import * as XLSX from "@e965/xlsx";
import { parseMarksheetBuffer, parseScoreValue } from "../src/lib/parser/sheetParser";

test("Domain validation accepts student school subdomains and root faculty/admin domain", () => {
  const s1 = validateSaiUniversityEmail("  ChandraSekhar.B-29@SCDS.SaiUniversity.edu.in  ");
  assert.equal(s1.valid, true);
  assert.equal(s1.normalizedEmail, "chandrasekhar.b-29@scds.saiuniversity.edu.in");
  assert.equal(s1.schoolCode, "SCDS");

  const f1 = validateSaiUniversityEmail("registrar@saiuniversity.edu.in");
  assert.equal(f1.valid, true);
  assert.equal(f1.subdomain, null);
  assert.equal(f1.schoolCode, null);

  const ai = validateSaiUniversityEmail("student-29@soai.saiuniversity.edu.in");
  assert.equal(ai.valid, true);
  // School codes are no longer guessed from a hardcoded map (sol used to file a
  // student under Law). The subdomain, uppercased, is the default code; the
  // administrator names the school in the setup console.
  assert.equal(ai.schoolCode, "SOAI");
});

test("Domain validation rejects lookalikes, nested subdomains, unapproved subdomains, and homoglyphs", () => {
  const badEmails = [
    "hacker@gmail.com",
    "evil@scds.saiuniversity.edu.in.attacker.com",
    "nested@a.scds.saiuniversity.edu.in",
    "unapproved@unknown.saiuniversity.edu.in",
    "double..dot@scds.saiuniversity.edu.in",
    "plus+tag@scds.saiuniversity.edu.in",
    "homoglyph@scds.saiuniversity.edu.\u0456n", // Cyrillic i
    "spaces in@saiuniversity.edu.in",
  ];
  for (const bad of badEmails) {
    const res = validateSaiUniversityEmail(bad);
    assert.equal(res.valid, false, `Expected ${bad} to be rejected`);
  }
});

test("Password hashing (scrypt), strength rules, and constant-time verify", async () => {
  assert.equal(validatePasswordStrength("short1A").valid, false);
  assert.equal(validatePasswordStrength("nouppercase123").valid, false);
  assert.equal(validatePasswordStrength("MarqPortal2026").valid, true);

  const hash = await hashPassword("MarqPortal2026");
  assert.ok(hash.startsWith("scrypt$16384$8$1$"));
  assert.equal(await verifyPassword("MarqPortal2026", hash), true);
  assert.equal(await verifyPassword("WrongPassword1", hash), false);
  assert.equal(await verifyPassword("AnyPassword123", null), false);
});

test("OTP generation and domain-scoped HMAC hashing", () => {
  for (let i = 0; i < 20; i++) {
    const otp = generateOtpCode();
    assert.match(otp, /^\d{6}$/);
  }
  const hOtp = hashSecretToken("123456", "otp");
  const hSess = hashSecretToken("123456", "session");
  assert.notEqual(hOtp, hSess);
  assert.equal(hOtp.length, 64);
});

test("Score parser strictly distinguishes 0, ABSENT, EXEMPT, blank, and decimals", () => {
  assert.deepEqual(parseScoreValue(0, 10), { score: 0, attendanceStatus: "present" });
  assert.deepEqual(parseScoreValue("0", 10), { score: 0, attendanceStatus: "present" });
  assert.deepEqual(parseScoreValue("ABSENT", 10), { score: null, attendanceStatus: "absent" });
  assert.deepEqual(parseScoreValue("A", 10), { score: null, attendanceStatus: "absent" });
  assert.deepEqual(parseScoreValue("AB", 10), { score: null, attendanceStatus: "absent" });
  assert.deepEqual(parseScoreValue("EXEMPT", 10), { score: null, attendanceStatus: "exempt" });
  assert.deepEqual(parseScoreValue("", 10), { score: null, attendanceStatus: "pending" });
  assert.deepEqual(parseScoreValue("-", 10), { score: null, attendanceStatus: "pending" });
  assert.deepEqual(parseScoreValue("14.75", 20), { score: 14.75, attendanceStatus: "present" });
});

test("All 5 synthetic Batch 2029 Excel marksheets parse cleanly", () => {
  const sampleDir = path.join(process.cwd(), "public", "samples");
  const files = fs.readdirSync(sampleDir).filter((f) => f.endsWith(".xlsx") && !f.includes("Attendance")).sort();
  assert.equal(files.length, 5);

  const daaBuf = fs.readFileSync(path.join(sampleDir, "01_DAA_Lab_Sec8.xlsx"));
  const daa = parseMarksheetBuffer(daaBuf, "01_DAA_Lab_Sec8.xlsx");
  assert.equal(daa.archetype, "DAA_LAB");
  assert.equal(daa.headerRowIndex, 2); // Skipped 2 banner rows
  assert.equal(daa.rows.length, 3); // Skipped "Class Average" summary row!
  assert.equal(daa.stats.missingEmailRows, 1);
  assert.equal(daa.stats.absentCells, 1);
  assert.equal(daa.stats.zeroScoreCells, 1);

  const etaBuf = fs.readFileSync(path.join(sampleDir, "03_ETA1_Midterm.xlsx"));
  const eta = parseMarksheetBuffer(etaBuf, "03_ETA1_Midterm.xlsx");
  assert.equal(eta.archetype, "ETA_MIDTERM");
  assert.equal(eta.rows.length, 3);
  assert.equal(eta.rows[0].applicationNo, "SAI2025APP0412");
  assert.equal(eta.rows[0].scores[0].attendanceStatus, "absent");
});

test("A header that only contains an identity alias stays an assessment column", () => {
  // "Second Quiz" carries "sec", "Group Project" carries "group" and
  // "Application of Concepts" carries "application" — all three used to be
  // read as identity/section columns, so the marks in them were dropped.
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["PRN", "Student Name", "Lab Sec", "Second Quiz (10)", "Group Project (20)", "Application of Concepts (15)"],
      ["2025SCDS0042", "Aarav Menon", "Lab Sec 8", 8, 17, 12],
    ]),
    "Sheet1"
  );
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const parsed = parseMarksheetBuffer(buf, "hijack.xlsx");

  assert.deepEqual(
    parsed.assessmentColumns.map((c) => c.title),
    ["Second Quiz", "Group Project", "Application of Concepts"]
  );
  assert.deepEqual(
    parsed.assessmentColumns.map((c) => c.maxMarks),
    [10, 20, 15]
  );
  // "Lab Sec" states no maximum, so it is still the section column.
  assert.equal(parsed.rows[0].section, "Lab Sec 8");
  assert.deepEqual(
    parsed.rows[0].scores.map((s) => s.score),
    [8, 17, 12]
  );
});
