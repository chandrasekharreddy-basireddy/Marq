import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CUTOFFS, evaluateGradeCurve, scoreToCurvedGrade } from "../src/lib/academics/curveEngine";
import { computeDegreeAudit } from "../src/lib/academics/creditAudit";
import { signTranscriptPayload, verifyTranscriptToken } from "../src/lib/auth/transcriptToken";

test("Faculty Grading Curve Studio shifts grades and computes accurate class GPA", () => {
  assert.equal(scoreToCurvedGrade(88, DEFAULT_CUTOFFS), "A+");
  const relaxed = { ...DEFAULT_CUTOFFS, O: 85 };
  assert.equal(scoreToCurvedGrade(88, relaxed), "O");

  const dist = evaluateGradeCurve([92, 84, 75, 35], DEFAULT_CUTOFFS);
  assert.equal(dist.counts["O"], 1);
  assert.equal(dist.counts["A+"], 1);
  assert.equal(dist.counts["A"], 1);
  assert.equal(dist.counts["F"], 1);
  assert.equal(dist.passRatePct, 75);
});

test("Multi-Semester CGPA & Degree Credit Audit sums buckets and weights CGPA", () => {
  const audit = computeDegreeAudit([
    { semester: "Fall 2025", sgpa: 8.5, creditsEarned: 20, breakdown: { core: 12, lab: 4, elective_eta: 4, minor: 0 } },
    { semester: "Spring 2026", sgpa: 9.5, creditsEarned: 20, breakdown: { core: 12, lab: 4, elective_eta: 4, minor: 0 } },
  ]);
  assert.equal(audit.cgpa, 9.0);
  assert.equal(audit.totalCreditsEarned, 40);
  assert.equal(audit.buckets.find((b) => b.key === "core")?.earned, 24);
});

test("Cryptographic Transcript Token verifies authentic payloads and rejects tampering", () => {
  const token = signTranscriptPayload({
    prn: "2025SCDS0042",
    studentName: "Aarav Menon",
    schoolCode: "SCDS",
    semester: "Fall 2026",
    publishedCount: 4,
    cgpa: null,
    meanAssessmentPct: 88.5,
    issuedAt: "2026-12-02T02:00:00Z",
  });
  const ok = verifyTranscriptToken(token);
  assert.equal(ok.valid, true);
  assert.equal(ok.payload?.prn, "2025SCDS0042");

  // Tamper with 1 character
  const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
  assert.equal(verifyTranscriptToken(tampered).valid, false);
});


test("Official SaiU Curve Engine includes P (4 pts) and ignores NaN scores safely", () => {
  assert.equal(scoreToCurvedGrade(41, DEFAULT_CUTOFFS), "P");
  assert.equal(scoreToCurvedGrade(39, DEFAULT_CUTOFFS), "F");
  const dist = evaluateGradeCurve([95, 82, 41, Number.NaN], DEFAULT_CUTOFFS);
  assert.equal(dist.counts["O"], 1);
  assert.equal(dist.counts["A+"], 1);
  assert.equal(dist.counts["P"], 1);
  assert.equal(dist.classGpa, 7.67);
});
