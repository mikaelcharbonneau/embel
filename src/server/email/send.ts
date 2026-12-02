import "server-only";

/**
 * The app's own emails (workspace invitations; docs/workspaces.md). Supabase Auth sends sign-up and
 * password emails itself; this module is only for messages the app writes.
 *
 * Where mail goes:
 * - Vercel production: Resend's HTTP API with `RESEND_API_KEY`, a sending-only key for embel.xyz.
 * - Local development (not on Vercel): the local Supabase stack's Mailpit, when
 *   `EMBEL_LOCAL_MAILPIT_URL` points at it (a loopback `http` address, e.g. `http://127.0.0.1:54324`).
 * - Anywhere else (Vercel previews, a missing key): nothing is sent and the caller hears
 *   "unavailable", so a preview can never email a real person.
 *
 * Recipients and keys are never logged or returned.
 */

type Environment = Record<string, string | undefined>;

export const EMAIL_SENDER = { name: "Embel", address: "noreply@embel.xyz" } as const;

export type EmailMessage = {
  /** One recipient. */
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Repeating a send with the same key sends one email (Resend keeps keys for 24 hours). */
  idempotencyKey: string;
};

export type EmailTransport = { kind: "resend"; apiKey: string } | { kind: "mailpit"; url: string };

export type EmailResult =
  | { status: "sent"; id: string }
  | { status: "unavailable" }
  | { status: "rejected" }
  | { status: "failed"; retryable: boolean };

const RESEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function getEmailTransport(env: Environment = process.env): EmailTransport | null {
  if (env.VERCEL_ENV === "production") {
    const apiKey = env.RESEND_API_KEY?.trim();
    return apiKey && /^re_[A-Za-z0-9_]{10,200}$/u.test(apiKey) ? { kind: "resend", apiKey } : null;
  }
  // Previews and other Vercel environments never send.
  if (env.VERCEL_ENV) return null;
  const raw = env.EMBEL_LOCAL_MAILPIT_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname) || url.username || url.password) return null;
    if (url.pathname !== "/" || url.search || url.hash) return null;
    return { kind: "mailpit", url: url.origin };
  } catch {
    return null;
  }
}

/** A single plain address: no display name, no line breaks, at most 254 characters. */
const plainAddress = (value: string) =>
  value.length <= 254 && /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/u.test(value);

/** Refuses anything that could add headers or recipients before it reaches a provider. */
function wellFormed(message: EmailMessage) {
  return (
    plainAddress(message.to) &&
    message.subject.length > 0 &&
    message.subject.length <= 200 &&
    !/[\r\n]/u.test(message.subject) &&
    message.text.length > 0 &&
    message.text.length <= 20_000 &&
    message.html.length > 0 &&
    message.html.length <= 100_000 &&
    /^[A-Za-z0-9._:-]{8,256}$/u.test(message.idempotencyKey)
  );
}

export async function sendEmail(
  message: EmailMessage,
  deps: { env?: Environment; fetch?: typeof fetch } = {},
): Promise<EmailResult> {
  if (!wellFormed(message)) return { status: "rejected" };
  const transport = getEmailTransport(deps.env ?? process.env);
  if (!transport) return { status: "unavailable" };
  const request = deps.fetch ?? fetch;
  try {
    const response =
      transport.kind === "resend"
        ? await request(RESEND_URL, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${transport.apiKey}`,
              "Content-Type": "application/json",
              "Idempotency-Key": message.idempotencyKey,
            },
            body: JSON.stringify({
              from: `${EMAIL_SENDER.name} <${EMAIL_SENDER.address}>`,
              to: [message.to],
              subject: message.subject,
              text: message.text,
              html: message.html,
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          })
        : await request(`${transport.url}/api/v1/send`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              From: { Email: EMAIL_SENDER.address, Name: EMAIL_SENDER.name },
              To: [{ Email: message.to }],
              Subject: message.subject,
              Text: message.text,
              HTML: message.html,
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
    if (!response.ok) return { status: "failed", retryable: response.status === 429 || response.status >= 500 };
    const body = (await response.json().catch(() => null)) as { id?: unknown; ID?: unknown } | null;
    const id = transport.kind === "resend" ? body?.id : body?.ID;
    return typeof id === "string" && id.length > 0 && id.length <= 200
      ? { status: "sent", id }
      : { status: "failed", retryable: false };
  } catch {
    // A timeout or network failure: the email may or may not have gone. Repeating with the same
    // idempotency key cannot send it twice through Resend.
    return { status: "failed", retryable: true };
  }
}
