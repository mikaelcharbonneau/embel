import "server-only";
import { alertOwner } from "../monitoring/alerts";

export type ApiErrorCode =
  | "unauthenticated"
  | "not_found"
  | "conflict"
  | "invalid_input"
  | "forbidden_origin"
  | "body_too_large"
  | "integration_unavailable"
  | "internal_error"
  | "invalid_credentials"
  | "signup_failed"
  | "auth_rate_limited"
  | "naming_history_capacity"
  | "naming_active"
  | "project_revision_changed"
  | "preferences_changed"
  | "preferences_incomplete"
  | "invalid_naming_request"
  | "naming_unavailable"
  | "captcha_failed"
  | "weak_password"
  | "same_password"
  | "recovery_required"
  | "generation_unavailable"
  | "model_unavailable"
  | "start_unconfirmed"
  | "generation_active"
  | "daily_limit"
  | "insufficient_credits"
  | "bot_detected"
  | "app_attest_required"
  | "app_attest_invalid"
  | "reauthentication_required"
  | "confirmation_mismatch"
  | "deletion_incomplete"
  // Workspaces, part 6: moving a brand, transferring a workspace.
  | "brand_busy"
  | "brand_deleted"
  | "brand_linked_names"
  | "brand_moving"
  | "brand_move_active"
  | "move_target_unavailable"
  | "move_incomplete"
  | "transfer_member_required"
  | "transfer_owner_limit"
  | "export_rate_limited"
  | "workspace_full"
  | "invitation_limit"
  | "already_member"
  | "owner_cannot_leave"
  | "last_workspace"
  | "invitation_expired"
  | "invitation_revoked"
  | "invitation_used"
  | "invitation_wrong_email"
  | "billing_active"
  | "billing_active_apple"
  | "billing_active_stripe"
  | "apple_other_workspace"
  | "apple_transaction_invalid"
  | "billing_active_google"
  | "google_other_workspace"
  | "google_purchase_invalid"
  | "workspace_owner_required"
  | "billing_pending"
  | "checkout_opening"
  | "invalid_signature"
  | "workspace_unavailable"
  | "workspace_limit"
  | "first_workspace"
  | "workspace_deletion_incomplete"
  | "workspace_has_members"
  | "stock_rate_limited"
  | "style_changed"
  | "style_full"
  | "style_limit";

