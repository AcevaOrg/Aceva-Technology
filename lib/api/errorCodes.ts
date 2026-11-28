/**
 * The canonical API error contract, shared by the route handlers and the browser.
 *
 * This module is deliberately isomorphic: the client imports it to turn a `code`
 * into a user-facing message, so the frontend branches on a stable identifier
 * instead of pattern-matching on prose that may be reworded at any time.
 *
 * Nothing here may import from "next/server" — doing so pulls server-only code
 * into the client bundle. Response construction lives in `lib/api/response.ts`.
 */

export const API_ERROR_CODES = [
  // Malformed or unsupported request
  "METHOD_NOT_ALLOWED",
  "UNSUPPORTED_MEDIA_TYPE",
  "PAYLOAD_TOO_LARGE",
  "INVALID_JSON",
  "VALIDATION_FAILED",
  "FORBIDDEN_ORIGIN",
  // Admin console and document records
  "UNAUTHENTICATED",
  "NOT_FOUND",
  "CONFLICT",
  // Abuse controls
  "RATE_LIMITED",
  "SPAM_REJECTED",
  "DISPOSABLE_EMAIL",
  // Cloudflare Turnstile
  "TURNSTILE_REQUIRED",
  "TURNSTILE_EXPIRED",
  "TURNSTILE_INVALID",
  "TURNSTILE_UNAVAILABLE",
  // Service and dependency failures
  "SERVICE_UNAVAILABLE",
  "UPSTREAM_ERROR",
  "INTERNAL_ERROR",
  // A feature switched off on purpose (lib/pulse/features.ts). Not retryable:
  // the same request will keep failing until a code change turns it back on.
  "FEATURE_DISABLED",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/**
 * Field-level validation flags. Keyed by form field name; `true` means invalid.
 * Only ever describes fields the client itself submitted, never server state.
 */
export type ApiFieldErrors = Record<string, boolean>;

/**
 * Optional per-field explanations that ride beside `errors`. The contact form
 * only needs flags, but the admin editor validates dozens of fields and a bare
 * flag cannot say "Expiry date must be after the issue date".
 */
export type ApiFieldMessages = Record<string, string>;

/**
 * The body every failing endpoint returns. No other error shape is emitted.
 *
 * `{ ok, error, code, retryAfter }` is the contract clients code against.
 * `retryable`, `requestId` and `errors` ride alongside it: the first two are
 * what make a production failure diagnosable, and `errors` carries the contact
 * form's per-field flags.
 */
export interface ApiErrorBody {
  ok: false;
  /** Display-safe copy. Contains no stack traces, provider text or config. */
  error: string;
  /** Stable identifier the frontend branches on. Never reworded. */
  code: ApiErrorCode;
  /** Seconds to wait before retrying. Present on RATE_LIMITED; mirrors the Retry-After header. */
  retryAfter?: number;
  /** Present only for VALIDATION_FAILED. */
  errors?: ApiFieldErrors;
  /** Present only for VALIDATION_FAILED from the admin console: field name → display-safe reason. */
  fieldMessages?: ApiFieldMessages;
  /** `true` when retrying the identical request may succeed. */
  retryable: boolean;
  /** Correlates this response with the server log line that explains it. */
  requestId: string;
}

/** The body every succeeding endpoint returns, plus its own payload fields. */
export type ApiSuccessBody<T extends object = Record<string, never>> = { ok: true } & T;

/**
 * Default display copy per code. A route may override `message` with something
 * more specific (a validation summary, a rate-limit countdown), but it must
 * never substitute an internal detail — that is the whole point of this table.
 */
export const API_ERROR_MESSAGES: Record<ApiErrorCode, string> = {
  // These are shown only to developers/API clients (Postman etc.), not end users.
  METHOD_NOT_ALLOWED: "This action is not supported here.",
  UNSUPPORTED_MEDIA_TYPE: "Your request could not be read. Please try again.",
  PAYLOAD_TOO_LARGE: "Your message is too long. Please shorten it and try again.",
  INVALID_JSON: "Your request could not be read. Please try again.",
  // Shown to the user when they submit the contact form with missing or incorrect fields.
  VALIDATION_FAILED: "Please check your details — some required fields are missing or incorrect.",
  // Shown when the request comes from outside the website (blocked by security).
  FORBIDDEN_ORIGIN: "This request was blocked. Please use the form on our website.",
  // Admin console: no valid session cookie, or the pass key was wrong.
  UNAUTHENTICATED: "Sign in with the admin pass key to continue.",
  // A record, file or verification code that does not exist (or is not visible to the caller).
  NOT_FOUND: "We could not find that record.",
  // The request is valid but clashes with current state (duplicate reference, stale edit).
  CONFLICT: "That change conflicts with the current state of the record.",
  // Shown when someone submits too many times in a short period.
  RATE_LIMITED: "You have sent too many messages. Please wait a minute and try again.",
  // Shown when the message looks automated or spammy.
  SPAM_REJECTED:
    "We were unable to process your message. Please email us directly at contact@acevatech.com.",
  // Shown when a disposable/throwaway email address is detected.
  DISPOSABLE_EMAIL: "Please use your real work email address so we can reply to you.",
  // Shown when the human verification check has not been completed yet.
  TURNSTILE_REQUIRED: "Please complete the human verification check before sending.",
  // Shown when the verification check timed out (user took too long).
  TURNSTILE_EXPIRED: "Your verification timed out. Please complete the check again and re-submit.",
  // Shown when the verification check failed (fake or tampered token).
  TURNSTILE_INVALID: "We could not verify your submission. Please complete the check again.",
  // Shown when Cloudflare's verification service is temporarily down.
  TURNSTILE_UNAVAILABLE:
    "Verification is temporarily unavailable. Please try again in a moment.",
  // Shown when the contact form service itself is down.
  SERVICE_UNAVAILABLE:
    "Our contact form is temporarily unavailable. Please email us directly at contact@acevatech.com.",
  // Shown when the email could not be delivered due to a third-party issue.
  UPSTREAM_ERROR:
    "We were unable to send your message right now. Please email us directly at contact@acevatech.com.",
  // Shown when an unexpected error occurs on our side.
  INTERNAL_ERROR:
    "Something went wrong on our end. Please try again, or email us at contact@acevatech.com.",
  // Shown when a feature has been switched off, e.g. emailing a Pulse blueprint.
  FEATURE_DISABLED:
    "This option is switched off for now. Download your blueprint instead, or quote your PULSE ID when you contact us at contact@acevatech.com.",
};

/**
 * Codes where resending the identical request may succeed. The inverse set is
 * "the caller must change something first", which is what lets the UI decide
 * between offering a retry button and focusing the offending field.
 */
export const RETRYABLE_API_ERROR_CODES: ReadonlySet<ApiErrorCode> = new Set<ApiErrorCode>([
  "RATE_LIMITED",
  "TURNSTILE_EXPIRED",
  "TURNSTILE_UNAVAILABLE",
  "SERVICE_UNAVAILABLE",
  "UPSTREAM_ERROR",
  "INTERNAL_ERROR",
]);

/** Codes raised by the Turnstile flow — the cue to reset the widget. */
export const TURNSTILE_ERROR_CODES: ReadonlySet<ApiErrorCode> = new Set<ApiErrorCode>([
  "TURNSTILE_REQUIRED",
  "TURNSTILE_EXPIRED",
  "TURNSTILE_INVALID",
  "TURNSTILE_UNAVAILABLE",
]);

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === "string" && (API_ERROR_CODES as readonly string[]).includes(value);
}

