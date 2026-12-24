import test from "node:test";
import assert from "node:assert/strict";
import { scrubTelemetryExtra, toError } from "../src/lib/observability/sentry";

test("scrubTelemetryExtra redacts student PII, marks, and secrets while keeping operational counts", () => {
  const scrubbed = scrubTelemetryExtra({
    rowCount: 42,
    semester: "Semester 3",
    archetype: "MULTI_COMPONENT",
    studentEmail: "alice@saiuniversity.edu.in",
    fullName: "Alice Rao",
    prn: "SAIU2026001",
    score: 91,
    marks: [80, 90],
    cronSecret: "super-secret",
    authToken: "tok_123",
    status: 502,
  });

  assert.equal(scrubbed.rowCount, 42);
  assert.equal(scrubbed.semester, "Semester 3");
  assert.equal(scrubbed.archetype, "MULTI_COMPONENT");
  assert.equal(scrubbed.status, 502);

  assert.equal(scrubbed.studentEmail, "[Filtered]");
  assert.equal(scrubbed.fullName, "[Filtered]");
  assert.equal(scrubbed.prn, "[Filtered]");
  assert.equal(scrubbed.score, "[Filtered]");
  assert.equal(scrubbed.marks, "[Filtered]");
  assert.equal(scrubbed.cronSecret, "[Filtered]");
  assert.equal(scrubbed.authToken, "[Filtered]");
});

test("toError preserves Error instances and formats PostgREST error objects cleanly", () => {
  const original = new Error("boom");
  assert.equal(toError(original, "fallback"), original);

  const pgErr = toError(
    { code: "23514", message: "A mark must record who changed it" },
    "upload.commit_marksheet"
  );
  assert.equal(pgErr instanceof Error, true);
  assert.equal(pgErr.name, "upload.commit_marksheet");
  assert.equal(pgErr.message, "[23514] A mark must record who changed it");

  const strErr = toError("connection reset", "cron.read_email_queue");
  assert.equal(strErr.name, "cron.read_email_queue");
  assert.equal(strErr.message, "connection reset");

  const unknownErr = toError(null, "publish.snapshotResults");
  assert.equal(unknownErr.message, "publish.snapshotResults");
});
