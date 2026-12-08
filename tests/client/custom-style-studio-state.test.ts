import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleBuiltStyle, writeStylePrompt } from "@/components/styles/sample-style";
import {
  fromStockPhoto,
  rememberStockSearches,
  searchUnsplashStock,
  StockSearchError,
  stockQuery,
} from "@/components/styles/stock-source";
import {
  clampToBoard,
  initialStudioState,
  rulesEdited,
  studioReducer,
  type SourceImage,
  type StudioState,
} from "@/components/styles/studio-state";
import { STYLE_BOARD_MAX_IMAGES, type StyleRule } from "@/domain/custom-styles";

let counter = 0;
const id = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
const image = (key: string, origin: SourceImage["origin"] = "stock"): SourceImage => ({
  key,
  origin,
  src: `data:image/svg+xml,${key}`,
  thumb: `data:image/svg+xml,${key}`,
  width: 800,
  height: 600,
  label: `Linen ${key}`,
  detail: "Interiors",
  colour: "#ebe3d6",
  credit: null,
  stock: null,
});
const withImages = (count: number) =>
  Array.from({ length: count }, (_, index) => index).reduce<StudioState>(
    (state, index) => studioReducer(state, { type: "add", image: image(`stock:${index}`), id: id() }),
    initialStudioState,
  );

describe("the custom style screen's state", () => {
  it("adds an image once, selects it and stacks it on top", () => {
    const first = studioReducer(initialStudioState, { type: "add", image: image("stock:a"), id: id() });
    const second = studioReducer(first, { type: "add", image: image("stock:b"), id: id(), at: { x: 300, y: 200 } });
    expect(second.board.map((item) => item.z)).toEqual([1, 2]);
    expect(second.board[1]).toMatchObject({ x: 200, y: 120, w: 200 });
    const again = studioReducer(second, { type: "add", image: image("stock:a"), id: id() });
    expect(again.board).toHaveLength(2);
    expect(again.selectedId).toBe(first.board[0]!.id);
  });

  it("stops at the board's limit", () => {
    const full = withImages(STYLE_BOARD_MAX_IMAGES);
    expect(full.board).toHaveLength(STYLE_BOARD_MAX_IMAGES);
    expect(studioReducer(full, { type: "add", image: image("stock:extra"), id: id() })).toBe(full);
  });

  it("sends a note to the selected image, or to the whole board when none is selected", () => {
    let state = withImages(2);
    const target = state.board[0]!.id;
    state = studioReducer(state, { type: "select", id: target });
    state = studioReducer(state, { type: "draft", text: "  The soft shadows  " });
    state = studioReducer(state, { type: "send" });
    expect(state.board[0]!.note).toBe("The soft shadows");
    expect(state.draft).toBe("");
    state = studioReducer(state, { type: "select", id: null });
    state = studioReducer(state, { type: "draft", text: "Warm and quiet" });
    state = studioReducer(state, { type: "send" });
    expect(state.boardNote).toBe("Warm and quiet");
    expect(studioReducer(state, { type: "send" })).toBe(state);
  });

  it("removes an image and clears its selection", () => {
    let state = withImages(2);
    const target = state.board[1]!.id;
    state = studioReducer(state, { type: "remove", id: target });
    expect(state.board).toHaveLength(1);
    expect(state.selectedId).toBeNull();
  });

  it("only opens Rules and Preview after a build, then edits rules in place", () => {
    let state = withImages(3);
    expect(studioReducer(state, { type: "step", step: "rules" }).step).toBe("board");
    const style = sampleBuiltStyle(state.board, id);
    state = studioReducer(studioReducer(state, { type: "build-start" }), { type: "build-done", style });
    expect(state).toMatchObject({ step: "rules", built: true, building: false, name: style.name });
    const logo = state.rules.find((rule) => rule.heading === "logo")!;
    state = studioReducer(state, { type: "rule-cycle", id: logo.id });
    expect(state.rules.find((rule) => rule.id === logo.id)!.level).toBe("should");
    state = studioReducer(state, { type: "rule-edit", id: logo.id, text: "A stamped monogram" });
    expect(state.rules.find((rule) => rule.id === logo.id)).toMatchObject({
      text: "A stamped monogram",
      inferred: false,
    });
    const added = id();
    state = studioReducer(state, { type: "rule-add", heading: "logo", id: added });
    const logos = state.rules.filter((rule) => rule.heading === "logo");
    expect(logos.at(-1)!.id).toBe(added);
    expect(state.rules.findIndex((rule) => rule.id === added)).toBe(3);
    expect(rulesEdited(state.rules, style.rules)).toBe(true);
    expect(rulesEdited(style.rules, style.rules)).toBe(false);
  });

  it("keeps a box inside the board", () => {
    expect(clampToBoard({ x: -20, y: 900, w: 300, h: 72 }, { width: 800, height: 600 })).toEqual({ x: 0, y: 528 });
  });
});

