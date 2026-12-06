/**
 * What a password reset attempt actually did.
 *
 * `POST /api/auth/reset-password` used to answer `{ ok: true }` whenever the
 * `users` write returned no row, which is exactly what a failed write returns:
 * the route destructured `{ data: user }` and threw the `error` away. The OTP
 * had already been consumed by then, so the caller was told "Password updated"
 * about a password that had not changed, and the code they would have retried
 * with was gone.
 *
 * A database error on the OTP step had the same shape from the other side: the
 * route read only `data`, so a failed RPC looked like a rejected code and the
 * user was told their valid code was invalid.
 *
 * The two decisions live here so each step answers for itself and can be tested
 * without a database.
 */

export type OtpStep = "ok" | "invalid_code" | "server_error";

export function interpretOtpStep(params: {
  otpStatus: string | null | undefined;
  otpError: unknown;
}): OtpStep {
  if (params.otpError) return "server_error";
  return params.otpStatus === "ok" ? "ok" : "invalid_code";
}

export type PasswordWriteStep =
  | { kind: "ok"; userId: string }
  | { kind: "server_error"; message: string };

export function interpretPasswordWrite(params: {
  user: { id: string } | null | undefined;
  writeError: unknown;
}): PasswordWriteStep {
  if (params.writeError || !params.user?.id) {
    return {
      kind: "server_error",
      message:
        "Your code was accepted but the new password could not be saved. Request a fresh code and try again.",
    };
  }
  return { kind: "ok", userId: params.user.id };
}

export const OTP_CHECK_FAILED_MESSAGE =
  "Could not verify the reset code right now. Please try again in a moment.";
