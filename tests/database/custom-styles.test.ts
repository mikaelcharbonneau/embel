import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { asRole, createTestDatabase, resetFixture, type TestDatabase } from "./local-supabase";

// Custom styles, part 2 (supabase/migrations/20261208150000_custom_styles.sql, docs/custom-styles.md).
// A owns workspace W, C is a member of W, B belongs to neither. PGlite only.

let db: TestDatabase;
let A: string, B: string, C: string, W: string;

async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return error as { message: string; code?: string };
  }
  throw new Error("Expected a failure");
}
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<{ r: T }>(sql, params)).rows[0]!.r;
const as = <R>(person: string, sql: string, params: unknown[] = []) =>
  asRole(db, "authenticated", person, () => one<R>(sql, params));
const server = <R>(sql: string, params: unknown[] = []) => asRole(db, "service_role", null, () => one<R>(sql, params));
const seen = (person: string, table: string) =>
  asRole(db, "authenticated", person, async () =>
    Number((await db.query<{ n: string }>(`select count(*) as n from public.${table}`)).rows[0]!.n),
  );

const create = (person: string, style = randomUUID(), workspace = W) =>
  as<{ id: string; owner_id: string; created_by: string; revision: number; status: string; name: string }>(
    person,
    "select public.create_style($1, $2) as r",
    [workspace, style],
  );
const save = (person: string, style: string, revision: number | null, changes: unknown) =>
  as<{ revision: number; removedFiles: string[] }>(person, "select public.save_style_changes($1, $2, $3) as r", [
    style,
    revision,
    JSON.stringify(changes),
  ]);
const photo = (id = "abc123") => ({
  provider: "unsplash",
  id,
  imageUrl: `https://images.unsplash.com/photo-${id}?ixid=x&w=1080`,
  thumbUrl: `https://images.unsplash.com/photo-${id}?ixid=x&w=400`,
  width: 4000,
  height: 3000,
  colour: "#c0a080",
  alt: "a cup of coffee",
  photographerName: "Jane Doe",
  photographerUrl: "https://unsplash.com/@janedoe?utm_source=embel&utm_medium=referral",
  photoUrl: `https://unsplash.com/photos/${id}?utm_source=embel&utm_medium=referral`,
  downloadLocation: `https://api.unsplash.com/photos/${id}/download?ixid=x`,
});
const addStock = (person: string, style: string, item = randomUUID(), stock: unknown = photo()) =>
  server<{ revision: number; added: boolean }>(
    "select public.add_style_stock_item($1, $2, $3, $4, 10, 20, 240, 1) as r",
    [person, style, item, JSON.stringify(stock)],
  );
const addFile = (person: string, style: string, item = randomUUID(), origin = "upload") =>
  server<{ revision: number; added: boolean }>(
    "select public.add_style_file_item($1, $2, $3, $4, 'mood.png', 800, 600, 0, 0, 200, 2) as r",
    [person, style, item, origin],
  );

beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
afterAll(async () => db?.close());
beforeEach(async () => {
  await resetFixture(db);
  await db.exec("truncate public.styles cascade");
  [A, B, C] = [randomUUID(), randomUUID(), randomUUID()];
  await db.query(
    "insert into auth.users(id, email, email_confirmed_at) values ($1, 'ada@example.test', now()), ($2, 'bo@example.test', now()), ($3, 'cy@example.test', now())",
    [A, B, C],
  );
  W = randomUUID();
  await db.query("insert into public.workspaces(id, name, created_by) values ($1, 'Studio', $2)", [W, A]);
  await db.query(
    "insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'member')",
    [W, A, C],
  );
});

