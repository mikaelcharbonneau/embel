import "server-only";
import { waitUntil } from "@vercel/functions";
import { sendEmail, type EmailResult } from "../email/send";

/**
 * Emails the owner when the server logs a failure (docs/monitoring.md).
 *
 * Off until `EMBEL_ALERT_EMAIL` holds one address. Mail goes through the app's own sender, which
 * only sends from Vercel production, so previews and tests never email anyone.
 *
 * At most one email per kind of failure per hour: the hour is part of the idempotency key, so
 * Resend sends one even when many function instances see the same failure, and each instance also
 * remembers what it already reported. The email carries what the log line carries (the failure's
 * name, error type, short code, route pattern) and never a message, an address or a person's data.
 */

type Environment = Record<string, string | undefined>;
type Fields = Record<string, string | string[] | undefined>;

const LOGS_URL = "https://vercel.com/embel/embel/logs";
const EVENT = /^[a-z][a-z0-9_]{2,60}$/;
const reported = new Map<string, string>();

/** Tests only: forget what this instance already reported. */
export function clearAlertMemory(): void {
  reported.clear();
}

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function alertRecipient(env: Environment = process.env): string | null {
  const value = env.EMBEL_ALERT_EMAIL?.trim();
  return value && value.length <= 254 && /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/u.test(value) ? value : null;
}

/** Sends the alert for one logged failure, or does nothing. Resolves to what happened; never throws. */
export async function sendFailureAlert(
  event: string,
  fields: Fields,
  deps: { env?: Environment; now?: Date; fetch?: typeof fetch } = {},
): Promise<EmailResult | { status: "skipped" }> {
  try {
    const env = deps.env ?? process.env;
    const to = alertRecipient(env);
    if (!to || !EVENT.test(event)) return { status: "skipped" };
    const now = deps.now ?? new Date();
    const hour = now.toISOString().slice(0, 13).replace(/[-T]/g, "");
    if (reported.get(event) === hour) return { status: "skipped" };
    reported.set(event, hour);
    const lines = Object.entries(fields)
      .filter(([key, value]) => key !== "frames" && typeof value === "string" && value.length > 0)
      .map(([key, value]) => `${key}: ${String(value).slice(0, 120)}`);
    const frames = Array.isArray(fields.frames) ? fields.frames.slice(0, 6).map((frame) => frame.slice(0, 200)) : [];
    const text = [
      `Embel logged a failure: ${event}`,
      "",
      ...lines,
      ...(frames.length ? ["", "Where in the code:", ...frames] : []),
      "",
      `Time: ${now.toISOString()}`,
      `Logs: ${LOGS_URL}`,
      "",
      "You get at most one email an hour for each kind of failure, so this may have happened more than once.",
    ].join("\n");
    return await sendEmail(
      {
        to,
        subject: `Embel alert: ${event}`,
        text,
        html: `<pre style="font:14px/1.5 ui-monospace,monospace;white-space:pre-wrap">${escapeHtml(text)}</pre>`,
        idempotencyKey: `alert:${event}:${hour}`,
      },
      { env, fetch: deps.fetch },
    );
  } catch {
    return { status: "skipped" };
  }
}

/** Starts the alert without making the request wait for it. */
export function alertOwner(event: string, fields: Fields): void {
  try {
    if (!alertRecipient()) return;
    const sending = sendFailureAlert(event, fields).catch(() => undefined);
    try {
      waitUntil(sending);
    } catch {
      /* Outside a request there is nothing to keep alive; the send still runs. */
    }
  } catch {
    /* An alert must never change what the app does. */
  }
}