describe("the stand-ins used until saving and the AI are connected", () => {
  it("marks Logo and Type as inferred unless a branding picture is on the board", () => {
    const board = withImages(3).board;
    const inferred = (rules: StyleRule[]) =>
      [...new Set(rules.filter((rule) => rule.inferred).map((rule) => rule.heading))].sort();
    expect(inferred(sampleBuiltStyle(board, id).rules)).toEqual(["logo", "type"]);
    const branded = studioReducer(withImages(3), { type: "add", image: image("library:x", "library"), id: id() });
    expect(inferred(sampleBuiltStyle(branded.board, id).rules)).toEqual([]);
  });

  it("writes the prompt from the rules: mood, logo, what it has, then exclusions", () => {
    const rule = (heading: StyleRule["heading"], level: StyleRule["level"], text: string): StyleRule => ({
      id: id(),
      heading,
      level,
      text,
      inferred: false,
    });
    expect(
      writeStylePrompt("Linen and clay", [
        rule("logo", "must", "A light serif wordmark"),
        rule("colour", "must", "Warm off-white ground"),
        rule("layout", "should", "Calm, centred compositions"),
        rule("imagery", "never", "Studio flash"),
        rule("type", "should", "   "),
      ]),
    ).toBe(
      "A linen and clay look. The logo: a light serif wordmark. It has warm off-white ground. Often calm, centred compositions. No studio flash.",
    );
  });

  it("asks Unsplash for the search box, else the category, else a broad search", () => {
    expect(stockQuery("  clay ", "Nature")).toBe("clay");
    expect(stockQuery("", "Ceramics")).toBe("ceramics");
    expect(stockQuery("", "All")).toBe("aesthetic");
  });
});

describe("Unsplash stock search", () => {
  afterEach(() => vi.unstubAllGlobals());
  const photo = {
    provider: "unsplash" as const,
    id: "abc123",
    imageUrl: "https://images.unsplash.com/photo-abc123?ixid=x&w=1080",
    thumbUrl: "https://images.unsplash.com/photo-abc123?ixid=x&w=400",
    width: 1080,
    height: 1350,
    colour: "#d8c8b0",
    alt: "a clay vase on a shelf",
    photographerName: "Ana Lee",
    photographerUrl: "https://unsplash.com/@analee",
    photoUrl: "https://unsplash.com/photos/abc123",
    downloadLocation: "https://api.unsplash.com/photos/abc123/download",
    token: "signed",
  };
  const answer = (status: number, body: unknown) =>
    vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
    );

  it("shows a result with Unsplash's credit and keeps the signed token for saving", () => {
    const image = fromStockPhoto(photo);
    expect(image).toMatchObject({
      key: "stock:abc123",
      origin: "stock",
      src: photo.imageUrl,
      thumb: photo.thumbUrl,
      label: "A clay vase on a shelf",
      colour: "#d8c8b0",
      credit: {
        name: "Ana Lee",
        profileUrl: "https://unsplash.com/@analee?utm_source=embel&utm_medium=referral",
        photoUrl: "https://unsplash.com/photos/abc123?utm_source=embel&utm_medium=referral",
      },
    });
    expect(image.stock?.token).toBe("signed");
    expect(fromStockPhoto({ ...photo, alt: null }).label).toBe("Photo by Ana Lee");
  });

  it("searches through Embel's route with the filters", async () => {
    const fetch = answer(200, { photos: [photo], page: 1, totalPages: 1 });
    vi.stubGlobal("fetch", fetch);
    const images = await searchUnsplashStock(
      { query: "clay", orientation: "portrait", color: "orange" },
      new AbortController().signal,
    );
    expect(images.map((image) => image.key)).toEqual(["stock:abc123"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe(
      "/api/stock/unsplash?query=clay&perPage=30&orientation=portrait&color=orange",
    );
  });

  it.each([
    [401, "signed_out"],
    [429, "busy"],
    [503, "unavailable"],
    [500, "failed"],
  ] as const)("explains a %i answer as %s", async (status, reason) => {
    vi.stubGlobal("fetch", answer(status, { error: { code: "x" } }));
    const search = searchUnsplashStock({ query: "clay", orientation: null, color: null }, new AbortController().signal);
    await expect(search).rejects.toBeInstanceOf(StockSearchError);
    await expect(search).rejects.toMatchObject({ reason });
  });

  it("refuses an answer that isn't a search result", async () => {
    vi.stubGlobal("fetch", answer(200, { photos: [{ ...photo, imageUrl: "http://example.com/x.jpg" }], page: 1 }));
    await expect(
      searchUnsplashStock({ query: "clay", orientation: null, color: null }, new AbortController().signal),
    ).rejects.toMatchObject({ reason: "failed" });
  });

  it("remembers answers for an hour, and never a failure", async () => {
    let now = 0;
    const source = vi.fn<Parameters<typeof rememberStockSearches>[0]>(async (request) => [
      image(`stock:${request.query}`),
    ]);
    const search = rememberStockSearches(source, () => now);
    const signal = new AbortController().signal;
    const request = { query: "clay", orientation: null, color: null };
    await search(request, signal);
    await search({ ...request }, signal);
    expect(source).toHaveBeenCalledTimes(1);
    await search({ ...request, color: "orange" }, signal);
    expect(source).toHaveBeenCalledTimes(2);
    now = 60 * 60 * 1000;
    await search(request, signal);
    expect(source).toHaveBeenCalledTimes(3);
    source.mockRejectedValueOnce(new StockSearchError("busy"));
    await expect(search({ ...request, query: "olive" }, signal)).rejects.toBeInstanceOf(StockSearchError);
    await search({ ...request, query: "olive" }, signal);
    expect(source).toHaveBeenCalledTimes(5);
  });
});
