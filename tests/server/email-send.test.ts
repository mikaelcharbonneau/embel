import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { getEmailTransport, sendEmail, type EmailMessage } from "@/server/email/send";

// Obvious fake values only; no request leaves the test.
const KEY = "re_FakeKeyForTests_123456";
const message: EmailMessage = {
  to: "invitee@example.test",
  subject: "Join Studio team on Embel",
  text: "Plain text",
  html: "<p>HTML</p>",
  idempotencyKey: "invite-0f3c2a1b",
};
const production = { VERCEL_ENV: "production", RESEND_API_KEY: KEY };
const local = { EMBEL_LOCAL_MAILPIT_URL: "http://127.0.0.1:54324" };

function fakeFetch(status: number, body: unknown) {
  return vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
    Response.json(body as Record<string, unknown>, { status }),
  );
}

describe("where the app's emails go", () => {
  it("uses Resend in Vercel production only, with a well-formed key", () => {
    expect(getEmailTransport(production)).toEqual({ kind: "resend", apiKey: KEY });
    expect(getEmailTransport({ VERCEL_ENV: "production" })).toBeNull();
    expect(getEmailTransport({ VERCEL_ENV: "production", RESEND_API_KEY: "not-a-key" })).toBeNull();
    // A preview never sends, even with a key and a local mail catcher configured.
    expect(getEmailTransport({ ...production, ...local, VERCEL_ENV: "preview" })).toBeNull();
  });

  it("uses the local Mailpit only at a loopback http address", () => {
    expect(getEmailTransport(local)).toEqual({ kind: "mailpit", url: "http://127.0.0.1:54324" });
    for (const url of [
      "https://mail.example.test",
      "http://192.168.1.5:54324",
      "http://user:pw@127.0.0.1:54324",
      "nope",
    ])
      expect(getEmailTransport({ EMBEL_LOCAL_MAILPIT_URL: url }), url).toBeNull();
    expect(getEmailTransport({})).toBeNull();
  });
});

describe("sendEmail", () => {
  it("sends one message through Resend with the idempotency key and the Embel sender", async () => {
    const fetch = fakeFetch(200, { id: "email_123" });
    expect(await sendEmail(message, { env: production, fetch })).toEqual({ status: "sent", id: "email_123" });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${KEY}`, "Idempotency-Key": "invite-0f3c2a1b" });
    expect(JSON.parse(String(init?.body))).toEqual({
      from: "Embel <noreply@embel.xyz>",
      to: ["invitee@example.test"],
      subject: "Join Studio team on Embel",
      text: "Plain text",
      html: "<p>HTML</p>",
    });
  });

  it("sends to the local Mailpit in its own format", async () => {
    const fetch = fakeFetch(200, { ID: "local123" });
    expect(await sendEmail(message, { env: local, fetch })).toEqual({ status: "sent", id: "local123" });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:54324/api/v1/send");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      From: { Email: "noreply@embel.xyz", Name: "Embel" },
      To: [{ Email: "invitee@example.test" }],
    });
  });

  it("says unavailable without sending when no transport is configured", async () => {
    const fetch = fakeFetch(200, { id: "never" });
    expect(await sendEmail(message, { env: { VERCEL_ENV: "preview", RESEND_API_KEY: KEY }, fetch })).toEqual({
      status: "unavailable",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses messages that could add headers or recipients", async () => {
    const fetch = fakeFetch(200, { id: "never" });
    for (const bad of [
      { ...message, to: "a@example.test, b@example.test" },
      { ...message, to: "Someone <a@example.test>" },
      { ...message, subject: "Hello\r\nBcc: x@example.test" },
      { ...message, idempotencyKey: "short" },
      { ...message, text: "" },
    ])
      expect(await sendEmail(bad, { env: production, fetch })).toEqual({ status: "rejected" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("tells a retryable failure from a final one", async () => {
    expect(await sendEmail(message, { env: production, fetch: fakeFetch(500, {}) })).toEqual({
      status: "failed",
      retryable: true,
    });
    expect(await sendEmail(message, { env: production, fetch: fakeFetch(429, {}) })).toEqual({
      status: "failed",
      retryable: true,
    });
    expect(await sendEmail(message, { env: production, fetch: fakeFetch(422, {}) })).toEqual({
      status: "failed",
      retryable: false,
    });
    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await sendEmail(message, { env: production, fetch: offline })).toEqual({
      status: "failed",
      retryable: true,
    });
  });
});
