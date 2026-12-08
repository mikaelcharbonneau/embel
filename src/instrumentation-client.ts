import { initBotId } from "botid/client/core";
import { reportClientError } from "./components/monitoring/report-client-error";
import { BOT_PROTECTED_ROUTES } from "./domain/bot-protected-routes";

// Attaches Vercel BotID's invisible challenge to the calls that start paid AI work and to the
// account forms (sign-in, sign-up, password reset, resend confirmation).
// Skipped automatically in local development. A failure here must never break the app.
try {
  initBotId({ protect: BOT_PROTECTED_ROUTES.map((path) => ({ path, method: "POST" })) });
} catch {
  /* The server check fails open too. */
}

// Tells the server when a page breaks in someone's browser, which the server cannot see by itself
// (docs/monitoring.md). Only the error's type and code locations are sent, never its message.
try {
  window.addEventListener("error", (event) => reportClientError(event.error, "error"));
  window.addEventListener("unhandledrejection", (event) => reportClientError(event.reason, "rejection"));
} catch {
  /* Monitoring must never break the app. */
}
