# Admin area (November 30, 2026)

`/admin` is for the people who run Embel. Its first page, **Inspiration**, changes the
images of the Inspiration gallery without a release. More pages can be added beside it.

## Who can open it

Only accounts listed in the database table `fluid_private.app_admins`. Nobody is an admin
until a row is added by hand (the owner's account, once, after the migration):

```sql
insert into fluid_private.app_admins (user_id)
select id from auth.users where email = '<the account's email>';
```

Remove the row to remove the access. An admin sees **Admin** in the account menu (the Account row at the bottom of the sidebar). Every
other account gets "not found" from the admin routes, and the database checks the list
again inside every admin function, so the web app alone cannot grant access.

## Inspiration page

Two lists: **Brands** (brand boards) and **Logos** (the logo library).

| Action | What happens |
| --- | --- |
| Add brand | A name, a description, tags, a logo image and up to four more images (colors, typefaces, socials, visuals), each with a description. It is added first in Brands. |
| Add logo | One or more images; each becomes one logo in the Logos tab, named from its file name unless a name is given. Added first in the logo library. |
| Edit | The pencil on an image (or a double click): name, description, tags and each image's description. |
| Remove | The X on an image removes it at once, with Undo. The entry leaves the gallery and the likes saved on it are cleared (each affected brand's saved likes update). It stays in the admin list as Removed. |
| Put back | The same button on a removed image. The entry returns to the gallery; cleared likes do not come back. |
| Select | Click images to select them (Shift and click selects a range), drag a box across several with a mouse, or use Select all. Escape clears the selection. |
| Change several | The bar at the bottom removes or puts back the selected images (removing several asks first), or opens Edit to add tags to all of them and move them to the start or end. |
| Reorder | Drag selected images onto another image to place them before it, or open one image and set its position. |

Several images are changed one database call each, not as one transaction: if a change
fails partway the page says so and shows what was applied.

Changes show the next time the gallery is opened. The images themselves cannot be swapped:
to replace a picture, remove the entry and add a new one.

Only add images Embel has permission to show; keep the permission records where the others
are kept (see [inspiration-logo-library.md](inspiration-logo-library.md)).

### What uploads do not do yet

- An uploaded **brand** can be browsed and liked, and its descriptions reach Creative
  direction like any brand's. It has no logo style note, so liking its logo does not yet
  steer logo concepts. Writing notes is a paid AI run
  (`scripts/build-inspiration-logo-styles.mts`) and was left out on the owner's decision
  (November 30).
- An uploaded **logo** behaves like the rest of the logo library: for inspiration only.

## How it works

- The shipped catalog stays as it is: files under `public/inspiration`, entries in
  `src/domain/inspiration-*.json`, and one immutable row each in
  `fluid_private.inspiration_catalog`.
- What an admin changes is kept beside it in `fluid_private.inspiration_catalog_edits`:
  hidden, position (`rank`) and changed text (`overrides`). The catalog row never changes.
  `resolveInspirationCatalog` in `src/domain/inspiration.ts` applies the edits; the gallery,
  the like count and the logo brief all read the catalog through it.
- An upload is a new immutable catalog row (marked `uploaded` in the edits table) whose
  images are in the private Storage bucket `embel-inspiration`, as two WebP sizes named by
  their content hash. The app serves them at `/inspiration/uploads/<hash>.webp`; like the
  shipped images they need no sign-in.
- Every Inspiration overview carries the edits (`catalog`), read with
  `get_inspiration_catalog_edits()`. If that read fails, the gallery shows the shipped
  catalog; a hidden entry still cannot be liked, because the database refuses it.
- Uploads are limited to 500 entries and 4 MB per image (larger pictures are scaled down
  in the browser before sending).

| What | Where |
| --- | --- |
| Pages | `src/app/admin`, `src/components/admin` |
| Routes | `src/app/api/admin`, `src/app/inspiration/uploads/[file]` |
| Server | `src/server/admin` (`requireAdmin` guards every function) |
| Database | `supabase/migrations/20261130120000_admin_inspiration.sql` |
| Tests | `tests/database/admin-inspiration.test.ts`, `tests/server/admin-inspiration.test.ts`, `tests/domain/inspiration-catalog-edits.test.ts`, `tests/e2e/admin-inspiration.spec.ts` |

## Releasing

Deploy the web app first, then apply the migration, then add the admin row. Before the
migration the app behaves as before and nobody is an admin. To roll back, redeploy the
previous version; the new tables can stay (the previous app ignores them). An entry
removed in the meantime stays unlikeable until it is put back.

## Adding another admin page

Add it to `src/components/admin/admin-sections.ts`, add its route under `src/app/admin`,
and put its server functions behind `requireAdmin`. Database functions it needs check
`fluid_private.is_app_admin()` themselves and are granted to `authenticated` only.
