import {
  nextRuleLevel,
  STYLE_BOARD_MAX_IMAGES,
  STYLE_NAME_MAX_LENGTH,
  STYLE_NOTE_MAX_LENGTH,
  STYLE_RULES_PER_HEADING_MAX,
  type CustomStyleDetail,
  type StockSearchPhoto,
  type StyleBoardItemView,
  type StylePaletteColour,
  type StyleRule,
  type StyleRuleHeading,
  type StyleStatus,
} from "@/domain/custom-styles";
import { withUnsplashUtm } from "@/domain/stock-images";

/**
 * The Create a custom style screen's state, kept apart from the screen so it can be tested without a browser.
 * Phase 1 keeps everything in the browser; saving (phase 2) turns a board image into a `StyleBoardItem`.
 */

export type StudioStep = "board" | "rules" | "preview";
export type ImageOrigin = "stock" | "library" | "upload";

/** "Photo by NAME on Unsplash", with links; null for the person's own pictures. */
export type ImageCredit = { name: string; profileUrl: string; photoUrl: string };

/** An image the board can hold, from any of the three sources. */
export type SourceImage = {
  /** Stable per source: "stock:<id>", "library:<asset id>", "upload:<uuid>". Stops the same image being added twice. */
  key: string;
  origin: ImageOrigin;
  src: string;
  thumb: string;
  width: number;
  height: number;
  /** What the picture shows, for screen readers and the tile's name. */
  label: string;
  /** Under the name in the source grid: the category, the brand or "Uploaded". */
  detail: string;
  /** Average colour, shown while the picture loads and used by the sample palette. */
  colour: string | null;
  credit: ImageCredit | null;
  /** The search result, kept so saving can hand Unsplash's token to the server. */
  stock: StockSearchPhoto | null;
  /** A Library picture's asset version, which saving copies onto the board. */
  assetVersionId?: string;
};

export type BoardImage = SourceImage & {
  id: string;
  x: number;
  y: number;
  w: number;
  z: number;
  note: string | null;
};

export type ComposerFrame = { x: number; y: number; w: number; h: number; minimized: boolean };

export type StudioState = {
  step: StudioStep;
  building: boolean;
  built: boolean;
  board: BoardImage[];
  selectedId: string | null;
  boardNote: string | null;
  draft: string;
  composer: ComposerFrame | null;
  name: string;
  palette: StylePaletteColour[];
  rules: StyleRule[];
  /** "saved" once Save style was pressed; a style closed before that stays a draft. */
  status: StyleStatus;
  sampleSeed: number;
};

/** What Build style returns (a sample in phase 1, the AI's reading in phase 3). */
export type BuiltStyle = { name: string; palette: StylePaletteColour[]; rules: StyleRule[] };

export const COMPOSER_MIN_WIDTH = 320;
export const COMPOSER_MIN_HEIGHT = 72;
export const COMPOSER_DEFAULT_WIDTH = 560;
const NEW_IMAGE_WIDTH = 200;

export const initialStudioState: StudioState = {
  step: "board",
  building: false,
  built: false,
  board: [],
  selectedId: null,
  boardNote: null,
  draft: "",
  composer: null,
  name: "Untitled style",
  palette: [],
  rules: [],
  status: "draft",
  sampleSeed: 0,
};

export type StudioAction =
  | { type: "add"; image: SourceImage; id: string; at?: { x: number; y: number } }
  | { type: "move"; id: string; x: number; y: number }
  | { type: "front"; id: string }
  | { type: "select"; id: string | null }
  | { type: "remove"; id: string }
  | { type: "draft"; text: string }
  | { type: "send" }
  | { type: "composer"; frame: ComposerFrame }
  | { type: "build-start" }
  | { type: "build-done"; style: BuiltStyle }
  | { type: "build-failed" }
  | { type: "step"; step: StudioStep }
  | { type: "rename"; name: string }
  | { type: "rule-cycle"; id: string }
  | { type: "rule-edit"; id: string; text: string }
  | { type: "rule-remove"; id: string }
  | { type: "rule-add"; heading: StyleRuleHeading; id: string }
  | { type: "rebuild"; style: BuiltStyle }
  | { type: "regenerate" }
  | { type: "load"; detail: CustomStyleDetail }
  | { type: "status"; status: StyleStatus }
  | { type: "drop"; id: string };