describe("custom styles", () => {
  it("starts a draft once per id, for members only, and records who started it", async () => {
    const id = randomUUID();
    const style = await create(C, id);
    expect(style).toMatchObject({
      id,
      owner_id: W,
      created_by: C,
      revision: 1,
      status: "draft",
      name: "Untitled style",
    });
    // A retry returns the same style instead of a second one.
    expect(await create(C, id)).toMatchObject({ id, revision: 1 });
    expect(Number((await db.query<{ n: string }>("select count(*) as n from public.styles")).rows[0]!.n)).toBe(1);
    // An outsider is refused as for a workspace that does not exist, and cannot take over the id.
    expect((await failure(() => create(B, randomUUID()))).message).toBe("not_found");
    expect((await failure(() => create(B, id, B))).message).toBe("not_found");
  });

  it("shows a workspace's styles and boards to its members and to nobody else, and refuses direct writes", async () => {
    const style = (await create(A)).id;
    await addStock(A, style);
    expect([await seen(A, "styles"), await seen(C, "styles"), await seen(B, "styles")]).toEqual([1, 1, 0]);
    expect([
      await seen(A, "style_board_items"),
      await seen(C, "style_board_items"),
      await seen(B, "style_board_items"),
    ]).toEqual([1, 1, 0]);
    for (const sql of [
      "update public.styles set name = 'x'",
      "delete from public.styles",
      `insert into public.styles(id, owner_id) values ('${randomUUID()}', '${W}')`,
      "update public.style_board_items set note = 'x'",
    ])
      expect((await failure(() => asRole(db, "authenticated", A, () => db.query(sql)))).code).toBe("42501");
    // The server's functions are not the person's.
    expect(
      (
        await failure(() =>
          as(A, "select public.add_style_stock_item($1,$2,$3,$4,0,0,100,0) as r", [
            A,
            style,
            randomUUID(),
            JSON.stringify(photo()),
          ]),
        )
      ).code,
    ).toBe("42501");
  });

  it("saves style fields, moves and notes in one change, refusing a save from an older copy", async () => {
    const style = (await create(A)).id;
    const item = randomUUID();
    expect(await addStock(A, style, item)).toEqual({ revision: 2, added: true });
    const rule = {
      id: randomUUID(),
      heading: "colour",
      level: "must",
      text: "Warm sand and terracotta",
      inferred: false,
    };
    const saved = await save(C, style, 2, {
      style: {
        name: "Desert Modern",
        description: "Sun-bleached minimalism",
        palette: [{ hex: "#C0A080", name: "Sand" }],
        rules: [rule],
        stylePrompt: "Warm, quiet, sunlit.",
        boardNote: "Calm, not cold",
        coverItemId: item,
        status: "saved",
      },
      items: [{ id: item, x: -40, y: 5, w: 300, z: 7, note: "  The light  " }],
    });
    expect(saved).toEqual({ revision: 3, removedFiles: [] });
    expect(
      (
        await db.query(
          "select name, status, palette, rules, style_prompt, board_note, cover_item_id from public.styles",
        )
      ).rows[0],
    ).toEqual({
      name: "Desert Modern",
      status: "saved",
      palette: [{ hex: "#C0A080", name: "Sand" }],
      rules: [rule],
      style_prompt: "Warm, quiet, sunlit.",
      board_note: "Calm, not cold",
      cover_item_id: item,
    });
    expect((await db.query("select x, y, w, z, note from public.style_board_items")).rows[0]).toEqual({
      x: -40,
      y: 5,
      w: 300,
      z: 7,
      note: "The light",
    });
    // Another tab still on revision 2 is refused; nothing changes.
    expect((await failure(() => save(A, style, 2, { style: { name: "Old" } }))).message).toBe("style_changed");
    // Without an expected revision the save goes through; null clears a field.
    expect(await save(A, style, null, { style: { description: null, boardNote: "" } })).toMatchObject({ revision: 4 });
    expect((await db.query("select description, board_note from public.styles")).rows[0]).toEqual({
      description: null,
      board_note: null,
    });
  });

  it("refuses malformed changes and outsiders, changing nothing", async () => {
    const style = (await create(A)).id;
    const item = randomUUID();
    await addStock(A, style, item);
    for (const changes of [
      { style: { name: "" } },
      { style: { name: "x".repeat(61) } },
      { style: { status: "published" } },
      { style: { palette: [{ hex: "red", name: null }] } },
      { style: { palette: [{ hex: "#ffffff" }] } },
      { style: { palette: Array.from({ length: 9 }, () => ({ hex: "#ffffff", name: null })) } },
      { style: { rules: [{ id: randomUUID(), heading: "sound", level: "must", text: "x", inferred: false }] } },
      { style: { rules: [{ id: "nope", heading: "logo", level: "must", text: "x", inferred: false }] } },
      { style: { rules: [{ id: randomUUID(), heading: "logo", level: "always", text: "x", inferred: false }] } },
      { style: { rules: [{ id: randomUUID(), heading: "logo", level: "must", text: " ", inferred: false }] } },
      { style: { rules: [{ id: randomUUID(), heading: "logo", level: "must", text: "x", inferred: "no" }] } },
      {
        style: {
          rules: Array.from({ length: 9 }, () => ({
            id: randomUUID(),
            heading: "logo",
            level: "must",
            text: "x",
            inferred: false,
          })),
        },
      },
      { style: { coverItemId: randomUUID() } },
      { style: { revision: 9 } },
      { items: [{ id: item, x: 1.5 }] },
      { items: [{ id: item, w: 10 }] },
      { items: [{ id: item, x: 20_000 }] },
      { items: [{ id: item, note: "x".repeat(501) }] },
      { items: [{ id: item, storage_path: "elsewhere" }] },
      { other: true },
    ])
      expect({ changes, message: (await failure(() => save(A, style, null, changes))).message }).toEqual({
        changes,
        message: "invalid_input",
      });
    expect((await db.query<{ revision: number }>("select revision from public.styles")).rows[0]!.revision).toBe(2);
    expect((await failure(() => save(B, style, null, { style: { name: "Mine" } }))).message).toBe("not_found");
    expect((await failure(() => save(B, randomUUID(), null, {}))).message).toBe("not_found");
    expect((await failure(() => as(B, "select public.delete_style($1) as r", [style]))).message).toBe("not_found");
  });

  it("adds Unsplash photos only with Unsplash's own addresses, once per id, up to 30 images", async () => {
    const style = (await create(A)).id;
    const item = randomUUID();
    expect(await addStock(C, style, item)).toEqual({ revision: 2, added: true });
    expect(await addStock(C, style, item)).toEqual({ revision: 2, added: false });
    expect((await failure(() => addStock(C, style, item, photo("other")))).message).toBe("not_found");
    for (const bad of [
      { ...photo(), imageUrl: "https://evil.example/photo.jpg" },
      { ...photo(), photographerUrl: "javascript:alert(1)" },
      { ...photo(), downloadLocation: "https://api.unsplash.com/photos/other/download" },
      { ...photo(), provider: "pexels" },
      { ...photo(), extra: 1 },
      Object.fromEntries(Object.entries(photo()).filter(([key]) => key !== "alt")),
    ])
      expect((await failure(() => addStock(A, style, randomUUID(), bad))).message).toBe("invalid_input");
    expect((await failure(() => addStock(B, style))).message).toBe("not_found");
    for (let index = 1; index < 30; index++) await addFile(A, style);
    expect((await failure(() => addStock(A, style))).message).toBe("style_full");
    expect((await failure(() => addFile(A, style))).message).toBe("style_full");
  });

  it("stores files only at the style's own path and returns them when removed or deleted", async () => {
    const style = (await create(A)).id;
    const [first, second] = [randomUUID(), randomUUID()];
    await addFile(C, style, first, "library");
    await addFile(C, style, second);
    expect((await failure(() => addFile(C, style, randomUUID(), "unsplash"))).message).toBe("invalid_input");
    expect(
      (
        await db.query<{ storage_path: string }>("select storage_path from public.style_board_items order by z, id")
      ).rows.map((row) => row.storage_path),
    ).toEqual(expect.arrayContaining([`${W}/styles/${style}/${first}.webp`, `${W}/styles/${style}/${second}.webp`]));
    await save(A, style, null, { style: { coverItemId: first } });
    const removed = await save(A, style, null, { removeItemIds: [first] });
    expect(removed.removedFiles).toEqual([`${W}/styles/${style}/${first}.webp`]);
    // The cover goes with its item; the remaining image becomes the cover.
    expect((await db.query("select cover_item_id from public.styles")).rows[0]).toEqual({ cover_item_id: second });
    expect(await as(C, "select public.delete_style($1) as r", [style])).toEqual({
      removedFiles: [`${W}/styles/${style}/${second}.webp`],
    });
    expect(await seen(A, "styles")).toBe(0);
  });

  it("duplicates a style with its board as a draft, idempotently, listing the files to copy", async () => {
    const style = (await create(A)).id;
    const [file, stock] = [randomUUID(), randomUUID()];
    await addFile(A, style, file);
    await addStock(A, style, stock);
    await save(A, style, null, {
      style: { name: "Desert Modern", status: "saved", coverItemId: file },
      items: [{ id: file, note: "Grain" }],
    });
    const copyId = randomUUID();
    const result = await server<{ styleId: string; files: { from: string; to: string }[] }>(
      "select public.duplicate_style($1, $2, $3) as r",
      [C, style, copyId],
    );
    expect(result.styleId).toBe(copyId);
    expect(result.files).toHaveLength(1);
    expect(result.files[0]!.from).toBe(`${W}/styles/${style}/${file}.webp`);
    expect(result.files[0]!.to).toMatch(new RegExp(`^${W}/styles/${copyId}/[0-9a-f-]{36}\\.webp$`));
    const copy = (
      await db.query<{ name: string; status: string; created_by: string; cover_item_id: string }>(
        "select name, status, created_by, cover_item_id from public.styles where id = $1",
        [copyId],
      )
    ).rows[0]!;
    expect(copy).toMatchObject({ name: "Desert Modern copy", status: "draft", created_by: C });
    const items = (
      await db.query<{ id: string; note: string | null; origin: string }>(
        "select id, note, origin from public.style_board_items where style_id = $1 order by origin",
        [copyId],
      )
    ).rows;
    expect(items.map((item) => item.origin)).toEqual(["unsplash", "upload"]);
    expect(items.find((item) => item.origin === "upload")).toMatchObject({ note: "Grain", id: copy.cover_item_id });
    // A retry returns the same copy and files.
    expect(await server("select public.duplicate_style($1, $2, $3) as r", [C, style, copyId])).toEqual(result);
    expect(
      (await failure(() => server("select public.duplicate_style($1, $2, $3) as r", [B, style, randomUUID()]))).message,
    ).toBe("not_found");
  });

  it("sorts JSON keys in byte order whatever the database's collation", async () => {
    // Production sorts text with en_US.UTF-8, where "photographerName" comes before "photoUrl"; PGlite sorts
    // in C order, so the shape checks must name the C collation themselves (20261208160000_style_photo_key_order.sql).
    for (const fn of ["style_palette_valid(jsonb)", "style_rules_valid(jsonb)", "style_stock_photo_valid(jsonb)"]) {
      const definition = (
        await db.query<{ d: string }>(`select pg_get_functiondef('fluid_private.${fn}'::regprocedure) as d`)
      ).rows[0]!.d;
      expect(definition, fn).toContain('order by k collate "C"');
      expect(definition, fn).not.toMatch(/order by k\)/);
    }
  });

  it("goes with its workspace, keeps the style when its author's account is deleted, and lists stray files", async () => {
    const style = (await create(C)).id;
    const kept = randomUUID();
    await addFile(A, style, kept);
    // As the account purge does: the person's own first workspace goes, then the account.
    await db.query("delete from public.workspace_members where user_id = $1", [C]);
    await db.query("delete from public.workspaces where created_by = $1", [C]);
    await db.query("delete from auth.users where id = $1", [C]);
    expect((await db.query("select created_by from public.styles")).rows[0]).toEqual({ created_by: null });

    await db.query(
      "insert into storage.objects(bucket_id, name, owner_id, created_at) values ('fluid-assets', $1, $3, now() - interval '2 days'), ('fluid-assets', $2, $3, now() - interval '2 days')",
      [`${W}/styles/${style}/${kept}.webp`, `${W}/styles/${style}/${randomUUID()}.webp`, A],
    );
    const stray = await asRole(db, "service_role", null, async () =>
      (await db.query<{ name: string }>("select public.orphaned_storage_objects() as name")).rows.map(
        (row) => row.name,
      ),
    );
    expect(stray.filter((name) => name.includes("/styles/"))).toEqual([expect.not.stringContaining(kept)]);

    await db.query("delete from public.workspaces where id = $1", [W]);
    expect(
      Number((await db.query<{ n: string }>("select count(*) as n from public.style_board_items")).rows[0]!.n),
    ).toBe(0);
  });
});
