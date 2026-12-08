import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/config", () => ({ getApplicationOrigin: () => "https://app.example.test" }));
import { POST } from "@/app/api/client-errors/route";
import { buildClientErrorReport, clientErrorFrames, clientRoutePattern } from "@/domain/client-error-report";
import { alertRecipient, clearAlertMemory, sendFailureAlert } from "@/server/monitoring/alerts";

// Obvious fake values only; no request leaves the test.
const secret = "private person@example.invalid token=abc123";
const production = {
  VERCEL_ENV: "production",
  RESEND_API_KEY: "re_FakeKeyForTests_123456",
  EMBEL_ALERT_EMAIL: "owner@example.test",
};
const stack = [
  `TypeError: ${secret}`,
  "    at render (https://app.example.test/_next/static/chunks/app/brands/account/%5BprojectId%5D/page-1a2b3c.js?dpl=dpl_x:1:2345)",
  "    at chrome-extension://abcdef/content.js:1:1",
  "    at https://app.example.test/_next/static/chunks/main-9f.js:2:10",
].join("\n");

let lines: string[];
beforeEach(() => {
  lines = [];
  clearAlertMemory();
  vi.spyOn(console, "error").mockImplementation((line: unknown) => {
    lines.push(String(line));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("what the browser reports when a page breaks", () => {
  it("reduces an address to a pattern with no ids, tokens or query", () => {
    expect(clientRoutePattern("/brands/account/3f2c1a9e-aaaa-4bbb-8ccc-1234567890ab/logo?code=private#x")).toBe(
      "/brands/account/:id/logo",
    );
    expect(clientRoutePattern("/invite/AbC123tokenValue")).toBe("/invite/:id");
    expect(clientRoutePattern("/")).toBe("/");
  });

  it("keeps Embel's own script locations only, never the message", () => {
    expect(clientErrorFrames(stack)).toEqual([
      "chunks/app/brands/account/[projectId]/page-1a2b3c.js:1:2345",
      "chunks/main-9f.js:2:10",
    ]);
    const error = Object.assign(new TypeError(secret), { stack, digest: "123456" });
    const report = buildClientErrorReport(error, "error", "/sign-in?email=person@example.invalid");
    expect(report).toMatchObject({ source: "error", name: "TypeError", path: "/sign-in", digest: "123456" });
    expect(JSON.stringify(report)).not.toContain("private");
    expect(JSON.stringify(report)).not.toContain("example.invalid");
  });

  it("ignores errors that are not from Embel's scripts, but always reports a failed page", () => {
    const foreign = Object.assign(new Error(secret), { stack: "Error\n    at chrome-extension://abcdef/a.js:1:1" });
    expect(buildClientErrorReport(foreign, "error", "/")).toBeNull();
    expect(buildClientErrorReport("just a string", "rejection", "/")).toBeNull();
    expect(buildClientErrorReport(foreign, "boundary", "/brands")).toEqual({
      source: "boundary",
      name: "Error",
      path: "/brands",
      frames: [],
    });
  });
});

describe("POST /api/client-errors", () => {
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    POST(
      new Request("https://app.example.test/api/client-errors", {
        method: "POST",
        headers: { origin: "https://app.example.test", "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
  const report = {
    source: "boundary",
    name: "TypeError",
    path: "/brands/account/3f2c1a9e-aaaa-4bbb-8ccc-1234567890ab",
    digest: "123456",
    frames: ["chunks/main-9f.js:2:10"],
  };

  it("writes one line with the type, route pattern and code locations", async () => {
    const response = await send(report);
    expect(response.status).toBe(204);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({
      event: "client_error",
      name: "TypeError",
      source: "boundary",
      routePath: "/brands/account/:id",
      digest: "123456",
      frames: ["chunks/main-9f.js:2:10"],
    });
  });

  it("refuses another site, free text and unknown fields without logging them", async () => {
    expect((await send(report, { origin: "https://elsewhere.example.test" })).status).toBe(403);
    expect((await send({ ...report, name: secret })).status).toBe(422);
    expect((await send({ ...report, frames: [secret] })).status).toBe(422);
    expect((await send({ ...report, message: secret })).status).toBe(422);
    expect(lines.join("")).not.toContain("private");
  });
});

describe("failure alerts by email", () => {
  const fakeFetch = () =>
    vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      Response.json({ id: "email_1" }),
    );
  const now = new Date("2026-12-08T07:45:00Z");

  it("is off without one well-formed address, and never sends outside production", async () => {
    expect(alertRecipient({})).toBeNull();
    expect(alertRecipient({ EMBEL_ALERT_EMAIL: "a@example.test, b@example.test" })).toBeNull();
    const fetch = fakeFetch();
    expect(
      await sendFailureAlert("request_error", {}, { env: { ...production, EMBEL_ALERT_EMAIL: "" }, fetch }),
    ).toEqual({ status: "skipped" });
    expect(
      await sendFailureAlert("request_error", {}, { env: { ...production, VERCEL_ENV: "preview" }, fetch, now }),
    ).toEqual({ status: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends one email per kind of failure per hour, keyed so Resend sends it once", async () => {
    const fetch = fakeFetch();
    const fields = { name: "TypeError", code: "23505", routePath: "/api/projects", frames: ["at run (file.js:1:2)"] };
    expect(await sendFailureAlert("request_error", fields, { env: production, fetch, now })).toEqual({
      status: "sent",
      id: "email_1",
    });
    expect(await sendFailureAlert("request_error", fields, { env: production, fetch, now })).toEqual({
      status: "skipped",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const init = fetch.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBe("alert:request_error:2026120807");
    const body = JSON.parse(String(init.body)) as { to: string[]; subject: string; text: string };
    expect(body.to).toEqual(["owner@example.test"]);
    expect(body.subject).toBe("Embel alert: request_error");
    expect(body.text).toContain("routePath: /api/projects");
    expect(body.text).toContain("at run (file.js:1:2)");
    // The next hour, or another kind of failure, sends again.
    await sendFailureAlert("request_error", fields, { env: production, fetch, now: new Date("2026-12-08T08:00:00Z") });
    await sendFailureAlert("client_error", fields, { env: production, fetch, now });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("refuses an odd event name and survives a failing mail service", async () => {
    const failing = vi.fn(async () => {
      throw new Error("network");
    });
    expect(await sendFailureAlert("Bad Event\r\n", {}, { env: production, fetch: failing, now })).toEqual({
      status: "skipped",
    });
    expect(await sendFailureAlert("request_error", {}, { env: production, fetch: failing, now })).toEqual({
      status: "failed",
      retryable: true,
    });
  });
});