/** Where a new image lands when it is clicked in rather than dropped: a loose cascade that stays in view. */
function cascade(count: number) {
  const slots = [
    { x: 48, y: 88 },
    { x: 296, y: 64 },
    { x: 544, y: 104 },
    { x: 120, y: 336 },
    { x: 392, y: 312 },
    { x: 640, y: 352 },
  ];
  const slot = slots[count % slots.length]!;
  const round = Math.floor(count / slots.length);
  return { x: slot.x + round * 24, y: slot.y + round * 24 };
}

const topZ = (board: readonly BoardImage[]) => board.reduce((max, image) => Math.max(max, image.z), 0);

export function studioReducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case "add": {
      const existing = state.board.find((image) => image.key === action.image.key);
      if (existing) return { ...state, selectedId: existing.id };
      if (state.board.length >= STYLE_BOARD_MAX_IMAGES) return state;
      const place = action.at
        ? { x: Math.round(action.at.x - NEW_IMAGE_WIDTH / 2), y: Math.round(action.at.y - 80) }
        : cascade(state.board.length);
      const image: BoardImage = {
        ...action.image,
        id: action.id,
        ...place,
        w: NEW_IMAGE_WIDTH,
        z: topZ(state.board) + 1,
        note: null,
      };
      return { ...state, board: [...state.board, image], selectedId: image.id };
    }
    case "move":
      return {
        ...state,
        board: state.board.map((image) =>
          image.id === action.id ? { ...image, x: Math.round(action.x), y: Math.round(action.y) } : image,
        ),
      };
    case "front": {
      const z = topZ(state.board);
      const image = state.board.find((item) => item.id === action.id);
      if (!image || image.z === z) return state;
      return { ...state, board: state.board.map((item) => (item.id === action.id ? { ...item, z: z + 1 } : item)) };
    }
    case "select":
      return { ...state, selectedId: action.id && state.board.some((i) => i.id === action.id) ? action.id : null };
    case "remove":
      return {
        ...state,
        board: state.board.filter((image) => image.id !== action.id),
        selectedId: state.selectedId === action.id ? null : state.selectedId,
      };
    case "draft":
      return { ...state, draft: action.text };
    case "send": {
      const note = state.draft.trim().slice(0, STYLE_NOTE_MAX_LENGTH);
      if (!note) return state;
      if (state.selectedId)
        return {
          ...state,
          draft: "",
          board: state.board.map((image) => (image.id === state.selectedId ? { ...image, note } : image)),
        };
      return { ...state, draft: "", boardNote: note };
    }
    case "composer":
      return { ...state, composer: action.frame };
    case "build-start":
      return state.building ? state : { ...state, building: true };
    case "build-done":
      return {
        ...state,
        building: false,
        built: true,
        step: "rules",
        selectedId: null,
        name: action.style.name,
        palette: action.style.palette,
        rules: action.style.rules,
      };
    case "load":
      return studioStateFromDetail(action.detail);
    case "status":
      return { ...state, status: action.status };
    case "drop":
      return {
        ...state,
        board: state.board.filter((image) => image.id !== action.id),
        selectedId: state.selectedId === action.id ? null : state.selectedId,
      };
    case "build-failed":
      return { ...state, building: false };
    case "step":
      return action.step !== "board" && !state.built ? state : { ...state, step: action.step };
    case "rename": {
      const name = action.name.slice(0, STYLE_NAME_MAX_LENGTH);
      return { ...state, name };
    }
    case "rule-cycle":
      return {
        ...state,
        rules: state.rules.map((rule) =>
          rule.id === action.id ? { ...rule, level: nextRuleLevel(rule.level) } : rule,
        ),
      };
    case "rule-edit":
      return {
        ...state,
        // An edited rule is the person's own, so it is no longer marked as guessed.
        rules: state.rules.map((rule) =>
          rule.id === action.id ? { ...rule, text: action.text, inferred: false } : rule,
        ),
      };
    case "rule-remove":
      return { ...state, rules: state.rules.filter((rule) => rule.id !== action.id) };
    case "rule-add": {
      const count = state.rules.filter((rule) => rule.heading === action.heading).length;
      if (count >= STYLE_RULES_PER_HEADING_MAX) return state;
      const rule: StyleRule = { id: action.id, heading: action.heading, level: "should", text: "", inferred: false };
      // Added at the end of its heading, so the order under each heading is kept.
      let lastIndex = -1;
      state.rules.forEach((item, index) => {
        if (item.heading === action.heading) lastIndex = index;
      });
      const rules = [...state.rules];
      rules.splice(lastIndex < 0 ? rules.length : lastIndex + 1, 0, rule);
      return { ...state, rules };
    }
    case "rebuild":
      return { ...state, palette: action.style.palette, rules: action.style.rules };
    case "regenerate":
      return { ...state, sampleSeed: state.sampleSeed + 1 };
  }
}

