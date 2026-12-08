import { describe, expect, it } from "vitest";
import { writeStylePrompt } from "@/components/styles/sample-style";
import { nextStyleOperation, placementOf, savableRules } from "@/components/styles/style-sync";
import {
  boardImageFromItem,
  initialStudioState,
  studioStateFromDetail,
  type BoardImage,
  type StudioState,
} from "@/components/styles/studio-state";
import type { CustomStyleDetail, StockPhoto, StyleBoardItemView, StyleRule } from "@/domain/custom-styles";

const STYLE_ID = "10000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "20000000-0000-4000-8000-000000000002";
const itemId = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ruleId = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = "2026-12-08T20:00:00.000Z";

const photo: StockPhoto = {
  provider: "unsplash",
  id: "linen",
  imageUrl: "https://images.unsplash.com/linen?w=1080",
  thumbUrl: "https://images.unsplash.com/linen?w=400",
  width: 1200,
  height: 800,
  colour: "#ebe3d6",
  alt: "linen in morning light",
  photographerName: "Ana",
  photographerUrl: "https://unsplash.com/@ana",
  photoUrl: "https://unsplash.com/photos/linen",
  downloadLocation: "https://api.unsplash.com/photos/linen/download",
};

const boardImage = (n: number, overrides: Partial<BoardImage> = {}): BoardImage => ({
  id: itemId(n),
  key: `stock:${n}`,
  origin: "stock",
  src: "https://images.unsplash.com/x",
  thumb: "https://images.unsplash.com/x",
  width: 800,
  height: 600,
  label: `Photo ${n}`,
  detail: "",
  colour: null,
  credit: null,
  stock: { ...photo, id: `p${n}`, token: `token-${n}` },
  x: 10 * n,
  y: 20 * n,
  w: 200,
  z: n,
  note: null,
  ...overrides,
});

const savedItem = (n: number, overrides: Partial<StyleBoardItemView> = {}): StyleBoardItemView => ({
  id: itemId(n),
  source: { kind: "stock", photo: { ...photo, id: `p${n}` } },
  x: 10 * n,
  y: 20 * n,
  w: 200,
  z: n,
  note: null,
  addedAt: NOW,
  previewUrl: null,
  ...overrides,
});

const detail = (board: StyleBoardItemView[], style: Partial<CustomStyleDetail["style"]> = {}): CustomStyleDetail => ({
  style: {
    id: STYLE_ID,
    workspaceId: WORKSPACE_ID,
    createdBy: null,
    name: "Untitled style",
    description: null,
    status: "draft",
    palette: [],
    rules: [],
    stylePrompt: null,
    boardNote: null,
    coverItemId: null,
    revision: 4,
    createdAt: NOW,
    updatedAt: NOW,
    ...style,
  },
  board,
});

const screen = (board: BoardImage[], state: Partial<StudioState> = {}): StudioState => ({
  ...initialStudioState,
  board,
  ...state,
});

const rule = (n: number, text: string, overrides: Partial<StyleRule> = {}): StyleRule => ({
  id: ruleId(n),
  heading: "colour",
  level: "must",
  text,
  inferred: false,
  ...overrides,
});

