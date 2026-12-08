import { z } from "zod";

/**
 * Custom styles: a moodboard of images that Embel reads into a rule sheet (Logo, Type, Colour, Layout, Imagery,
 * each rule MUST, SHOULD or NEVER), a palette and one style prompt. Shared by the Create a custom style screen,
 * the routes that save styles and the stock photo search, so the browser and the server agree on one shape.
 */

export const STYLE_BOARD_MIN_IMAGES_TO_BUILD = 3;
export const STYLE_BOARD_MAX_IMAGES = 30;
export const STYLE_NAME_MAX_LENGTH = 60;
export const STYLE_DESCRIPTION_MAX_LENGTH = 200;
export const STYLE_NOTE_MAX_LENGTH = 500;
export const STYLE_RULE_MAX_LENGTH = 200;
export const STYLE_RULES_PER_HEADING_MAX = 8;
export const STYLE_PALETTE_MAX_COLOURS = 8;
export const STYLE_PROMPT_MAX_LENGTH = 1_500;

const timestamp = z.iso.datetime({ offset: true });
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const hexColour = z.string().regex(/^#[0-9a-f]{6}$/i);
const httpsUrl = z.url({ protocol: /^https$/ });
const boardCoordinate = z.number().int().min(-10_000).max(10_000);

/** The five headings of every rule sheet, in display order. */
export const styleRuleHeadingSchema = z.enum(["logo", "type", "colour", "layout", "imagery"]);
export type StyleRuleHeading = z.infer<typeof styleRuleHeadingSchema>;
export const STYLE_RULE_HEADINGS = styleRuleHeadingSchema.options;

/** MUST = what makes the style; SHOULD = typical, can be dropped; NEVER = what breaks it. */
export const styleRuleLevelSchema = z.enum(["must", "should", "never"]);
export type StyleRuleLevel = z.infer<typeof styleRuleLevelSchema>;

export const styleRuleSchema = z.strictObject({
  id: z.uuid(),
  heading: styleRuleHeadingSchema,
  level: styleRuleLevelSchema,
  text: z.string().trim().min(1).max(STYLE_RULE_MAX_LENGTH),
  /** True when the rule was guessed (for example a Logo rule read from photos with no logo in them). */
  inferred: z.boolean(),
});
export type StyleRule = z.infer<typeof styleRuleSchema>;

export const stylePaletteColourSchema = z.strictObject({
  hex: hexColour,
  name: z.string().trim().min(1).max(40).nullable(),
});
export type StylePaletteColour = z.infer<typeof stylePaletteColourSchema>;

/** Unsplash's own colour filter values (search/photos `color`). */
export const stockColourSchema = z.enum([
  "black_and_white",
  "black",
  "white",
  "yellow",
  "orange",
  "red",
  "purple",
  "magenta",
  "green",
  "teal",
  "blue",
]);
export type StockColour = z.infer<typeof stockColourSchema>;

/** Unsplash's own orientation filter values (search/photos `orientation`). */
export const stockOrientationSchema = z.enum(["landscape", "portrait", "squarish"]);
export type StockOrientation = z.infer<typeof stockOrientationSchema>;

/**
 * One stock photo as the browser may show it. Unsplash requires its own image addresses (hotlinking), a credit to
 * the photographer and Unsplash with links, and a call to `downloadLocation` when a photo is used, which the server
 * makes when the photo is added to a board (never from the browser, so the access key stays private).
 */
export const stockPhotoSchema = z.strictObject({
  provider: z.literal("unsplash"),
  id: z.string().min(1).max(64),
  /** About 1080 px wide (`urls.regular`): the board and the AI reading. */
  imageUrl: httpsUrl,
  /** About 400 px wide (`urls.small`): the source grid. */
  thumbUrl: httpsUrl,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** The photo's average colour, shown while it loads. */
  colour: hexColour.nullable(),
  alt: z.string().max(500).nullable(),
  photographerName: z.string().min(1).max(200),
  photographerUrl: httpsUrl,
  photoUrl: httpsUrl,
  downloadLocation: httpsUrl,
});
export type StockPhoto = z.infer<typeof stockPhotoSchema>;

/**
 * A search result also carries a short-lived token signed by Embel's server. The save route only accepts a stock
 * photo with a valid token, so a board cannot be given an arbitrary address. The token is not stored on the board.
 */
export const stockSearchPhotoSchema = stockPhotoSchema.extend({ token: z.string().min(1).max(2_048) });
export type StockSearchPhoto = z.infer<typeof stockSearchPhotoSchema>;

export const stockSearchRequestSchema = z.strictObject({
  query: z.string().trim().min(1).max(100),
  page: z.number().int().min(1).max(100).default(1),
  perPage: z.number().int().min(1).max(30).default(30),
  orientation: stockOrientationSchema.nullable().default(null),
  /** Unsplash's spelling, as in the route's query string. */
  color: stockColourSchema.nullable().default(null),
});
export type StockSearchRequest = z.infer<typeof stockSearchRequestSchema>;

export const stockSearchResultSchema = z.strictObject({
  photos: z.array(stockSearchPhotoSchema).max(30),
  page: z.number().int().min(1),
  totalPages: z.number().int().nonnegative(),
});
export type StockSearchResult = z.infer<typeof stockSearchResultSchema>;

/** Where a board image came from. Library pictures and uploads are stored copies; Unsplash photos are not copied. */
export const styleImageSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("stock"), photo: stockPhotoSchema }),
  z.strictObject({
    kind: z.literal("file"),
    origin: z.enum(["library", "upload"]),
    fileId: z.uuid(),
    name: z.string().min(1).max(200),
    mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
]);
export type StyleImageSource = z.infer<typeof styleImageSourceSchema>;