const failures = {
  unauthenticated: [401, "Sign in to continue."],
  not_found: [404, "This resource is unavailable."],
  naming_history_capacity: [
    409,
    "This project’s naming history has reached the generation limit. Your saved names are preserved.",
  ],
  naming_active: [409, "Names are already being generated for this project."],
  project_revision_changed: [409, "The project changed. Check the latest version before generating names."],
  preferences_changed: [409, "Your naming choices changed. Check them before generating names."],
  preferences_incomplete: [422, "Finish your naming choices before generating names."],
  invalid_naming_request: [422, "Check the naming request."],
  naming_unavailable: [503, "AI name generation is unavailable right now."],
  conflict: [409, "This request conflicts with the current state."],
  invalid_input: [422, "Check the submitted information."],
  forbidden_origin: [403, "This request origin is not allowed."],
  body_too_large: [413, "The request body is too large."],
  integration_unavailable: [503, "This integration is not configured or is unavailable."],
  internal_error: [500, "The request could not be completed."],
  invalid_credentials: [401, "The email and password could not be verified."],
  signup_failed: [422, "Account creation could not be completed with these details."],
  auth_rate_limited: [429, "Too many account attempts. Wait before trying again."],
  captcha_failed: [400, "The security check could not be verified. Please try again."],
  weak_password: [422, "Choose a stronger password. Avoid common passwords and ones exposed in data breaches."],
  same_password: [422, "Choose a password you haven’t used for this account."],
  recovery_required: [403, "Open the newest password reset link from your email to set a new password."],
  generation_unavailable: [503, "Generation is unavailable right now. Please try again shortly."],
  // The chosen AI model is switched off (docs/ai-models.md). Nothing was admitted.
  model_unavailable: [409, "That AI model isn’t available right now. Choose another model and try again."],
  // A run was admitted (and charged) but its workflow did not start. Never answered when
  // nothing was admitted: that is generation_unavailable (switched off or paused).
  start_unconfirmed: [503, "This request couldn’t be confirmed. Check again before starting it once more."],
  generation_active: [409, "This step is already generating."],
  daily_limit: [429, "You’ve reached today’s limit for this step. Try again tomorrow."],
  insufficient_credits: [402, "You’re out of credits for this month."],
  bot_detected: [403, "This request looks automated and was blocked. Reload the page and try again."],
  // iPhone app only (docs/iphone-app-access.md): the request's App Attest assertion was missing or wrong,
  // or the attestation of a new key failed. The app answers by attesting a new key once.
  app_attest_required: [403, "This request couldn’t be verified as coming from the Embel app. Try again."],
  app_attest_invalid: [422, "This device couldn’t be verified. Update the app and try again."],
  reauthentication_required: [403, "For your security, sign in again before deleting your account."],
  confirmation_mismatch: [422, "The email doesn’t match this account."],
  deletion_incomplete: [
    503,
    "Account deletion didn’t finish. Some of your data may already be deleted. Try again to finish it.",
  ],
  brand_busy: [409, "A step is running on this brand. Try again once it finishes."],
  brand_deleted: [409, "This brand is in the trash. Restore it before moving it."],
  brand_linked_names: [409, "This brand has names copied from or to another brand, so it can’t be moved."],
  brand_moving: [409, "This brand is being moved to another workspace. Try again in a minute."],
  brand_move_active: [409, "This brand is already being moved. Try again in a few minutes."],
  move_target_unavailable: [409, "This brand can’t be moved to that workspace."],
  move_incomplete: [503, "The move didn’t finish. Your brand is safe. Try again to finish it."],
  transfer_member_required: [422, "Choose someone who is already a member of this workspace."],
  transfer_owner_limit: [409, "That person already owns 5 workspaces, the most anyone can own."],
  export_rate_limited: [429, "You can download your data 3 times a day. Try again tomorrow."],
  // Members and invitations (docs/workspace-invitations.md).
  workspace_full: [409, "This workspace has no free place on its plan."],
  invitation_limit: [429, "This workspace has sent as many invitations as it can today. Try again tomorrow."],
  already_member: [409, "This person is already in the workspace."],
  owner_cannot_leave: [409, "The owner can’t leave or be removed. Transfer the workspace first."],
  last_workspace: [409, "You can’t leave your only workspace."],
  invitation_expired: [410, "This invitation has expired."],
  invitation_revoked: [410, "This invitation was cancelled."],
  invitation_used: [409, "This invitation has already been used."],
  invitation_wrong_email: [403, "This invitation was sent to a different email address."],
  billing_active: [409, "This workspace already has a paid plan. Use Manage plan to change or cancel it."],
  // A workspace pays one way at a time (docs/apple-billing.md).
  billing_active_apple: [
    409,
    "This workspace pays for its plan through Apple. Change or cancel it in Settings on the iPhone or iPad that bought it.",
  ],
  billing_active_stripe: [409, "This workspace already pays for its plan on the Embel website. Manage it there."],
  apple_other_workspace: [
    409,
    "Your Apple ID already pays for another Embel workspace. Change or cancel that plan in your iPhone’s Settings.",
  ],
  apple_transaction_invalid: [400, "This purchase couldn’t be confirmed with Apple."],
  // The same rules for Google Play (docs/google-billing.md).
  billing_active_google: [
    409,
    "This workspace pays for its plan through Google Play. Change or cancel it in the Google Play Store app.",
  ],
  google_other_workspace: [
    409,
    "Your Google account already pays for another Embel workspace. Change or cancel that plan in Google Play.",
  ],
  google_purchase_invalid: [400, "This purchase couldn’t be confirmed with Google Play."],
  // Billing of a workspace is its owner's: a member sees the plan and credits but cannot change them.
  workspace_owner_required: [403, "Only the workspace owner can change the plan."],
  billing_pending: [409, "A plan payment is still being confirmed. Check again in a few minutes."],
  checkout_opening: [409, "Checkout is already opening for this workspace. Try again in a moment."],
  invalid_signature: [400, "The request signature could not be verified."],
  // The browser named a workspace the person no longer belongs to (removed, or deleted in another tab).
  workspace_unavailable: [409, "This workspace isn’t available to you anymore."],
  workspace_limit: [409, "You can own up to 5 workspaces."],
  first_workspace: [409, "Your first workspace can only be deleted together with your account."],
  workspace_deletion_incomplete: [
    503,
    "The workspace wasn’t fully deleted. Some of its brands may already be gone. Try again to finish it.",
  ],
  workspace_has_members: [
    409,
    "You own a workspace that other people use. Transfer it or remove them before deleting your account.",
  ],
  // Unsplash answered that this hour's requests are used up (docs/environment-variables.md: UNSPLASH_ACCESS_KEY).
  stock_rate_limited: [429, "Stock photos are busy right now. Try again in a few minutes."],
  style_changed: [409, "This style changed in another window. Reload it to see the latest version."],
  style_full: [409, "A moodboard holds up to 30 images. Remove one to add another."],
  style_limit: [409, "This workspace has 500 styles, the most it can hold. Delete one to make another."],
} as const;