describe("saving a custom style as it changes", () => {
  it("does nothing for an empty board, and creates the style with its first image", () => {
    expect(nextStyleOperation(screen([]), null)).toBeNull();
    expect(nextStyleOperation(screen([boardImage(1)]), null)).toEqual({ kind: "create" });
    expect(nextStyleOperation(screen([boardImage(1)]), null, new Set([itemId(1)]))).toBeNull();
  });

  it("adds each new image on its own, in board order, skipping ones the server refused", () => {
    const local = screen([boardImage(1), boardImage(2), boardImage(3)]);
    expect(nextStyleOperation(local, detail([savedItem(1)]))).toEqual({ kind: "add", image: local.board[1] });
    expect(nextStyleOperation(local, detail([savedItem(1)]), new Set([itemId(2)]))).toEqual({
      kind: "add",
      image: local.board[2],
    });
  });

  it("sends only what moved or changed, with the revision it was made from", () => {
    const local = screen([
      boardImage(1, { x: 15.4, w: 260 }),
      boardImage(2, { note: "  the warm light  " }),
      boardImage(3),
    ]);
    const server = detail([savedItem(1), savedItem(2), savedItem(3)]);
    expect(nextStyleOperation(local, server)).toEqual({
      kind: "patch",
      body: {
        expectedRevision: 4,
        upsertItems: [
          { id: itemId(1), x: 15, w: 260 },
          { id: itemId(2), note: "the warm light" },
        ],
      },
    });
  });

  it("clears a note emptied in the composer and removes images taken off the board", () => {
    const local = screen([boardImage(1, { note: "   " })]);
    const server = detail([savedItem(1, { note: "soft" }), savedItem(2)]);
    expect(nextStyleOperation(local, server)).toEqual({
      kind: "patch",
      body: { expectedRevision: 4, upsertItems: [{ id: itemId(1), note: null }], removeItemIds: [itemId(2)] },
    });
  });

  it("saves the board note and the status, and nothing else, before the style is built", () => {
    const local = screen([boardImage(1)], { boardNote: "calm, sunlit", status: "saved", name: "Linen" });
    expect(nextStyleOperation(local, detail([savedItem(1)]))).toEqual({
      kind: "patch",
      body: { expectedRevision: 4, style: { boardNote: "calm, sunlit", status: "saved" } },
    });
  });

  it("saves the rule sheet once built, leaving out rules still empty, with its prompt", () => {
    const rules = [rule(1, "  Warm neutrals only  "), rule(2, ""), rule(3, "No neon", { level: "never" })];
    const local = screen([boardImage(1)], {
      built: true,
      name: "  Linen light ",
      palette: [{ hex: "#EBE3D6", name: "Linen" }],
      rules,
    });
    const operation = nextStyleOperation(local, detail([savedItem(1)]));
    const saved = [rule(1, "Warm neutrals only"), rule(3, "No neon", { level: "never" })];
    expect(operation).toEqual({
      kind: "patch",
      body: {
        expectedRevision: 4,
        style: {
          name: "Linen light",
          palette: [{ hex: "#EBE3D6", name: "Linen" }],
          rules: saved,
          stylePrompt: writeStylePrompt("Linen light", saved),
        },
      },
    });
    // Once the server has it, nothing is left to send (palette colours compare case-insensitively).
    const server = detail([savedItem(1)], {
      name: "Linen light",
      palette: [{ hex: "#ebe3d6", name: "Linen" }],
      rules: saved,
      stylePrompt: writeStylePrompt("Linen light", saved),
    });
    expect(nextStyleOperation(local, server)).toBeNull();
  });

  it("keeps board placements inside what the routes accept", () => {
    expect(placementOf({ x: -20_000.2, y: 12.6, w: 10, z: -3 })).toEqual({ x: -10_000, y: 13, w: 48, z: 0 });
    expect(placementOf({ x: 20_000, y: 0, w: 9_000, z: 2.4 })).toEqual({ x: 10_000, y: 0, w: 2_000, z: 2 });
  });

  it("trims rules and drops empty ones", () => {
    expect(savableRules([rule(1, " a "), rule(2, "   ")])).toEqual([rule(1, "a")]);
  });
});

describe("reopening a saved custom style", () => {
  it("shows Unsplash photos from Unsplash with their credit, and stored files through Embel", () => {
    const stock = boardImageFromItem(savedItem(1, { note: "soft" }), STYLE_ID);
    expect(stock).toMatchObject({
      id: itemId(1),
      key: "stock:p1",
      origin: "stock",
      src: photo.imageUrl,
      label: "Linen in morning light",
      note: "soft",
      credit: {
        name: "Ana",
        profileUrl: "https://unsplash.com/@ana?utm_source=embel&utm_medium=referral",
        photoUrl: "https://unsplash.com/photos/linen?utm_source=embel&utm_medium=referral",
      },
    });
    const file = savedItem(2, {
      source: {
        kind: "file",
        origin: "upload",
        fileId: itemId(9),
        name: "moodboard.png",
        mimeType: "image/png",
        width: 640,
        height: 480,
      },
    });
    expect(boardImageFromItem(file, STYLE_ID)).toMatchObject({
      key: `item:${itemId(2)}`,
      origin: "upload",
      src: `/api/styles/${STYLE_ID}/items/${itemId(2)}/image`,
      label: "moodboard.png",
      width: 640,
      credit: null,
    });
    expect(boardImageFromItem({ ...file, previewUrl: "/preview" }, STYLE_ID).src).toBe("/preview");
  });

  it("opens with its board, notes and rule sheet, and sends nothing until something changes", () => {
    const saved = detail([savedItem(1), savedItem(2, { note: "texture" })], {
      name: "Linen light",
      status: "saved",
      boardNote: "calm",
      palette: [{ hex: "#ebe3d6", name: null }],
      rules: [rule(1, "Warm neutrals only")],
      stylePrompt: writeStylePrompt("Linen light", [rule(1, "Warm neutrals only")]),
    });
    const state = studioStateFromDetail(saved);
    expect(state).toMatchObject({ built: true, name: "Linen light", status: "saved", boardNote: "calm" });
    expect(state.board.map((image) => image.note)).toEqual([null, "texture"]);
    expect(nextStyleOperation(state, saved)).toBeNull();
    expect(studioStateFromDetail(detail([])).built).toBe(false);
  });
});
