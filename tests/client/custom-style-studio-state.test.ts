import { describe, expect, it } from "vitest";
import { sampleBuiltStyle, writeStylePrompt } from "@/components/styles/sample-style";
import { searchSampleStock, stockQuery } from "@/components/styles/sample-stock";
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

  it("searches the sample stock by words, orientation and colour", async () => {
    expect(stockQuery("  clay ", "Nature")).toBe("clay");
    expect(stockQuery("", "Ceramics")).toBe("Ceramics");
    expect(stockQuery("", "All")).toBe("");
    const ceramics = await searchSampleStock({ query: "ceramics", orientation: null, color: null });
    expect(ceramics.map((item) => item.label)).toEqual(["Clay vase", "Stoneware cup"]);
    const landscapes = await searchSampleStock({ query: "", orientation: "landscape", color: "orange" });
    expect(landscapes.map((item) => item.label)).toEqual(["Desert sun", "Oak grain"]);
    expect(ceramics.every((item) => item.credit === null && item.src.startsWith("data:image/svg+xml,"))).toBe(true);
  });
});
