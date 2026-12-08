import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeAssertion, testAppId, testKeyId, testPublicKey } from "../helpers/app-attest";

vi.mock("server-only", () => ({}));
const checkBotId = vi.hoisted(() => vi.fn());
vi.mock("botid/server", () => ({ checkBotId }));
const startGeneration = vi.hoisted(() => vi.fn());
vi.mock("../../src/server/auth/context", () => ({
  getAuthenticatedContext: vi.fn(async () => ({ userId: USER })),
}));
vi.mock("../../src/server/engine/start", () => ({
  startGeneration,
  WorkflowStartError: class WorkflowStartError extends Error {},
}));
vi.mock("../../src/server/engine/runs", () => ({
  startGenerationSchema: {},
  publicRun: (run: unknown) => run,
  listGenerations: vi.fn(),
}));
const readJson = vi.hoisted(() => vi.fn());
vi.mock("../../src/server/http/request", async (original) => ({
  ...(await original<typeof import("../../src/server/http/request")>()),
  readJson,
}));
vi.mock("../../src/server/config", () => ({ getApplicationOrigin: () => "https://embel.test" }));
// One attested key for USER, kept in memory as the database functions keep it.
const store = vi.hoisted(() => ({
  counter: 0,
  fail: false,
  key: vi.fn(),
  recordCounter: vi.fn(),
}));
vi.mock("../../src/server/app/attest/store", () => ({
  supabaseAppAttestStore: () => ({
    key: store.key,
    recordCounter: store.recordCounter,
    issueChallenge: vi.fn(),
    registerKey: vi.fn(),
  }),
}));

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

import { assertionClientData } from "../../src/server/app/attest/verify";
import { POST } from "../../src/app/api/projects/[projectId]/generations/route";

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const tokenFor = (sub: string) => [part({ alg: "HS256" }), part({ exp: 4_102_444_800, sub }), "c2lnbmF0dXJl"].join(".");
const PATH = "/api/projects/p1/generations";
const BODY = '{"kind":"engine.probe","idempotencyKey":"k"}';

function appCall(
  options: { sub?: string; counter?: number; body?: string; signedBody?: string; headers?: boolean } = {},
) {
  const body = options.body ?? BODY;
  const headers: Record<string, string> = {
    authorization: `Bearer ${tokenFor(options.sub ?? USER)}`,
    "content-type": "application/json",
  };
  if (options.headers !== false) {
    const clientData = assertionClientData("POST", PATH, Buffer.from(options.signedBody ?? body));
    headers["x-embel-attest-key"] = testKeyId;
    headers["x-embel-attest-assertion"] = makeAssertion(clientData, options.counter ?? 1).toString("base64");
  }
  return POST(new Request(`https://embel.test${PATH}`, { method: "POST", headers, body }), {
    params: Promise.resolve({ projectId: "p1" }),
  });
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("EMBEL_APP_ATTEST_APP_IDS", testAppId);
  checkBotId.mockReset().mockResolvedValue({ isHuman: false, isBot: true, isVerifiedBot: false, bypassed: false });
  startGeneration.mockReset().mockResolvedValue({ run: { id: "run-1" }, reused: false });
  // The route reads the body itself: the assertion check must leave it readable.
  readJson.mockReset().mockImplementation(async (request: Request) => JSON.parse(await request.text()));
  store.counter = 0;
  store.key.mockReset().mockImplementation(async (userId: string, keyId: string) => {
    if (store.fail) throw new Error("database down");
    return userId === USER && keyId === testKeyId ? { publicKey: testPublicKey, counter: store.counter } : null;
  });
  store.recordCounter.mockReset().mockImplementation(async (_user: string, _key: string, counter: number) => {
    if (counter <= store.counter) return false;
    store.counter = counter;
    return true;
  });
  store.fail = false;
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  logged.mockRestore();
});

describe("App Attest off (the default)", () => {
  it("lets the app through on its token alone, as before, without reading assertions", async () => {
    const response = await appCall({ headers: false });
    expect(response.status).toBe(202);
    expect(store.key).not.toHaveBeenCalled();
    expect(checkBotId).not.toHaveBeenCalled();
  });
});

describe("App Attest enforced", () => {
  beforeEach(() => vi.stubEnv("EMBEL_APP_ATTEST", "enforce"));

  it("accepts a valid assertion, records its counter and leaves the body for the route", async () => {
    const response = await appCall({ counter: 5 });
    expect(response.status).toBe(202);
    expect(store.counter).toBe(5);
    expect(startGeneration).toHaveBeenCalledWith(expect.anything(), "p1", {
      kind: "engine.probe",
      idempotencyKey: "k",
    });
    expect(checkBotId).not.toHaveBeenCalled();
  });

  it("refuses a request without an assertion", async () => {
    const response = await appCall({ headers: false });
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("app_attest_required");
    expect(startGeneration).not.toHaveBeenCalled();
  });

  it("refuses the same assertion sent twice", async () => {
    expect((await appCall({ counter: 2 })).status).toBe(202);
    expect((await appCall({ counter: 2 })).status).toBe(403);
    expect(startGeneration).toHaveBeenCalledTimes(1);
  });

  it("refuses an assertion made for another body", async () => {
    const response = await appCall({ signedBody: '{"kind":"other"}' });
    expect(response.status).toBe(403);
    expect(startGeneration).not.toHaveBeenCalled();
  });

  it("refuses a key that belongs to another account", async () => {
    const response = await appCall({ sub: OTHER });
    expect(response.status).toBe(403);
    expect(startGeneration).not.toHaveBeenCalled();
  });

  it("lets the request through and logs when the check itself can't run", async () => {
    store.fail = true;
    const response = await appCall();
    expect(response.status).toBe(202);
    expect(String(logged.mock.calls[0]?.[0])).toContain('"outcome":"unavailable"');
  });

  it("still asks BotID about a browser request", async () => {
    const response = await POST(
      new Request(`https://embel.test${PATH}`, { method: "POST", headers: { origin: "https://embel.test" } }),
      { params: Promise.resolve({ projectId: "p1" }) },
    );
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("bot_detected");
    expect(checkBotId).toHaveBeenCalledTimes(1);
  });
});

describe("App Attest in report mode", () => {
  beforeEach(() => vi.stubEnv("EMBEL_APP_ATTEST", "report"));

  it("lets a request without an assertion through and logs it", async () => {
    const response = await appCall({ headers: false });
    expect(response.status).toBe(202);
    expect(String(logged.mock.calls[0]?.[0])).toContain('"outcome":"missing"');
  });

  it("checks and records a valid assertion", async () => {
    expect((await appCall({ counter: 9 })).status).toBe(202);
    expect(store.counter).toBe(9);
    expect(logged).not.toHaveBeenCalled();
  });
});
