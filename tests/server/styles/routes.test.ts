import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({ context: vi.fn(), upload: vi.fn(), save: vi.fn() }));
vi.mock("@/server/styles", () => ({
  getStyleContext: f.context,
  addUploadItem: f.upload,
  saveStyleChanges: f.save,
  getStyleDetail: vi.fn(),
  deleteStyle: vi.fn(),
}));
vi.mock("@/server/config", () => ({ getApplicationOrigin: () => "https://embel.test" }));
import { POST as upload } from "@/app/api/styles/[styleId]/items/upload/route";
import { PATCH } from "@/app/api/styles/[styleId]/route";

const S = randomUUID();
const params = { params: Promise.resolve({ styleId: S }) };
const headers = { origin: "https://embel.test", "sec-fetch-site": "same-origin" };

beforeEach(() => {
  vi.resetAllMocks();
  f.context.mockResolvedValue({ client: {}, userId: randomUUID() });
  f.upload.mockResolvedValue({ ok: true });
  f.save.mockResolvedValue({ ok: true });
});

describe("style routes", () => {
  it("refuse writes from another origin before reading the session", async () => {
    const response = await PATCH(
      new Request(`https://embel.test/api/styles/${S}`, {
        method: "PATCH",
        headers: { origin: "https://evil.example", "content-type": "application/json" },
        body: JSON.stringify({ expectedRevision: 1 }),
      }),
      params,
    );
    expect(response.status).toBe(403);
    expect(f.context).not.toHaveBeenCalled();
  });

  it("save a valid change and refuse an invalid one", async () => {
    const send = (body: unknown) =>
      PATCH(
        new Request(`https://embel.test/api/styles/${S}`, {
          method: "PATCH",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        params,
      );
    expect((await send({ expectedRevision: 2, style: { status: "saved" } })).status).toBe(200);
    expect(f.save).toHaveBeenCalledWith(expect.anything(), S, { expectedRevision: 2, style: { status: "saved" } });
    expect((await send({ expectedRevision: 2, style: { status: "published" } })).status).toBe(422);
  });

  it("accept an image upload with its placement and decoded name, and refuse anything else", async () => {
    const id = randomUUID();
    const send = (query: string, type: string, extra: Record<string, string> = {}) =>
      upload(
        new Request(`https://embel.test/api/styles/${S}/items/upload?${query}`, {
          method: "POST",
          headers: { ...headers, "content-type": type, ...extra },
          body: new Uint8Array([1, 2, 3]),
        }),
        params,
      );
    const ok = await send(`id=${id}&x=-10&y=20&w=240&z=1`, "image/png", { "x-embel-file-name": "Mood%20board.png" });
    expect(ok.status).toBe(201);
    expect(f.upload).toHaveBeenCalledWith(
      expect.anything(),
      S,
      { id, x: -10, y: 20, w: 240, z: 1 },
      "Mood board.png",
      new Uint8Array([1, 2, 3]),
    );
    expect((await send(`id=${id}&x=0&y=0&w=240&z=1`, "image/svg+xml")).status).toBe(422);
    expect((await send(`id=${id}&x=0&y=0&w=10&z=1`, "image/png")).status).toBe(422);
    expect((await send(`id=nope&x=0&y=0&w=240&z=1`, "image/png")).status).toBe(422);
    expect((await send(`id=${id}&x=0&y=0&w=240&z=1`, "image/png", { "x-embel-file-name": "%E0%A4%A" })).status).toBe(
      422,
    );
    expect(f.upload).toHaveBeenCalledTimes(1);
  });
});