/** Narrows an arbitrary parsed response body to the canonical error envelope. */
export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (!value || typeof value !== "object") return false;
  const body = value as Record<string, unknown>;
  return body.ok === false && isApiErrorCode(body.code) && typeof body.error === "string";
}

/** `true` when the frontend should reset its Turnstile widget before retrying. */
export function shouldResetTurnstile(value: unknown): boolean {
  return isApiErrorBody(value) && TURNSTILE_ERROR_CODES.has(value.code);
}

/**
 * `true` when a failed Pulse save or email request may have spent its
 * Turnstile token, so the widget must issue a fresh one before a retry.
 *
 * Cloudflare tokens are single-use, and the Pulse routes verify them before
 * their later checks (disposable email, per-contact limit, the database). A
 * failure after verification therefore leaves the browser holding a spent
 * token, and the visitor's retry failed once more on Turnstile. Only a
 * validation failure is reported before verification, so that is the one
 * case where the token is kept. Pass `null` for a network error: the request
 * may have reached the server, so the token is refreshed.
 */
export function shouldRefreshPulseTurnstile(value: unknown): boolean {
  return !(isApiErrorBody(value) && value.code === "VALIDATION_FAILED");
}

/**
 * Resolves the string to show a user from whatever came back.
 *
 * Callers reach this with anything: the canonical envelope, a legacy body, or
 * `null` because `res.json()` threw on an HTML error page from a proxy. Every
 * branch yields displayable copy, so the UI never renders `undefined` and never
 * renders a raw parse error.
 */
export function resolveApiErrorMessage(value: unknown, fallback = API_ERROR_MESSAGES.INTERNAL_ERROR): string {
  if (isApiErrorBody(value)) return value.error;
  if (value && typeof value === "object") {
    const body = value as Record<string, unknown>;
    if (typeof body.error === "string" && body.error.trim()) return body.error;
    // Tolerated for a body that predates the rename of `message` to `error`.
    if (typeof body.message === "string" && body.message.trim()) return body.message;
  }
  return fallback;
}

/** Seconds the caller should wait, when the server said so. */
export function resolveRetryAfterSeconds(value: unknown): number | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = (value as Record<string, unknown>).retryAfter;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return undefined;
  return Math.ceil(raw);
}

/**
 * The sentence to show a user for a failed request.
 *
 * Specialises the cases where the generic copy is unhelpful — a rate limit is
 * only actionable with the countdown attached, and without this a 429 surfaced
 * as an unexplained "An error occurred" with no hint to wait.
 */
export function describeApiError(value: unknown, fallback = API_ERROR_MESSAGES.INTERNAL_ERROR): string {
  const code = isApiErrorBody(value) ? value.code : undefined;

  if (code === "RATE_LIMITED") {
    const seconds = resolveRetryAfterSeconds(value);
    return seconds && seconds > 0
      ? `Too many requests, try again in ${seconds}s`
      : "Too many requests, try again in a moment";
  }

  return resolveApiErrorMessage(value, fallback);
}

/** Reads the field-error map, tolerating bodies that omit or malform it. */
export function resolveApiFieldErrors(value: unknown): ApiFieldErrors {
  if (!value || typeof value !== "object") return {};
  const raw = (value as Record<string, unknown>).errors;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const fields: ApiFieldErrors = {};
  for (const [key, flag] of Object.entries(raw as Record<string, unknown>)) {
    if (flag === true) fields[key] = true;
  }
  return fields;
}

/** Reads the per-field explanation map, tolerating bodies that omit or malform it. */
export function resolveApiFieldMessages(value: unknown): ApiFieldMessages {
  if (!value || typeof value !== "object") return {};
  const raw = (value as Record<string, unknown>).fieldMessages;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const messages: ApiFieldMessages = {};
  for (const [key, text] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof text === "string" && text.trim()) messages[key] = text;
  }
  return messages;
}
