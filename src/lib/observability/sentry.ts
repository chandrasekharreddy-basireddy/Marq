import * as Sentry from "@sentry/nextjs";

export type MarqErrorArea =
  | "publish"
  | "upload"
  | "cron"
  | "auth"
  | "health"
  | "db"
  | "notifications"
  | "pdf";

export interface ServerErrorContext {
  area: MarqErrorArea;
  operation: string;
  offeringId?: string;
  assessmentId?: string;
  tags?: Record<string, string | number | boolean>;
  extra?: Record<string, unknown>;
}

const SENSITIVE_KEY = /(email|name|prn|provisional|application|score|mark|token|secret|cookie|password|authorization|pepper|vapid|key)/i;

/** Drops values whose keys could carry student PII, marks, or secrets before sending to Sentry. */
export function scrubTelemetryExtra(extra?: Record<string, unknown>): Record<string, unknown> {
  if (!extra) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(extra)) {
    if (SENSITIVE_KEY.test(k)) {
      clean[k] = "[Filtered]";
      continue;
    }
    clean[k] = v;
  }
  return clean;
}

/**
 * Normalizes Supabase/PostgREST error objects and unknown throws into an Error
 * so Sentry groups issues by message/stack cleanly instead of "[Object]".
 */
export function toError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error) return error;
  if (typeof error === "object" && error !== null) {
    const maybe = error as { message?: unknown; code?: unknown; details?: unknown };
    if (typeof maybe.message === "string" && maybe.message.trim()) {
      const codePrefix = typeof maybe.code === "string" && maybe.code ? `[${maybe.code}] ` : "";
      const err = new Error(`${codePrefix}${maybe.message}`);
      err.name = fallbackMessage;
      return err;
    }
  }
  if (typeof error === "string" && error.trim()) {
    const err = new Error(error);
    err.name = fallbackMessage;
    return err;
  }
  return new Error(fallbackMessage);
}

/**
 * Reports an API/server error to Sentry with structured Marq tags while also
 * keeping a concise server log. No-ops cleanly on Sentry when DSN is unset.
 */
export function reportServerError(error: unknown, context: ServerErrorContext): string | undefined {
  const err = toError(error, `${context.area}.${context.operation}`);
  const scrubbedExtra = scrubTelemetryExtra(context.extra);

  console.error(`[marq:${context.area}:${context.operation}]`, err.message, {
    offeringId: context.offeringId,
    assessmentId: context.assessmentId,
  });

  return Sentry.withScope((scope) => {
    scope.setTag("marq.area", context.area);
    scope.setTag("marq.operation", context.operation);
    if (context.offeringId) scope.setTag("marq.offering_id", context.offeringId);
    if (context.assessmentId) scope.setTag("marq.assessment_id", context.assessmentId);
    if (context.tags) {
      for (const [k, v] of Object.entries(context.tags)) {
        scope.setTag(k, String(v));
      }
    }
    if (Object.keys(scrubbedExtra).length > 0) {
      scope.setExtras(scrubbedExtra);
    }
    return Sentry.captureException(err);
  });
}
