import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asRole, HASH, OWNER_A, OWNER_B, resetFixture, seedProject, type TestDatabase } from "./local-supabase";
import {
  inspirationBrands,
  inspirationCatalogStateSchema,
  inspirationLogoLibrary,
  inspirationOverviewSchema,
  INSPIRATION_CATALOG_VERSION,
  resolveInspirationCatalog,
  uploadedInspirationSchema,
} from "@/domain/inspiration";
import { createVisualDirectionTestDatabase, VISUAL_DATABASE_SETUP_TIMEOUT_MS } from "./visual-direction-fixture";

// OWNER_A is the admin; OWNER_B is an ordinary account with a project of its own.
let db: TestDatabase, project: string;
const brand = inspirationBrands[0]!,
  other = inspirationBrands[1]!;
const UPLOAD = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const uploaded = (id = UPLOAD) =>
  uploadedInspirationSchema.parse({
    id,
    slug: `fixture-logo-${id.slice(0, 8)}`,
    brand: "Fixture Logo",
    kind: "logo",
    description: "Fixture Logo logo",
    image: `/inspiration/uploads/${HASH}.webp`,
    width: 1200,
    height: 600,
    contentHash: HASH,
    elements: ["logo"],
    tags: [],
    availableSince: "admin.2026-11-30",
    parts: [
      {
        part: "logo",
        image: `/inspiration/uploads/${HASH}.webp`,
        thumbnail: `/inspiration/uploads/${HASH}-small.webp`,
        width: 1200,
        height: 600,
        contentHash: HASH,
        description: "Fixture Logo logo",
      },
    ],
  });
const call = <T = unknown>(owner: string | null, sql: string, values: unknown[] = []) =>
  asRole(
    db,
    owner ? "authenticated" : "anon",
    owner,
    async () => (await db.query<{ value: T }>(sql, values)).rows[0]!.value,
  );
const state = (owner = OWNER_B) =>
  call(owner, "select public.get_inspiration_catalog_edits() value").then((value) =>
    inspirationCatalogStateSchema.parse(value),
  );
const edit = (reference: string, value: unknown, owner = OWNER_A) =>
  call(owner, "select public.admin_set_inspiration_edit($1,$2) value", [reference, value]).then((result) =>
    inspirationCatalogStateSchema.parse(result),
  );
const add = (descriptor: unknown, rank: number | null = -1, owner = OWNER_A) =>
  call(owner, "select public.admin_add_inspiration_reference($1,$2) value", [descriptor, rank]).then((result) =>
    inspirationCatalogStateSchema.parse(result),
  );
const like = (reference: string, expectedRevision = 0, owner = OWNER_B, id = project, elements: string[] = []) =>
  call(owner, "select public.set_project_inspiration_reaction($1,$2,$3) value", [
    id,
    reference,
    {
      catalogVersion: INSPIRATION_CATALOG_VERSION,
      expectedProjectRevision: 1,
      expectedRevision,
      ensemble: !elements.length,
      elements,
    },
  ]);
const overview = async (owner = OWNER_B, id = project) =>
  inspirationOverviewSchema.parse({
    ...(await call<object>(owner, "select public.get_project_inspiration($1) value", [id])),
    catalog: await state(owner),
  });

beforeAll(async () => {
  db = await createVisualDirectionTestDatabase("admin inspiration");
}, VISUAL_DATABASE_SETUP_TIMEOUT_MS);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await resetFixture(db);
  // Uploaded catalog rows are immutable to every role; only the disposable fixture removes them.
  await db.exec(`begin; set local session_replication_role = replica;
    delete from fluid_private.inspiration_catalog_edits;
    delete from fluid_private.inspiration_catalog where descriptor->>'availableSince' like 'admin.%';
    commit`);
  await db.query("insert into fluid_private.app_admins(user_id) values ($1)", [OWNER_A]);
  project = (await seedProject(db, OWNER_B)).id;
});

