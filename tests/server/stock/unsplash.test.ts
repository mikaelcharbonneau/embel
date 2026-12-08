import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({ person: vi.fn() }));
vi.mock("@/server/auth/context", () => ({ getPersonContext: f.person }));
import { UNSPLASH_HOME_URL, stockSearchParamsSchema, withUnsplashUtm } from "@/domain/stock-images";
import { ApiError } from "@/server/http/errors";
import { searchUnsplash, trackUnsplashDownload, verifyStockSelection } from "@/server/stock/unsplash";
import { GET } from "@/app/api/stock/unsplash/route";

const env = { UNSPLASH_ACCESS_KEY: "test-access-key-not-real" };
const IXID = "M3wxMjA3fDB8MXxzZWFyY2h8MXx8Y29mZmVlfGVufDB8fHx8MTcwMDAwMDAwMHww";

function rawPhoto(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    width: 4000,
    height: 3000,
    color: "#C0A080",
    blur_hash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
    alt_description: "a cup of\u0000 coffee",
    description: null,
    urls: {
      raw: `https://images.unsplash.com/photo-${id}?ixid=${IXID}&ixlib=rb-4.0.3`,
      full: `https://images.unsplash.com/photo-${id}?ixid=${IXID}&q=85`,
      regular: `https://images.unsplash.com/photo-${id}?crop=entropy&fm=jpg&ixid=${IXID}&q=80&w=1080`,
      small: `https://images.unsplash.com/photo-${id}?crop=entropy&fm=jpg&ixid=${IXID}&q=80&w=400`,
      thumb: `https://images.unsplash.com/photo-${id}?crop=entropy&fm=jpg&ixid=${IXID}&q=80&w=200`,
    },
    links: {
      html: `https://unsplash.com/photos/${id}`,
      download_location: `https://api.unsplash.com/photos/${id}/download?ixid=${IXID}`,
    },
    user: { name: "Jane Doe", username: "janedoe", links: { html: "https://unsplash.com/@janedoe" } },
    ...overrides,
  };
}

function reply(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "x-ratelimit-remaining": "40", ...headers },
  });
}

const query = stockSearchParamsSchema.parse({ query: " coffee ", perPage: "10", color: "teal" });

