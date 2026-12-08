# Custom styles: saving and stock photos

_December 8, 2026. Part 2 of the "Create a custom style" plan (Claude Doc "Create a custom style:
implementation plan"). Part 1 is the screen; part 3, the AI that reads a moodboard, is not built._

A custom style is a moodboard of up to 30 images that Embel will read into a rule sheet (Logo, Type,
Colour, Layout, Imagery; each rule MUST, SHOULD or NEVER), a palette and a style prompt. Styles belong
to a workspace, like brands: every member sees and edits them. The shared shapes are in
`src/domain/custom-styles.ts` (used by the screen and the server alike); request bodies are in
`src/domain/custom-style-saving.ts`.

## Data

Migrations `supabase/migrations/20261208150000_custom_styles.sql` and `20261208160000_style_photo_key_order.sql` (the JSON shape checks sort keys with `collate "C"`, because production sorts text in en_US order).

| Table | What it holds |
| --- | --- |
| `public.styles` | One row per style: workspace (`owner_id`), who started it (`created_by`, cleared when their account is deleted), name, description, status (`draft` or `saved`), palette, rules, style prompt, a note about the whole board, cover image, `revision`, dates. |
| `public.style_board_items` | The board's images: origin (`unsplash`, `library`, `upload`), for Unsplash the photo's own addresses and credit, for files the stored copy at `<workspace>/styles/<style>/<item>.webp` in the private `fluid-assets` bucket, the place on the board (x, y, width, stacking order) and the person's note. |

- **Reading:** row-level security shows both tables to members of the workspace only.
- **Writing:** nobody writes the tables directly. The person's own login calls `create_style`,
  `save_style_changes` and `delete_style`. The web server, after verifying the person's session, calls
  `add_style_stock_item` (only with a search result it signed), `add_style_file_item` (after it stored
  the file) and `duplicate_style` (it then copies the files), all granted to `service_role` only. Each
  checks membership of the style's workspace again; an outsider gets the same "not found" as for a
  style that does not exist.
- **Ids** of new styles and images are made in the browser, so a retried request never makes a second
  one. Adding the same image again changes nothing.
- **Revisions:** every saved change adds one. A save names the revision it was made from; an older one
  is refused with `style_changed` (409), so two windows never silently overwrite each other.
- **Cover:** the image chosen, or else the first image added.
- **Limits:** 30 images a board (`style_full`), 500 styles a workspace (`style_limit`), the field
  lengths in `custom-styles.ts`. The database checks the JSON shapes itself.
- **Deletion and export:** rows go with their workspace; files with its `<workspace>/` prefix. The
  account export includes both tables and the files. The daily clean-up also removes style files no
  board item points at (left by a failed save or a removal whose file deletion failed).

## Routes

All JSON, private and uncached; writes check the request's origin. The workspace is the one the
browser names in `X-Embel-Workspace` for the list and for creating; the other routes act in the
style's own workspace.

| Route | What it does | Answer |
| --- | --- | --- |
| `GET /api/styles` | The workspace's styles, most recently changed first | `{styles: CustomStyleSummary[]}` |
| `POST /api/styles` `{id}` | Starts a draft | `CustomStyleDetail` |
| `GET /api/styles/{id}` | One style with its board | `CustomStyleDetail` |
| `PATCH /api/styles/{id}` | One autosave: `{expectedRevision, style?, upsertItems?, removeItemIds?}` | `CustomStyleDetail` |
| `DELETE /api/styles/{id}` | Deletes the style and its files | `{deleted: true}` |
| `POST /api/styles/{id}/duplicate` `{id}` | Copies the style as a draft named "… copy" | `CustomStyleDetail` |
| `POST /api/styles/{id}/items/stock` `{id, x, y, w, z, token}` | Adds an Unsplash photo from a search | `CustomStyleDetail` |
| `POST /api/styles/{id}/items/library` `{id, assetVersionId, x, y, w, z}` | Copies a Library picture | `CustomStyleDetail` |
| `POST /api/styles/{id}/items/upload?id=&x=&y=&w=&z=` | Adds an uploaded PNG, JPEG or WebP (raw body, at most 10 MB; file name in `X-Embel-File-Name`) | `CustomStyleDetail` |
| `GET /api/styles/{id}/items/{item}/image` | A stored picture, for members only | WebP |
| `GET /api/stock/unsplash?query=&page=&perPage=&orientation=&color=` | Unsplash search | `StockSearchResult` |

Stored pictures are re-encoded as WebP, turned upright and at most 2048 px a side; metadata is dropped.

**Saving as you go** (`src/components/styles/style-sync.ts`): signed in, the screen compares what it
shows with the last answer from the server, 600 ms after the last change, and sends the difference one
request at a time. The style is created with its first image; each new image goes through its own
route; moves, notes, removals and the rule sheet go in one `PATCH` with the revision of the last
answer. Rules still empty are left out, and the name, palette, rules and prompt are sent only once the
style is built. An image the server refuses (unreadable, or a full board) is taken off the board with a
message. Any other failure stops saving and shows "Couldn’t save your latest changes" with Try again;
`style_changed` asks to close and reopen the style. Save style marks the style saved and closes once
the server has everything; closing waits for the last save, and asks before leaving only when it
failed. Signed out, nothing is saved and Save style is off. The Styles page lists the workspace's
styles (drafts marked), opens one at `/styles/{id}`, and renames, duplicates or deletes from each
card's menu. The rule sheet is still the stand-in example until part 3 is built.

## Unsplash

[Unsplash API guidelines](https://help.unsplash.com/api-guidelines/unsplash-api-guidelines), as built:

- **Key:** `UNSPLASH_ACCESS_KEY`, server only ([environment-variables.md](environment-variables.md)).
  Set in production on December 8, 2026. Without it the search answers 503 and the Stock tab says
  stock photos aren’t available. A demo key allows 50 requests an hour (the screen remembers each
  search for an hour while it is open); apply for production access before launch.
- **Search:** through Embel's server (`src/server/stock/unsplash.ts`), safe content only
  (`content_filter=high`). Each result carries a token signed with a key derived from the access key,
  valid 24 hours, so adding a photo needs no second Unsplash request and a board can only hold photos
  Embel found.
- **Hotlinking:** photos are shown from Unsplash's own addresses (`ixid` kept) and never copied. Load
  them with a plain `<img>`, not the Next.js image optimizer, which would serve copies from our server.
- **Credit:** "Photo by NAME on Unsplash", NAME linking to the photographer's profile and "Unsplash" to
  `UNSPLASH_HOME_URL`, both with `utm_source=embel&utm_medium=referral` (`src/domain/stock-images.ts`).
- **Download tracking:** the server requests the photo's `download_location` when it is first added to
  a board.
- **Open question:** whether reading a stock photo with AI (part 3) is within Unsplash's terms is worth
  asking Unsplash before launch.