describe("admin Inspiration database boundary", () => {
  it("names only listed accounts as admins and refuses everyone else's changes", async () => {
    expect(await call(OWNER_A, "select public.get_admin_access() value")).toBe(true);
    expect(await call(OWNER_B, "select public.get_admin_access() value")).toBe(false);
    await expect(call(null, "select public.get_admin_access() value")).rejects.toMatchObject({ code: "42501" });
    await expect(edit(brand.id, { hidden: true }, OWNER_B)).rejects.toMatchObject({ code: "42501" });
    await expect(add(uploaded(), -1, OWNER_B)).rejects.toMatchObject({ code: "42501" });
    await expect(call(null, "select public.get_inspiration_catalog_edits() value")).rejects.toMatchObject({
      code: "42501",
    });
    // The private tables and helpers are out of reach of signed-in accounts, admin or not.
    for (const sql of [
      "select count(*) value from fluid_private.app_admins",
      "select count(*) value from fluid_private.inspiration_catalog_edits",
      "select fluid_private.is_app_admin() value",
    ])
      await expect(call(OWNER_A, sql)).rejects.toMatchObject({ code: "42501" });
    expect(await state()).toEqual({ edits: [], added: [] });
    // An account that is deleted stops being an admin with it.
    const leaving = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    await db.query("insert into auth.users(id, email_confirmed_at) values ($1, clock_timestamp())", [leaving]);
    await db.query("insert into fluid_private.app_admins(user_id) values ($1)", [leaving]);
    // As the account purge does before an account is deleted: its membership and first workspace go first.
    await db.query("delete from public.workspace_members where user_id=$1", [leaving]);
    await db.query("delete from public.workspaces where created_by=$1", [leaving]);
    await db.query("delete from auth.users where id=$1", [leaving]);
    expect((await db.query("select user_id from fluid_private.app_admins")).rows).toEqual([{ user_id: OWNER_A }]);
  });

  it("removing an entry clears its likes, advances those projects and blocks new likes until it is put back", async () => {
    await like(brand.id);
    await like(other.id);
    const mine = (await seedProject(db, OWNER_A)).id;
    await like(brand.id, 0, OWNER_A, mine);
    expect((await overview()).selectionRevision).toBe(2);

    const hidden = await edit(brand.id, { hidden: true });
    expect(hidden.edits).toEqual([{ referenceId: brand.id, hidden: true, rank: null, overrides: {} }]);
    const after = await overview();
    expect(after.choices.map((choice) => choice.referenceId)).toEqual([other.id]);
    expect(after.selectionRevision).toBe(3);
    expect((await overview(OWNER_A, mine)).choices).toEqual([]);
    expect(resolveInspirationCatalog(after.catalog).shows(brand.id)).toBe(false);
    expect(resolveInspirationCatalog(after.catalog).shows(other.id)).toBe(true);

    await expect(like(brand.id)).rejects.toMatchObject({ code: "P0002" });
    // Hiding again changes nothing more.
    await edit(brand.id, { hidden: true });
    expect((await overview()).selectionRevision).toBe(3);

    expect((await edit(brand.id, { hidden: false })).edits).toEqual([]);
    await like(brand.id);
    expect((await overview()).choices.map((choice) => choice.referenceId).sort()).toEqual([brand.id, other.id].sort());
  });

  it("keeps a deleted project's frozen likes when an entry is removed", async () => {
    await like(brand.id);
    await db.exec(`begin; set local session_replication_role = replica;
      update public.projects set deleted_at=clock_timestamp(); commit`);
    await edit(brand.id, { hidden: true });
    expect((await db.query("select reference_id from public.project_inspiration_choices")).rows).toEqual([
      { reference_id: brand.id },
    ]);
  });

  it("stores text changes and positions beside the unchanged catalog row, changing only the keys sent", async () => {
    const before = (await db.query("select descriptor from fluid_private.inspiration_catalog where id=$1", [brand.id]))
      .rows;
    await edit(brand.id, { overrides: { brand: "Renamed", tags: ["one", "two"] } });
    await edit(brand.id, { rank: 12.5 });
    expect((await state()).edits).toEqual([
      { referenceId: brand.id, hidden: false, rank: 12.5, overrides: { brand: "Renamed", tags: ["one", "two"] } },
    ]);
    expect(
      (await db.query("select descriptor from fluid_private.inspiration_catalog where id=$1", [brand.id])).rows,
    ).toEqual(before);
    const catalog = resolveInspirationCatalog(await state());
    expect(catalog.find(brand.id)).toMatchObject({ brand: "Renamed", tags: ["one", "two"] });
    expect(catalog.base(brand.id)).toMatchObject({ brand: brand.brand });
    expect(catalog.brands.findIndex((item) => item.id === brand.id)).toBe(12);
    await edit(brand.id, { rank: null, overrides: {} });
    expect(await state()).toEqual({ edits: [], added: [] });

    for (const invalid of [
      { hidden: "yes" },
      { rank: "1" },
      { overrides: [] },
      { unknown: true },
      [],
      { overrides: { brand: "x".repeat(20000) } },
    ])
      await expect(edit(brand.id, invalid)).rejects.toMatchObject({ code: "22023" });
    await expect(edit(UPLOAD, { hidden: true })).rejects.toMatchObject({ code: "P0002" });
  });

  it("adds an uploaded entry as an immutable catalog row people can like", async () => {
    const descriptor = uploaded();
    const added = await add(descriptor, -3);
    expect(added).toEqual({
      edits: [{ referenceId: UPLOAD, hidden: false, rank: -3, overrides: {} }],
      added: [descriptor],
    });
    const catalog = resolveInspirationCatalog(added);
    expect(catalog.gallery.find((item) => item.id === UPLOAD)).toMatchObject({ brand: "Fixture Logo", kind: "logo" });
    // First in the logo library, after the brand boards.
    expect(catalog.gallery[catalog.brands.length]!.id).toBe(UPLOAD);
    expect(catalog.gallery).toHaveLength(inspirationBrands.length + inspirationLogoLibrary.length + 1);

    await like(UPLOAD, 0, OWNER_B, project, ["logo"]);
    expect((await overview()).choices).toEqual([
      expect.objectContaining({ referenceId: UPLOAD, ensemble: false, elements: ["logo"] }),
    ]);
    await expect(like(UPLOAD, 1, OWNER_B, project, ["colors"])).rejects.toMatchObject({ code: "22023" });
    expect(
      await call<string[]>(OWNER_B, "select public.get_inspiration_reference_ids() value").then((ids) =>
        ids.includes(UPLOAD),
      ),
    ).toBe(true);

    await expect(add(descriptor)).rejects.toMatchObject({ code: "23505" });
    await expect(db.query("delete from fluid_private.inspiration_catalog where id=$1", [UPLOAD])).rejects.toThrow();
    await expect(
      db.query("update fluid_private.inspiration_catalog set descriptor='{}'::jsonb where id=$1", [UPLOAD]),
    ).rejects.toThrow();
  });

  it("refuses descriptors that are not catalog entries", async () => {
    const good = uploaded("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    for (const invalid of [
      [],
      { ...good, id: 7 },
      { ...good, kind: "poster" },
      { ...good, elements: [] },
      { ...good, elements: ["logo", "logo"] },
      { ...good, elements: ["sound"] },
      { ...good, parts: [] },
      { ...good, parts: Array.from({ length: 6 }, () => good.parts[0]) },
    ])
      await expect(add(invalid)).rejects.toMatchObject({ code: "22023" });
    await expect(add(good, null)).rejects.toMatchObject({ code: "22023" });
    expect(await state()).toEqual({ edits: [], added: [] });
  });
});
