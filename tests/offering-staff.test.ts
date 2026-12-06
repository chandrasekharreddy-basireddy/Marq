import test from "node:test";
import assert from "node:assert/strict";

import { ownerToDetach, removalClearsOwner } from "../src/lib/auth/offeringStaff";

/**
 * H-49: an offering's owner is recorded twice — `course_offerings.faculty_user_id`
 * (which every access check reads first) and an `offering_faculty` row with role
 * `owner` (which the admin screen renders and `resolveOfferingAccess` also
 * accepts). The admin routes wrote one and not the other, so reassigning an
 * offering left the previous owner with full marks, upload and publish access,
 * and removing the owner emptied the staff list without revoking anything.
 */

test("H-49 reassigning an offering detaches the previous owner", () => {
  assert.equal(ownerToDetach({ currentOwnerId: "user-a", nextOwnerId: "user-b" }), "user-a");
  assert.equal(ownerToDetach({ currentOwnerId: "user-a", nextOwnerId: null }), "user-a");
});

test("H-49 relabelling a section, or naming the same owner, detaches nobody", () => {
  assert.equal(ownerToDetach({ currentOwnerId: "user-a", nextOwnerId: "user-a" }), null);
  assert.equal(ownerToDetach({ currentOwnerId: null, nextOwnerId: "user-b" }), null);
  assert.equal(ownerToDetach({ currentOwnerId: undefined, nextOwnerId: undefined }), null);
  assert.equal(ownerToDetach({ currentOwnerId: "user-a", nextOwnerId: undefined }), "user-a");
});

test("H-49 removing the offering's owner also clears the owner field", () => {
  assert.equal(removalClearsOwner({ userId: "user-a", currentOwnerId: "user-a" }), true);
});

test("H-49 removing a co-teacher or TA leaves the owner alone", () => {
  assert.equal(removalClearsOwner({ userId: "user-b", currentOwnerId: "user-a" }), false);
  assert.equal(removalClearsOwner({ userId: "user-b", currentOwnerId: null }), false);
  assert.equal(removalClearsOwner({ userId: "", currentOwnerId: "" }), false);
  assert.equal(removalClearsOwner({ userId: null, currentOwnerId: null }), false);
});