export const styleBoardItemSchema = z.strictObject({
  id: z.uuid(),
  source: styleImageSourceSchema,
  /** Top-left corner on the board, in board pixels. */
  x: boardCoordinate,
  y: boardCoordinate,
  /** Width on the board, in board pixels; the height follows the image's proportions. */
  w: z.number().int().min(48).max(2_000),
  /** Stacking order: higher is in front. */
  z: z.number().int().nonnegative(),
  /** What the person likes about this image, from the composer. */
  note: z.string().trim().min(1).max(STYLE_NOTE_MAX_LENGTH).nullable(),
  addedAt: timestamp,
});
export type StyleBoardItem = z.infer<typeof styleBoardItemSchema>;

/** A board item as the browser receives it: stored files come with a short-lived private preview address. */
/** A same-origin private route for stored files (membership checked on each request), the Unsplash address for stock. */
const previewAddress = z.string().min(1).max(2_048);

export const styleBoardItemViewSchema = styleBoardItemSchema.extend({ previewUrl: previewAddress.nullable() });
export type StyleBoardItemView = z.infer<typeof styleBoardItemViewSchema>;

export const styleStatusSchema = z.enum(["draft", "saved"]);
export type StyleStatus = z.infer<typeof styleStatusSchema>;

export const customStyleSchema = z.strictObject({
  id: z.uuid(),
  workspaceId: z.uuid(),
  /** Cleared when the person who made it deletes their account; the style stays in the workspace. */
  createdBy: z.uuid().nullable(),
  name: z.string().trim().min(1).max(STYLE_NAME_MAX_LENGTH),
  description: z.string().trim().max(STYLE_DESCRIPTION_MAX_LENGTH).nullable(),
  status: styleStatusSchema,
  palette: z.array(stylePaletteColourSchema).max(STYLE_PALETTE_MAX_COLOURS),
  rules: z.array(styleRuleSchema).max(STYLE_RULE_HEADINGS.length * STYLE_RULES_PER_HEADING_MAX),
  /** One paragraph for the image model, written from the rules; null until the style is built. */
  stylePrompt: z.string().trim().min(1).max(STYLE_PROMPT_MAX_LENGTH).nullable(),
  /** A note to the whole board, sent from the composer with no image selected. */
  boardNote: z.string().trim().min(1).max(STYLE_NOTE_MAX_LENGTH).nullable(),
  coverItemId: z.uuid().nullable(),
  revision,
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type CustomStyle = z.infer<typeof customStyleSchema>;

/** A style with its board, as the Create a custom style screen opens it. */
export const customStyleDetailSchema = z.strictObject({
  style: customStyleSchema,
  board: z.array(styleBoardItemViewSchema).max(STYLE_BOARD_MAX_IMAGES),
});
export type CustomStyleDetail = z.infer<typeof customStyleDetailSchema>;

/** One card on the Styles page. */
export const customStyleSummarySchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(STYLE_NAME_MAX_LENGTH),
  description: z.string().max(STYLE_DESCRIPTION_MAX_LENGTH).nullable(),
  status: styleStatusSchema,
  palette: z.array(stylePaletteColourSchema).max(STYLE_PALETTE_MAX_COLOURS),
  coverUrl: previewAddress.nullable(),
  updatedAt: timestamp,
});
export type CustomStyleSummary = z.infer<typeof customStyleSummarySchema>;

/** Rules grouped under their headings, in display order. */
export function rulesByHeading(rules: readonly StyleRule[]): Record<StyleRuleHeading, StyleRule[]> {
  const grouped = Object.fromEntries(STYLE_RULE_HEADINGS.map((heading) => [heading, [] as StyleRule[]])) as Record<
    StyleRuleHeading,
    StyleRule[]
  >;
  for (const rule of rules) grouped[rule.heading].push(rule);
  return grouped;
}

/** The next level when a rule's MUST / SHOULD / NEVER badge is pressed. */
export function nextRuleLevel(level: StyleRuleLevel): StyleRuleLevel {
  return level === "must" ? "should" : level === "should" ? "never" : "must";
}

export function canBuildStyle(board: readonly unknown[]): boolean {
  return board.length >= STYLE_BOARD_MIN_IMAGES_TO_BUILD;
}
