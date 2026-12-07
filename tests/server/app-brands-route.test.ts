import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ getAuthenticatedContext: vi.fn(), createProject: vi.fn() }));
vi.mock("../../src/server/auth/context", () => ({ getAuthenticatedContext: mocks.getAuthenticatedContext }));
vi.mock("../../src/server/data/projects", () => ({ createProject: mocks.createProject }));
vi.mock("../../src/server/config", () => ({ getApplicationOrigin: () => "https://embel.test" }));

import { POST } from "../../src/app/api/app/brands/route";

const USER = "11111111-1111-4111-8111-111111111111";
const KEY = "22222222-2222-4222-8222-222222222222";
const token = ["eyJhbGciOiJIUzI1NiJ9", "eyJleHAiOjQxMDI0NDQ4MDB9", "c2lnbmF0dXJl"].join(".");
const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("https://embel.test/api/app/brands", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-embel-account": USER,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/app/brands", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getAuthenticatedContext.mockResolvedValue({ userId: USER, workspaceId: "ws", client: {} });
    mocks.createProject.mockImplementation(async (_auth, input) => ({ id: "project-1", ...input }));
  });

  it("saves the prompt as a new brand with competitor research as its first turn, keyed by the app's request", async () => {
    const response = await post({ prompt: "A skincare studio", requestKey: KEY });
    expect(response.status).toBe(201);
    const [, input] = mocks.createProject.mock.calls[0]!;
    expect(input).toMatchObject({ title: "Untitled brand", scope: "complete_brand", requestKey: KEY });
    expect(input.context.description).toBe("A skincare studio");
    expect(input.context.intake.guidedInterview.turns).toEqual([
      expect.objectContaining({ stage: "competitors", purpose: "research", inputRevision: 1 }),
    ]);
  });

  it("refuses an empty prompt, a missing request key or extra fields, and saves nothing", async () => {
    for (const body of [
      { prompt: " ", requestKey: KEY },
      { prompt: "A brand" },
      { prompt: "A", requestKey: KEY, x: 1 },
    ]) {
      expect((await post(body)).status).toBe(422);
    }
    expect(mocks.createProject).not.toHaveBeenCalled();
  });

  it("refuses a request whose account header is not the signed-in person", async () => {
    const response = await post({ prompt: "A brand", requestKey: KEY }, { "x-embel-account": KEY });
    expect(response.status).toBe(401);
    expect(mocks.createProject).not.toHaveBeenCalled();
  });

  it("still refuses a browser request from another site", async () => {
    const response = await POST(
      new Request("https://embel.test/api/app/brands", {
        method: "POST",
        headers: { origin: "https://evil.test", "content-type": "application/json" },
        body: JSON.stringify({ prompt: "A brand", requestKey: KEY }),
      }),
    );
    expect(response.status).toBe(403);
    expect(mocks.getAuthenticatedContext).not.toHaveBeenCalled();
  });
});