/** Rules that would be lost by Rebuild: any edit, addition or removal since the last build. */
export function rulesEdited(current: readonly StyleRule[], built: readonly StyleRule[]) {
  if (current.length !== built.length) return true;
  return current.some((rule, index) => {
    const other = built[index];
    return !other || other.id !== rule.id || other.text !== rule.text || other.level !== rule.level;
  });
}

/** Keeps a box of the given size inside the board. */
export function clampToBoard(
  frame: { x: number; y: number; w: number; h: number },
  board: { width: number; height: number },
) {
  return {
    x: Math.max(0, Math.min(Math.max(0, board.width - frame.w), Math.round(frame.x))),
    y: Math.max(0, Math.min(Math.max(0, board.height - frame.h), Math.round(frame.y))),
  };
}

/** A saved board image as the screen shows it: Unsplash photos from Unsplash, files through Embel's image route. */
export function boardImageFromItem(item: StyleBoardItemView, styleId: string): BoardImage {
  const place = { id: item.id, x: item.x, y: item.y, w: item.w, z: item.z, note: item.note };
  if (item.source.kind === "stock") {
    const photo = item.source.photo;
    return {
      ...place,
      key: `stock:${photo.id}`,
      origin: "stock",
      src: photo.imageUrl,
      thumb: photo.thumbUrl,
      width: photo.width,
      height: photo.height,
      label: photo.alt?.trim()
        ? photo.alt.trim().charAt(0).toUpperCase() + photo.alt.trim().slice(1)
        : `Photo by ${photo.photographerName}`,
      detail: "",
      colour: photo.colour,
      credit: {
        name: photo.photographerName,
        profileUrl: withUnsplashUtm(photo.photographerUrl),
        photoUrl: withUnsplashUtm(photo.photoUrl),
      },
      stock: null,
    };
  }
  const src = item.previewUrl ?? `/api/styles/${styleId}/items/${item.id}/image`;
  return {
    ...place,
    key: `item:${item.id}`,
    origin: item.source.origin,
    src,
    thumb: src,
    width: item.source.width,
    height: item.source.height,
    label: item.source.name,
    detail: "",
    colour: null,
    credit: null,
    stock: null,
  };
}

/** An existing style reopened: its board, and its rule sheet when it has been built. */
export function studioStateFromDetail(detail: CustomStyleDetail): StudioState {
  const { style, board } = detail;
  const built = style.rules.length > 0;
  return {
    ...initialStudioState,
    built,
    board: board.map((item) => boardImageFromItem(item, style.id)),
    boardNote: style.boardNote,
    name: style.name,
    palette: style.palette,
    rules: style.rules,
    status: style.status,
  };
}