async function searchOne(photo = rawPhoto("abc123")) {
  const fetchMock = vi.fn(async () => reply({ total: 1, total_pages: 1, results: [photo] }));
  return searchUnsplash(query, { env, fetch: fetchMock as unknown as typeof fetch });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("stock search query", () => {
  it("parses URL strings, defaults and refuses out-of-range values", () => {
    expect(stockSearchParamsSchema.parse({ query: "  tea " })).toEqual({
      query: "tea",
      page: 1,
      perPage: 30,
      orientation: null,
      color: null,
    });
    expect(stockSearchParamsSchema.parse({ query: "tea", page: "3", perPage: "12", orientation: "squarish" })).toEqual({
      query: "tea",
      page: 3,
      perPage: 12,
      orientation: "squarish",
      color: null,
    });
    for (const bad of [
      { query: "" },
      { query: "x".repeat(101) },
      { query: "tea", perPage: "31" },
      { query: "tea", page: "101" },
      { query: "tea\u0007" },
      { query: "tea", page: "1.5" },
      { query: "tea", color: "pink" },
      { query: "tea", orientation: "wide" },
      { query: "tea", extra: "1" },
    ])
      expect(stockSearchParamsSchema.safeParse(bad).success).toBe(false);
  });

  it("adds both referral parameters and keeps existing ones", () => {
    expect(withUnsplashUtm("https://unsplash.com/@janedoe")).toBe(
      "https://unsplash.com/@janedoe?utm_source=embel&utm_medium=referral",
    );
    expect(withUnsplashUtm("https://unsplash.com/photos/a?x=1")).toBe(
      "https://unsplash.com/photos/a?x=1&utm_source=embel&utm_medium=referral",
    );
    expect(UNSPLASH_HOME_URL).toBe("https://unsplash.com/?utm_source=embel&utm_medium=referral");
  });
});

describe("searchUnsplash", () => {
  it("is unavailable without an access key and makes no request", async () => {
    const fetchMock = vi.fn();
    for (const missing of [{}, { UNSPLASH_ACCESS_KEY: "  " }])
      await expect(
        searchUnsplash(query, { env: missing, fetch: fetchMock as unknown as typeof fetch }),
      ).rejects.toMatchObject({ code: "integration_unavailable", status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the key only in headers, always asks for safe content, and maps photos with credits", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      reply({ total: 1234, total_pages: 124, results: [rawPhoto("abc123")] }),
    );
    const page = await searchUnsplash(query, { env, fetch: fetchMock as unknown as typeof fetch });

    const [url, init] = fetchMock.mock.calls[0]!;
    const sent = new URL(String(url));
    expect(sent.origin + sent.pathname).toBe("https://api.unsplash.com/search/photos");
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      query: "coffee",
      page: "1",
      per_page: "10",
      content_filter: "high",
      color: "teal",
    });
    expect(String(url)).not.toContain(env.UNSPLASH_ACCESS_KEY);
    expect(init?.headers).toMatchObject({
      Authorization: `Client-ID ${env.UNSPLASH_ACCESS_KEY}`,
      "Accept-Version": "v1",
    });
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    expect(page).toMatchObject({ page: 1, totalPages: 100 });
    const [photo] = page.photos;
    expect(photo).toMatchObject({
      provider: "unsplash",
      id: "abc123",
      imageUrl: rawPhoto("abc123").urls.regular,
      thumbUrl: rawPhoto("abc123").urls.small,
      width: 4000,
      height: 3000,
      colour: "#c0a080",
      alt: "a cup of coffee",
      photographerName: "Jane Doe",
      photographerUrl: "https://unsplash.com/@janedoe?utm_source=embel&utm_medium=referral",
      photoUrl: "https://unsplash.com/photos/abc123?utm_source=embel&utm_medium=referral",
      downloadLocation: rawPhoto("abc123").links.download_location,
    });
    expect(photo!.imageUrl).toContain(`ixid=${IXID}`);
    expect(photo!.token.length).toBeLessThanOrEqual(2048);
    expect(JSON.stringify(page)).not.toContain(env.UNSPLASH_ACCESS_KEY);
  });

  it("drops photos whose links are not Unsplash's own https URLs", async () => {
    const good = rawPhoto("good1");
    const bad = [
      rawPhoto("bad1", { urls: { ...good.urls, regular: "https://evil.example/photo.jpg" } }),
      rawPhoto("bad2", { urls: { ...good.urls, small: "http://images.unsplash.com/photo-bad2" } }),
      rawPhoto("bad3", { links: { ...good.links, html: "https://unsplash.com.evil.example/photos/bad3" } }),
      rawPhoto("bad4", {
        links: {
          html: "https://unsplash.com/photos/bad4",
          download_location: "https://evil.example/photos/bad4/download",
        },
      }),
      rawPhoto("bad5", {
        links: {
          html: "https://unsplash.com/photos/bad5",
          download_location: "https://api.unsplash.com/photos/other/download",
        },
      }),
      rawPhoto("bad6", { user: { name: "X", username: "x", links: { html: "javascript:alert(1)" } } }),
      rawPhoto("bad7", { urls: { ...good.urls, small: "https://user:pw@images.unsplash.com/photo-bad7" } }),
      rawPhoto("bad 8"),
      { id: "bad9" },
    ];
    const fetchMock = vi.fn(async () => reply({ total: 10, total_pages: 1, results: [...bad, good] }));
    const page = await searchUnsplash(query, { env, fetch: fetchMock as unknown as typeof fetch });
    expect(page.photos.map((photo) => photo.id)).toEqual(["good1"]);
  });

  it("falls back for a missing colour, alt text and name", async () => {
    const page = await searchOne(
      rawPhoto("abc123", {
        color: "red",
        blur_hash: null,
        alt_description: null,
        description: "  Morning  light ",
        user: { name: null, username: "janedoe", links: { html: "https://unsplash.com/@janedoe" } },
      }),
    );
    expect(page.photos[0]).toMatchObject({ colour: null, alt: "Morning light", photographerName: "janedoe" });
  });

  it("reports rate limiting separately from other failures", async () => {
    for (const response of [
      () => reply({ errors: ["Rate Limit Exceeded"] }, 403, { "x-ratelimit-remaining": "0" }),
      () => reply({ errors: ["Too many"] }, 429),
    ]) {
      const fetchMock = vi.fn(async () => response());
      await expect(searchUnsplash(query, { env, fetch: fetchMock as unknown as typeof fetch })).rejects.toMatchObject({
        code: "stock_rate_limited",
        status: 429,
      });
    }
    for (const response of [
      () => reply({ errors: ["OAuth error"] }, 401),
      () => reply({ errors: ["Forbidden"] }, 403, { "x-ratelimit-remaining": "12" }),
      () => reply({}, 500),
      () => new Response("not json", { status: 200 }),
      () => reply({ total: "many", results: [] }),
    ]) {
      const fetchMock = vi.fn(async () => response());
      await expect(searchUnsplash(query, { env, fetch: fetchMock as unknown as typeof fetch })).rejects.toMatchObject({
        code: "integration_unavailable",
      });
    }
    const network = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(searchUnsplash(query, { env, fetch: network as unknown as typeof fetch })).rejects.toMatchObject({
      code: "integration_unavailable",
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(env.UNSPLASH_ACCESS_KEY);
  });

  it("logs when few requests are left this hour", async () => {
    const fetchMock = vi.fn(async () =>
      reply({ total: 0, total_pages: 0, results: [] }, 200, {
        "x-ratelimit-remaining": "3",
        "x-ratelimit-limit": "50",
      }),
    );
    await searchUnsplash(query, { env, fetch: fetchMock as unknown as typeof fetch });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('"remaining":"3"'));
  });
});

describe("selection tokens", () => {
  it("round-trips the selection a search issued", async () => {
    const [photo] = (await searchOne()).photos;
    const { token, ...stored } = photo!;
    expect(verifyStockSelection(token, { env })).toEqual(stored);
  });

  it("refuses tampered, foreign, expired, future and malformed tokens", async () => {
    const [photo] = (await searchOne()).photos;
    const token = photo!.token;
    const [payload, signature] = token.split(".") as [string, string];
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    decoded.photo.imageUrl = "https://images.unsplash.com/photo-other";
    const tampered = `${Buffer.from(JSON.stringify(decoded)).toString("base64url")}.${signature}`;
    const flipped = `${payload}.${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;

    const refuse = (value: unknown, options: { env?: Record<string, string>; now?: number } = { env }) =>
      expect(() => verifyStockSelection(value, options)).toThrowError(
        expect.objectContaining({ code: "invalid_input" }),
      );
    refuse(tampered);
    refuse(flipped);
    refuse(token, { env: { UNSPLASH_ACCESS_KEY: "another-fake-key" } });
    refuse(token, { env, now: Date.now() + 24 * 60 * 60 * 1000 + 60_000 });
    refuse(token, { env, now: Date.now() - 60 * 60 * 1000 });
    for (const value of [undefined, 42, "", "abc", `${payload}`, `${token}.x`, "a".repeat(5000), { token }])
      refuse(value);
    expect(() => verifyStockSelection(token, { env: {} })).toThrowError(
      expect.objectContaining({ code: "integration_unavailable" }),
    );
    expect(verifyStockSelection(token, { env, now: Date.now() + 23 * 60 * 60 * 1000 }).id).toBe("abc123");
  });
});

describe("trackUnsplashDownload", () => {
  async function selection() {
    const [photo] = (await searchOne()).photos;
    return verifyStockSelection(photo!.token, { env });
  }

  it("requests only the photo's own download location with the key header", async () => {
    const chosen = await selection();
    const fetchMock = vi.fn<typeof fetch>(async () => reply({ url: "https://x" }));
    await trackUnsplashDownload(chosen, { env, fetch: fetchMock as unknown as typeof fetch });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(chosen.downloadLocation);
    expect(init?.headers).toMatchObject({
      Authorization: `Client-ID ${env.UNSPLASH_ACCESS_KEY}`,
      "Accept-Version": "v1",
    });
    expect(init?.redirect).toBe("error");
  });

  it("refuses other locations and swallows failures", async () => {
    const chosen = await selection();
    const fetchMock = vi.fn(async () => reply({}));
    for (const downloadLocation of [
      "https://evil.example/photos/abc123/download",
      "https://api.unsplash.com/photos/other/download",
      "http://api.unsplash.com/photos/abc123/download",
      "https://api.unsplash.com/users/abc123",
    ])
      await trackUnsplashDownload(
        { ...chosen, downloadLocation },
        { env, fetch: fetchMock as unknown as typeof fetch },
      );
    await trackUnsplashDownload(chosen, { env: {}, fetch: fetchMock as unknown as typeof fetch });
    expect(fetchMock).not.toHaveBeenCalled();

    const failing = [
      vi.fn(async () => reply({}, 500)),
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    ];
    for (const fetchFail of failing)
      await expect(
        trackUnsplashDownload(chosen, { env, fetch: fetchFail as unknown as typeof fetch }),
      ).resolves.toBeUndefined();
    expect(failing.every((mock) => mock.mock.calls.length === 1)).toBe(true);
    await expect(trackUnsplashDownload(null as never, { env })).resolves.toBeUndefined();
  });
});

describe("GET /api/stock/unsplash", () => {
  const request = (search: string) => new Request(`https://embel.invalid/api/stock/unsplash${search}`);

  it("refuses signed-out people before searching", async () => {
    f.person.mockRejectedValue(new ApiError("unauthenticated"));
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await GET(request("?query=coffee"));
    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("validates the query and answers 503 without a key", async () => {
    f.person.mockResolvedValue({ userId: "person", client: {} });
    vi.stubEnv("UNSPLASH_ACCESS_KEY", "");
    const fetchMock = vi.spyOn(globalThis, "fetch");
    expect((await GET(request("?query=&perPage=99"))).status).toBe(422);
    const response = await GET(request("?query=coffee&orientation="));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect((await response.json()).error.code).toBe("integration_unavailable");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers a private page of photos", async () => {
    f.person.mockResolvedValue({ userId: "person", client: {} });
    vi.stubEnv("UNSPLASH_ACCESS_KEY", env.UNSPLASH_ACCESS_KEY);
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(reply({ total: 1, total_pages: 1, results: [rawPhoto("abc123")] }));
    const response = await GET(request("?query=coffee&page=2&orientation=portrait"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toMatchObject({ page: 2, photos: [{ id: "abc123", provider: "unsplash" }] });
    expect(new URL(String(fetchMock.mock.calls[0]![0])).searchParams.get("orientation")).toBe("portrait");
  });
});