export class ApiError extends Error {
  readonly status: number;
  constructor(readonly code: ApiErrorCode) {
    const [status, message] = failures[code];
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function privateJson(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" },
  });
}

/** Never serialize provider/database errors, credentials, request bodies, or stack traces.
 * Unexpected errors and server-side failures (5xx) are logged without their messages. */
export function errorResponse(error: unknown): Response {
  const safe = error instanceof ApiError ? error : new ApiError("internal_error");
  if (!(error instanceof ApiError)) logServerError("api_unexpected_error", error);
  else if (error.status >= 500) logServerError("api_server_error", error);
  return privateJson({ error: { code: safe.code, message: safe.message } }, safe.status);
}

/** Short machine codes only, e.g. Postgres "23505", Node "ECONNRESET", PostgREST "PGRST116". */
const SAFE_CODE = /^[A-Za-z0-9_.-]{1,40}$/;
const MAX_FRAMES = 6;

/**
 * Writes one JSON line for a server failure so it appears in Vercel's runtime logs.
 * Messages, request paths, headers and bodies are never written: they can carry emails,
 * tokens, one-time codes or provider diagnostics. Only the error type, a short code and
 * the code locations ("at ..." stack frames) are kept. Logging can never throw.
 */
export function logServerError(event: string, error: unknown, details: Record<string, string | undefined> = {}): void {
  try {
    const name = error instanceof Error ? error.name : typeof error;
    const rawCode =
      typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : undefined;
    const code = typeof rawCode === "string" && SAFE_CODE.test(rawCode) ? rawCode : undefined;
    const frames =
      error instanceof Error && typeof error.stack === "string"
        ? error.stack
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.startsWith("at "))
            .slice(0, MAX_FRAMES)
        : [];
    logServerEvent(event, { name, code, ...details, frames });
  } catch {
    /* A broken logger must never change the response. */
  }
}

/**
 * Writes one failure line from fields that are already safe to keep (see logServerError), and
 * emails the owner about it when alerts are switched on (docs/monitoring.md). Never throws.
 */
export function logServerEvent(event: string, fields: Record<string, string | string[] | undefined>): void {
  try {
    console.error(JSON.stringify({ event, ...fields }));
  } catch {
    /* A broken logger must never change the response. */
  }
  alertOwner(event, fields);
}
