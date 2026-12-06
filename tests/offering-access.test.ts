import test from "node:test";
import assert from "node:assert/strict";

import { resolveOfferingAccess } from "../src/lib/auth/offeringAccess";

/**
 * H-41: the Dean branch of `resolveOfferingAccess` fell back to the viewer's own
 * school when the caller did not pass the offering's school code. `target` then
 * equalled `own`, so every offering looked like the Dean's own — and the marks,
 * analytics, export and template routes all called the helper without a school
 * code. A Dean of one school could read another school's marks.
 */

test("H-41 a Dean is refused an offering from another school", async () => {
  const access = await resolveOfferingAccess(
    "user-dean",
    "dean",
    { id: "off-1", faculty_user_id: null, school_code: "SoM" },
    "SoAI"
  );
  assert.equal(access.allowed, false);
});

test("H-41 an offering whose school is unknown is not assumed to be the Dean's", async () => {
  const access = await resolveOfferingAccess(
    "user-dean",
    "dean",
    { id: "off-1", faculty_user_id: null },
    "SoAI"
  );
  assert.equal(access.allowed, false);
});

test("H-41 a Dean still reads an offering in their own school", async () => {
  const access = await resolveOfferingAccess(
    "user-dean",
    "dean",
    { id: "off-1", faculty_user_id: null, school_code: "soai" },
    "SoAI"
  );
  assert.equal(access.allowed, true);
});

test("H-41 a Dean with no school on their own account is refused", async () => {
  const access = await resolveOfferingAccess(
    "user-dean",
    "dean",
    { id: "off-1", faculty_user_id: null, school_code: "SoAI" },
    null
  );
  assert.equal(access.allowed, false);
});

test("H-41 admin and exam cell keep oversight of every school", async () => {
  for (const role of ["admin", "exam_cell"] as const) {
    const access = await resolveOfferingAccess(
      "user-oversight",
      role,
      { id: "off-1", faculty_user_id: null, school_code: "SoM" },
      "SoAI"
    );
    assert.equal(access.allowed, true);
  }
});
