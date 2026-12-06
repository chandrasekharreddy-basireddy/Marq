import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "@e965/xlsx";

import {
  interpretOtpStep,
  interpretPasswordWrite,
  OTP_CHECK_FAILED_MESSAGE,
} from "../src/lib/auth/passwordReset";
import { ownerAssignment } from "../src/lib/auth/offeringStaff";
import { readFirstSheetRows } from "../src/lib/parser/sheetParser";

/**
 * H-51 — `POST /api/auth/reset-password` answered `{ ok: true }` for a write
 * that returned no row, which is what a failed write returns: the route kept
 * `data` and dropped `error`. The OTP was already spent, so the caller was told
 * their password had changed when it had not. A failed RPC on the OTP step was
 * misread the other way, as a rejected code.
 */

test("H-51 a code that was accepted but a password that could not be saved is not a success", () => {
  const failedWrite = interpretPasswordWrite({
    user: null,
    writeError: { message: "connection reset" },
  });
  assert.equal(failedWrite.kind, "server_error");

  const missingRow = interpretPasswordWrite({ user: null, writeError: null });
  assert.equal(missingRow.kind, "server_error");

  const emptyId = interpretPasswordWrite({ user: { id: "" }, writeError: null });
  assert.equal(emptyId.kind, "server_error");
});

test("H-51 a saved password still reports success with the user it saved", () => {
  const saved = interpretPasswordWrite({ user: { id: "user-1" }, writeError: null });
  assert.deepEqual(saved, { kind: "ok", userId: "user-1" });
});

test("H-51 a database fault on the OTP step is not blamed on the user's code", () => {
  assert.equal(interpretOtpStep({ otpStatus: null, otpError: { code: "57014" } }), "server_error");
  assert.equal(interpretOtpStep({ otpStatus: "ok", otpError: null }), "ok");
  assert.equal(interpretOtpStep({ otpStatus: "invalid", otpError: null }), "invalid_code");
  assert.equal(interpretOtpStep({ otpStatus: "expired", otpError: null }), "invalid_code");
  assert.equal(interpretOtpStep({ otpStatus: null, otpError: null }), "invalid_code");
  assert.ok(OTP_CHECK_FAILED_MESSAGE.length > 0);
});

/**
 * H-52 — `POST /api/admin/offerings/[id]/faculty` accepted `role: "owner"` and
 * wrote only the `offering_faculty` row. The offering then named two owners:
 * the old one in `faculty_user_id`, which every access check reads first, and
 * the new one whose `owner` row the screen showed as the owner.
 */

test("H-52 naming an owner moves the column and detaches the previous owner", () => {
  assert.deepEqual(
    ownerAssignment({ requestedRole: "owner", currentOwnerId: "user-a", targetUserId: "user-b" }),
    { roleInOffering: "owner", movesOwnerColumn: true, detachPreviousOwnerId: "user-a" }
  );
});

test("H-52 an offering with no owner takes one without detaching anybody", () => {
  assert.deepEqual(
    ownerAssignment({ requestedRole: "owner", currentOwnerId: null, targetUserId: "user-b" }),
    { roleInOffering: "owner", movesOwnerColumn: true, detachPreviousOwnerId: null }
  );
});

test("H-52 re-naming the current owner leaves the column and the staff list alone", () => {
  assert.deepEqual(
    ownerAssignment({ requestedRole: "owner", currentOwnerId: "user-a", targetUserId: "user-a" }),
    { roleInOffering: "owner", movesOwnerColumn: false, detachPreviousOwnerId: null }
  );
});

test("H-52 a co-teacher never touches the owner", () => {
  for (const requestedRole of [undefined, null, "co_instructor"] as const) {
    assert.deepEqual(
      ownerAssignment({ requestedRole, currentOwnerId: "user-a", targetUserId: "user-b" }),
      { roleInOffering: "co_instructor", movesOwnerColumn: false, detachPreviousOwnerId: null }
    );
  }
});

/**
 * H-53 — `POST /api/admin/roster-promote` read the attachment with a bare
 * `XLSX.read` and `sheet_to_json`, so a corrupt upload or a workbook with no
 * sheets threw out of the handler as a 500 with no reason attached.
 */

function workbookBuffer(rows: unknown[][]): Buffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Sheet1");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

test("H-53 a corrupt attachment is refused with a reason, not thrown", () => {
  // A truncated ZIP header: what a half-downloaded .xlsx looks like.
  const truncated = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  assert.throws(
    () => readFirstSheetRows(truncated, "roster file"),
    /Could not read the roster file/
  );
});

test("H-53 a sheet with only a header row is refused rather than reported as an empty success", () => {
  assert.throws(
    () => readFirstSheetRows(workbookBuffer([["PRN", "Email"]]), "roster file"),
    /has no data rows/
  );
});

test("H-53 a real roster reads back as header-keyed rows", () => {
  const rows = readFirstSheetRows(
    workbookBuffer([
      ["PRN", "Email"],
      ["2025SCDS0042", "student@saiu.edu.in"],
    ]),
    "roster file"
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].PRN, "2025SCDS0042");
  assert.equal(rows[0].Email, "student@saiu.edu.in");
});
