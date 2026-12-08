-- Custom styles, part 2: saving (docs/custom-styles.md).
--
-- A custom style is a moodboard (up to 30 images) that Embel reads into a rule sheet, a palette
-- and a style prompt. Styles belong to a workspace, like brands: every member sees and edits them.
-- Nothing here runs AI; Build style and Preview samples come in part 3.
--
--   1. public.styles: one row per style. owner_id is the workspace (the convention of every
--      workspace table), created_by the person who started it (cleared when their account is
--      deleted). revision counts every saved change, so a save made from an older copy of the
--      screen is refused instead of silently overwriting a newer one.
--   2. public.style_board_items: the images on a style's board. An Unsplash photo is stored as
--      the photo's own addresses and credit (never copied: Unsplash requires hotlinking). A
--      Library picture or an upload is a copy in the private fluid-assets bucket at
--      <workspace>/styles/<style>/<item>.webp, written by the server.
--   3. Row-level security: members of the workspace read both tables; nobody writes them
--      directly. Every write goes through the functions below, private by default with explicit
--      grants:
--        authenticated (the person's own login): create a draft, save changes (style fields,
--        moves and notes, removals), delete.
--        service_role (the web server, after verifying the person's session and doing the part
--        only it can do): add an Unsplash photo (only with a search result the server signed,
--        and the server reports the use to Unsplash), add a stored file (the server wrote the
--        file), duplicate a style (the server copies the files).
--   4. The daily clean-up also removes style files whose style or board item is gone.
--
-- Workspace deletion and account deletion need no change: the rows go with the workspace
-- (on delete cascade) and the files with its <workspace>/ prefix. The account export includes
-- both tables (they have owner_id and are readable) and the files.
--
-- Rollback: drop the functions below, public.style_board_items and public.styles, and restore
-- public.orphaned_storage_objects from 20261201200000_workspaces_foundation.sql. Style files
-- left in Storage are then removed by nothing; list and delete <workspace>/styles/ by hand.

begin;

-- 0. Shape checks for the JSON columns ------------------------------------------------------
-- The browser can call the authenticated functions directly with the publishable key, so the
-- database keeps the shapes the app reads (src/domain/custom-styles.ts) by itself.

create function fluid_private.style_palette_valid(p_palette jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_typeof(p_palette) = 'array'
     and pg_catalog.jsonb_array_length(p_palette) <= 8
     and not exists (
       select 1 from pg_catalog.jsonb_array_elements(p_palette) c
        where pg_catalog.jsonb_typeof(c) <> 'object'
           or coalesce((
                (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(c) k) <> array['hex', 'name']
                or coalesce(c ->> 'hex', '') !~ '^#[0-9A-Fa-f]{6}$'
                or pg_catalog.jsonb_typeof(c -> 'name') not in ('string', 'null')
                or (pg_catalog.jsonb_typeof(c -> 'name') = 'string'
                    and pg_catalog.char_length(pg_catalog.btrim(c ->> 'name')) not between 1 and 40)), true)), false)
$$;
revoke all on function fluid_private.style_palette_valid(jsonb) from public, anon, authenticated, service_role;

create function fluid_private.style_rules_valid(p_rules jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_typeof(p_rules) = 'array'
     and pg_catalog.jsonb_array_length(p_rules) <= 40
     and not exists (
       select 1 from pg_catalog.jsonb_array_elements(p_rules) r
        where pg_catalog.jsonb_typeof(r) <> 'object'
           or coalesce((
                (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(r) k)
                  <> array['heading', 'id', 'inferred', 'level', 'text']
                or coalesce(r ->> 'id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                or coalesce(r ->> 'heading', '') not in ('logo', 'type', 'colour', 'layout', 'imagery')
                or coalesce(r ->> 'level', '') not in ('must', 'should', 'never')
                or pg_catalog.jsonb_typeof(r -> 'text') <> 'string'
                or pg_catalog.char_length(pg_catalog.btrim(r ->> 'text')) not between 1 and 200
                or pg_catalog.char_length(r ->> 'text') <> pg_catalog.char_length(pg_catalog.btrim(r ->> 'text'))
                or pg_catalog.jsonb_typeof(r -> 'inferred') <> 'boolean'), true))
     -- At most 8 rules under one heading.
     and not exists (
       select 1 from pg_catalog.jsonb_array_elements(p_rules) r
        group by r ->> 'heading' having pg_catalog.count(*) > 8), false)
$$;
revoke all on function fluid_private.style_rules_valid(jsonb) from public, anon, authenticated, service_role;

-- A stock photo as the app stores it (StockPhoto): Unsplash's own https addresses only.
create function fluid_private.style_stock_photo_valid(p_photo jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select p_photo is null or coalesce((pg_catalog.jsonb_typeof(p_photo) = 'object'
     and (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(p_photo) k)
         = array['alt', 'colour', 'downloadLocation', 'height', 'id', 'imageUrl', 'photoUrl', 'photographerName',
                 'photographerUrl', 'provider', 'thumbUrl', 'width']
     and p_photo ->> 'provider' = 'unsplash'
     and coalesce(p_photo ->> 'id', '') ~ '^[A-Za-z0-9_-]{1,64}$'
     and coalesce(p_photo ->> 'imageUrl', '') ~ '^https://images\.unsplash\.com/[^[:space:]]+$'
     and coalesce(p_photo ->> 'thumbUrl', '') ~ '^https://images\.unsplash\.com/[^[:space:]]+$'
     and coalesce(p_photo ->> 'photoUrl', '') ~ '^https://unsplash\.com/[^[:space:]]+$'
     and coalesce(p_photo ->> 'photographerUrl', '') ~ '^https://unsplash\.com/[^[:space:]]+$'
     and coalesce(p_photo ->> 'downloadLocation', '')
         ~ ('^https://api\.unsplash\.com/photos/' || coalesce(p_photo ->> 'id', '-') || '/download([?][^[:space:]]*)?$')
     and pg_catalog.length(p_photo::text) <= 6000
     and pg_catalog.jsonb_typeof(p_photo -> 'width') = 'number' and (p_photo ->> 'width') ~ '^[1-9][0-9]{0,5}$'
     and pg_catalog.jsonb_typeof(p_photo -> 'height') = 'number' and (p_photo ->> 'height') ~ '^[1-9][0-9]{0,5}$'
     and (p_photo -> 'colour' = 'null'::jsonb or coalesce(p_photo ->> 'colour', '') ~ '^#[0-9A-Fa-f]{6}$')
     and (p_photo -> 'alt' = 'null'::jsonb
          or (pg_catalog.jsonb_typeof(p_photo -> 'alt') = 'string' and pg_catalog.char_length(p_photo ->> 'alt') <= 500))
     and pg_catalog.jsonb_typeof(p_photo -> 'photographerName') = 'string'
     and pg_catalog.char_length(p_photo ->> 'photographerName') between 1 and 200), false)
$$;
revoke all on function fluid_private.style_stock_photo_valid(jsonb) from public, anon, authenticated, service_role;

-- 1. Styles ---------------------------------------------------------------------------------

create table public.styles (
  id uuid primary key,
  owner_id uuid not null references public.workspaces (id) on delete cascade,
  -- The person who started the style; cleared when their account is deleted.
  created_by uuid references auth.users (id) on delete set null,
  name text not null default 'Untitled style'
    constraint styles_name_check check (pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 60 and name = pg_catalog.btrim(name)),
  description text
    constraint styles_description_check check (pg_catalog.char_length(description) <= 200 and description = pg_catalog.btrim(description)),
  status text not null default 'draft' constraint styles_status_check check (status in ('draft', 'saved')),
  palette jsonb not null default '[]'::jsonb constraint styles_palette_check check (fluid_private.style_palette_valid(palette)),
  rules jsonb not null default '[]'::jsonb constraint styles_rules_check check (fluid_private.style_rules_valid(rules)),
  style_prompt text
    constraint styles_style_prompt_check check (pg_catalog.char_length(pg_catalog.btrim(style_prompt)) between 1 and 1500 and style_prompt = pg_catalog.btrim(style_prompt)),
  -- A note about the whole board, from the composer with no image selected.
  board_note text
    constraint styles_board_note_check check (pg_catalog.char_length(pg_catalog.btrim(board_note)) between 1 and 500 and board_note = pg_catalog.btrim(board_note)),
  -- The board image shown on the Styles page card: one of this style's items, chosen or else the
  -- first added (kept by the functions; another is picked when it is removed).
  cover_item_id uuid,
  revision bigint not null default 1 constraint styles_revision_check check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index styles_owner_updated on public.styles (owner_id, updated_at desc);
create index styles_created_by on public.styles (created_by) where created_by is not null;
alter table public.styles enable row level security;
alter table public.styles force row level security;
revoke all on table public.styles from public, anon, authenticated, service_role;
grant select on table public.styles to authenticated;
create policy styles_member_read on public.styles for select to authenticated
  using (owner_id = any ((select fluid_private.member_workspace_ids())::uuid[]));

-- 2. Board items ----------------------------------------------------------------------------

create table public.style_board_items (
  id uuid primary key,
  style_id uuid not null references public.styles (id) on delete cascade,
  -- The style's workspace, repeated for row-level security, the export and storage paths.
  owner_id uuid not null references public.workspaces (id) on delete cascade,
  origin text not null constraint style_board_items_origin_check check (origin in ('unsplash', 'library', 'upload')),
  -- Unsplash photos only: the photo's addresses and credit (StockPhoto).
  stock_photo jsonb constraint style_board_items_stock_photo_check check (fluid_private.style_stock_photo_valid(stock_photo)),
  -- Library pictures and uploads only: the stored dup.
  storage_path text,
  file_name text constraint style_board_items_file_name_check check (pg_catalog.char_length(file_name) between 1 and 200),
  mime_type text constraint style_board_items_mime_type_check check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  width integer not null constraint style_board_items_width_check check (width between 1 and 100000),
  height integer not null constraint style_board_items_height_check check (height between 1 and 100000),
  -- Place on the board, in board pixels: top-left corner, width (the height follows the image),
  -- stacking order (higher is in front).
  x integer not null constraint style_board_items_x_check check (x between -10000 and 10000),
  y integer not null constraint style_board_items_y_check check (y between -10000 and 10000),
  w integer not null constraint style_board_items_w_check check (w between 48 and 2000),
  z integer not null constraint style_board_items_z_check check (z between 0 and 1000000),
  -- What the person likes about this image.
  note text
    constraint style_board_items_note_check check (pg_catalog.char_length(pg_catalog.btrim(note)) between 1 and 500 and note = pg_catalog.btrim(note)),
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint style_board_items_kind check (
    case when origin = 'unsplash'
         then stock_photo is not null and storage_path is null and file_name is null and mime_type is null
         else stock_photo is null and file_name is not null and mime_type = 'image/webp'
              -- Always the server's own path for this item, so no item can point at another file.
              and storage_path = owner_id::text || '/styles/' || style_id::text || '/' || id::text || '.webp'
    end)
);
create index style_board_items_style on public.style_board_items (style_id, z);
create index style_board_items_owner on public.style_board_items (owner_id);
alter table public.style_board_items enable row level security;
alter table public.style_board_items force row level security;
revoke all on table public.style_board_items from public, anon, authenticated, service_role;
grant select on table public.style_board_items to authenticated;
create policy style_board_items_member_read on public.style_board_items for select to authenticated
  using (owner_id = any ((select fluid_private.member_workspace_ids())::uuid[]));

alter table public.styles add constraint styles_cover_item_fkey
  foreign key (cover_item_id) references public.style_board_items (id) on delete set null;
create index styles_cover_item on public.styles (cover_item_id) where cover_item_id is not null;

-- 3. Helpers ----------------------------------------------------------------------------------

-- The style, locked for this transaction, when the person belongs to its workspace and the
-- workspace is not being deleted. Otherwise the error every function raises for a row that is
-- not yours, so a style of another workspace and a missing one answer alike.
create function fluid_private.style_for_write(p_person uuid, p_style uuid) returns public.styles
language plpgsql security definer set search_path = '' as $$
declare
  s public.styles;
begin
  if p_person is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into s from public.styles where id = p_style for update;
  if not found
     or not fluid_private.person_is_member(p_person, s.owner_id)
     or exists (select 1 from public.workspaces w where w.id = s.owner_id and w.deletion_requested_at is not null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return s;
end $$;
revoke all on function fluid_private.style_for_write(uuid, uuid) from public, anon, authenticated, service_role;

-- Refuses a save made from an older copy of the style.
create function fluid_private.style_expect_revision(p_style public.styles, p_expected bigint) returns void
language plpgsql set search_path = '' as $$
begin
  if p_expected is not null and p_expected <> p_style.revision then
    raise exception 'style_changed' using errcode = 'PT409';
  end if;
end $$;
revoke all on function fluid_private.style_expect_revision(public.styles, bigint) from public, anon, authenticated, service_role;

-- Marks the style changed and returns its new revision. A style with images always has a cover:
-- the one chosen, else the first image added.
create function fluid_private.style_touch(p_style uuid) returns bigint
language sql security definer set search_path = '' as $$
  update public.styles t
     set revision = t.revision + 1, updated_at = now(),
         cover_item_id = coalesce(t.cover_item_id,
           (select i.id from public.style_board_items i where i.style_id = t.id order by i.added_at, i.id limit 1))
   where t.id = p_style
  returning t.revision
$$;
revoke all on function fluid_private.style_touch(uuid) from public, anon, authenticated, service_role;

create function fluid_private.style_board_room(p_style uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select pg_catalog.count(*) from public.style_board_items where style_id = p_style) >= 30 then
    raise exception 'style_full' using errcode = 'PT409';
  end if;
end $$;
revoke all on function fluid_private.style_board_room(uuid) from public, anon, authenticated, service_role;

-- 4. The person's own functions (authenticated) -------------------------------------------------

-- Starts a draft in a workspace the person belongs to. The id is made by the browser, so a
-- retried request returns the same style instead of a second one. At most 500 styles a
-- workspace.
create function public.create_style(p_workspace_id uuid, p_style_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.styles;
begin
  perform fluid_private.require_member(p_workspace_id);
  if p_style_id is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  if exists (select 1 from public.workspaces w where w.id = p_workspace_id and w.deletion_requested_at is not null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  -- One creation at a time per workspace, so the limit holds.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_styles:' || p_workspace_id::text, 0));
  select * into s from public.styles where id = p_style_id;
  if found then
    if s.owner_id <> p_workspace_id then raise exception 'not_found' using errcode = 'P0002'; end if;
    return pg_catalog.to_jsonb(s);
  end if;
  if (select pg_catalog.count(*) from public.styles where owner_id = p_workspace_id) >= 500 then
    raise exception 'style_limit' using errcode = 'PT409';
  end if;
  insert into public.styles (id, owner_id, created_by) values (p_style_id, p_workspace_id, auth.uid()) returning * into s;
  return pg_catalog.to_jsonb(s);
end $$;
revoke all on function public.create_style(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_style(uuid, uuid) to authenticated;

-- Saves a batch of changes made on the screen, all or nothing:
--   {"style": {"name", "description", "status", "palette", "rules", "stylePrompt", "boardNote",
--              "coverItemId"}  (any subset; null clears where the field allows it),
--    "items": [{"id", "x", "y", "w", "z", "note"}]  (moves and notes of items on the board),
--    "removeItemIds": [uuid]}
-- p_expected_revision is the revision the screen last saw (null: save regardless). Returns the
-- style's new revision and the stored files of removed items, which the server then deletes.
create function public.save_style_changes(p_style_id uuid, p_expected_revision bigint, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.styles;
  f jsonb := coalesce(p_changes -> 'style', '{}'::jsonb);
  item jsonb;
  removed text[] := '{}';
begin
  s := fluid_private.style_for_write(auth.uid(), p_style_id);
  perform fluid_private.style_expect_revision(s, p_expected_revision);
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'object'
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_changes) k where k not in ('style', 'items', 'removeItemIds'))
     or pg_catalog.jsonb_typeof(f) <> 'object'
     or exists (select 1 from pg_catalog.jsonb_object_keys(f) k
                 where k not in ('name', 'description', 'status', 'palette', 'rules', 'stylePrompt', 'boardNote', 'coverItemId'))
     or pg_catalog.jsonb_typeof(coalesce(p_changes -> 'items', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_array_length(coalesce(p_changes -> 'items', '[]'::jsonb)) > 30
     or pg_catalog.jsonb_typeof(coalesce(p_changes -> 'removeItemIds', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_array_length(coalesce(p_changes -> 'removeItemIds', '[]'::jsonb)) > 30 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- Removals first, so a cover that is removed is cleared below.
  with gone as (
    delete from public.style_board_items i
     where i.style_id = s.id
       and i.id::text in (select pg_catalog.jsonb_array_elements_text(coalesce(p_changes -> 'removeItemIds', '[]'::jsonb)))
    returning i.storage_path)
  select coalesce(pg_catalog.array_agg(storage_path) filter (where storage_path is not null), '{}') into removed from gone;

  for item in select * from pg_catalog.jsonb_array_elements(coalesce(p_changes -> 'items', '[]'::jsonb)) loop
    if pg_catalog.jsonb_typeof(item) <> 'object'
       or exists (select 1 from pg_catalog.jsonb_object_keys(item) k where k not in ('id', 'x', 'y', 'w', 'z', 'note'))
       or pg_catalog.jsonb_typeof(item -> 'id') <> 'string' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    update public.style_board_items i set
      x = case when item ? 'x' then (item ->> 'x')::integer else i.x end,
      y = case when item ? 'y' then (item ->> 'y')::integer else i.y end,
      w = case when item ? 'w' then (item ->> 'w')::integer else i.w end,
      z = case when item ? 'z' then (item ->> 'z')::integer else i.z end,
      note = case when item ? 'note' then nullif(pg_catalog.btrim(item ->> 'note'), '') else i.note end,
      updated_at = now()
     where i.style_id = s.id and i.id = (item ->> 'id')::uuid;
    -- An item removed meanwhile (by another member) is not an error: the move is simply moot.
  end loop;

  if f ? 'coverItemId' and f -> 'coverItemId' <> 'null'::jsonb
     and not exists (select 1 from public.style_board_items i where i.style_id = s.id and i.id = (f ->> 'coverItemId')::uuid) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.styles t set
    name = case when f ? 'name' then pg_catalog.btrim(f ->> 'name') else t.name end,
    description = case when f ? 'description' then nullif(pg_catalog.btrim(f ->> 'description'), '') else t.description end,
    status = case when f ? 'status' then f ->> 'status' else t.status end,
    palette = case when f ? 'palette' then f -> 'palette' else t.palette end,
    rules = case when f ? 'rules' then f -> 'rules' else t.rules end,
    style_prompt = case when f ? 'stylePrompt' then nullif(pg_catalog.btrim(f ->> 'stylePrompt'), '') else t.style_prompt end,
    board_note = case when f ? 'boardNote' then nullif(pg_catalog.btrim(f ->> 'boardNote'), '') else t.board_note end,
    cover_item_id = case when f ? 'coverItemId' then (f ->> 'coverItemId')::uuid else t.cover_item_id end
   where t.id = s.id;
  return pg_catalog.jsonb_build_object('revision', fluid_private.style_touch(s.id), 'removedFiles', pg_catalog.to_jsonb(removed));
exception
  when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
    raise exception 'invalid_input' using errcode = '22023';
end $$;
revoke all on function public.save_style_changes(uuid, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_style_changes(uuid, bigint, jsonb) to authenticated;

-- Deletes a style and its board. Returns the stored files, which the server then deletes.
create function public.delete_style(p_style_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.styles;
  files text[];
begin
  s := fluid_private.style_for_write(auth.uid(), p_style_id);
  select coalesce(pg_catalog.array_agg(storage_path) filter (where storage_path is not null), '{}') into files
    from public.style_board_items where style_id = s.id;
  delete from public.styles where id = s.id;
  return pg_catalog.jsonb_build_object('removedFiles', pg_catalog.to_jsonb(files));
end $$;
revoke all on function public.delete_style(uuid) from public, anon, authenticated, service_role;
grant execute on function public.delete_style(uuid) to authenticated;

-- 5. The server's functions (service_role) ------------------------------------------------------
-- The server calls these only for the person whose session it has just verified (p_person).
-- Membership is checked here again, as for the person's own functions.

-- Adds an Unsplash photo (a StockPhoto the server signed in its search results). The id is made
-- by the browser: a retried request with the same photo changes nothing ("added": false), so the
-- server reports the use to Unsplash once.
create function public.add_style_stock_item(
  p_person uuid, p_style_id uuid, p_item_id uuid, p_photo jsonb,
  p_x integer, p_y integer, p_w integer, p_z integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.styles;
  existing public.style_board_items;
begin
  s := fluid_private.style_for_write(p_person, p_style_id);
  select * into existing from public.style_board_items where id = p_item_id;
  if found then
    if existing.style_id <> s.id or existing.stock_photo is distinct from p_photo then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    return pg_catalog.jsonb_build_object('revision', s.revision, 'added', false);
  end if;
  perform fluid_private.style_board_room(s.id);
  insert into public.style_board_items (id, style_id, owner_id, origin, stock_photo, width, height, x, y, w, z)
  values (p_item_id, s.id, s.owner_id, 'unsplash', p_photo, (p_photo ->> 'width')::integer, (p_photo ->> 'height')::integer,
          p_x, p_y, p_w, p_z);
  return pg_catalog.jsonb_build_object('revision', fluid_private.style_touch(s.id), 'added', true);
exception
  when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
    raise exception 'invalid_input' using errcode = '22023';
end $$;
revoke all on function public.add_style_stock_item(uuid, uuid, uuid, jsonb, integer, integer, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.add_style_stock_item(uuid, uuid, uuid, jsonb, integer, integer, integer, integer) to service_role;

-- Adds a stored picture (a Library copy or an upload) after the server wrote it to
-- <workspace>/styles/<style>/<item>.webp. Returns the new revision; a retry of the same item changes nothing.
create function public.add_style_file_item(
  p_person uuid, p_style_id uuid, p_item_id uuid, p_origin text, p_file_name text,
  p_width integer, p_height integer, p_x integer, p_y integer, p_w integer, p_z integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.styles;
  existing public.style_board_items;
begin
  s := fluid_private.style_for_write(p_person, p_style_id);
  if p_origin not in ('library', 'upload') then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into existing from public.style_board_items where id = p_item_id;
  if found then
    if existing.style_id <> s.id or existing.origin <> p_origin then raise exception 'not_found' using errcode = 'P0002'; end if;
    return pg_catalog.jsonb_build_object('revision', s.revision, 'added', false);
  end if;
  perform fluid_private.style_board_room(s.id);
  insert into public.style_board_items (id, style_id, owner_id, origin, storage_path, file_name, mime_type, width, height, x, y, w, z)
  values (p_item_id, s.id, s.owner_id, p_origin, s.owner_id::text || '/styles/' || s.id::text || '/' || p_item_id::text || '.webp',
          pg_catalog.btrim(p_file_name), 'image/webp', p_width, p_height, p_x, p_y, p_w, p_z);
  return pg_catalog.jsonb_build_object('revision', fluid_private.style_touch(s.id), 'added', true);
exception
  when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
    raise exception 'invalid_input' using errcode = '22023';
end $$;
revoke all on function public.add_style_file_item(uuid, uuid, uuid, text, text, integer, integer, integer, integer, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.add_style_file_item(uuid, uuid, uuid, text, text, integer, integer, integer, integer, integer, integer)
  to service_role;

-- Copies a style and its board under a new id (made by the browser) in the same workspace, as a
-- draft named "<name> copy". Board items get new ids. Returns the files the server must copy
-- ([{"from", "to"}]); a retry with the same new id returns the same copy and files. When copying
-- the files fails, the server deletes the dup.
create function public.duplicate_style(p_person uuid, p_style_id uuid, p_new_style_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.styles;
  dup public.styles;
  files jsonb;
begin
  s := fluid_private.style_for_write(p_person, p_style_id);
  if p_new_style_id is null or p_new_style_id = s.id then raise exception 'invalid_input' using errcode = '22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_styles:' || s.owner_id::text, 0));
  select * into dup from public.styles where id = p_new_style_id;
  if not found then
    if (select pg_catalog.count(*) from public.styles where owner_id = s.owner_id) >= 500 then
      raise exception 'style_limit' using errcode = 'PT409';
    end if;
    insert into public.styles (id, owner_id, created_by, name, description, status, palette, rules, style_prompt, board_note)
    values (p_new_style_id, s.owner_id, p_person,
            pg_catalog.left(s.name, 55) || ' copy', s.description, 'draft', s.palette, s.rules, s.style_prompt, s.board_note)
    returning * into dup;
    -- New item ids are derived from the copy's id and the source item's, so a retry finds them again.
    insert into public.style_board_items (id, style_id, owner_id, origin, stock_photo, storage_path, file_name, mime_type,
                                          width, height, x, y, w, z, note)
    select n.new_id, dup.id, dup.owner_id, i.origin, i.stock_photo,
           case when i.storage_path is null then null
                else dup.owner_id::text || '/styles/' || dup.id::text || '/' || n.new_id::text || '.webp' end,
           i.file_name, i.mime_type, i.width, i.height, i.x, i.y, i.w, i.z, i.note
      from public.style_board_items i
      cross join lateral (select pg_catalog.md5(dup.id::text || i.id::text)::uuid as new_id) n
     where i.style_id = s.id;
    update public.styles set cover_item_id = pg_catalog.md5(dup.id::text || s.cover_item_id::text)::uuid
     where id = dup.id and s.cover_item_id is not null;
  elsif dup.owner_id <> s.owner_id or dup.created_by is distinct from p_person then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('from', i.storage_path, 'to', c.storage_path)), '[]'::jsonb)
    into files
    from public.style_board_items i
    join public.style_board_items c on c.id = pg_catalog.md5(dup.id::text || i.id::text)::uuid and c.style_id = dup.id
   where i.style_id = s.id and i.storage_path is not null;
  return pg_catalog.jsonb_build_object('styleId', dup.id, 'files', files);
end $$;
revoke all on function public.duplicate_style(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.duplicate_style(uuid, uuid, uuid) to service_role;

-- 6. Orphaned files: also style files whose style or board item is gone -------------------------

create or replace function public.orphaned_storage_objects(p_after text default null, p_limit integer default 500)
returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  return query select o.name from storage.objects o
   where o.bucket_id = 'fluid-assets'
     and (p_after is null or o.name > p_after)
     and o.created_at < clock_timestamp() - interval '1 day'
     and (
       pg_catalog.split_part(o.name, '/', 1) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not exists (select 1 from public.workspaces w where w.id::text = pg_catalog.split_part(o.name, '/', 1))
       or (pg_catalog.split_part(o.name, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           and not exists (select 1 from public.projects p where p.id::text = pg_catalog.split_part(o.name, '/', 2)))
       -- <workspace>/styles/<style>/<item>.webp: a file no board item points at.
       or (pg_catalog.split_part(o.name, '/', 2) = 'styles'
           and not exists (select 1 from public.style_board_items i where i.storage_path = o.name))
     )
   order by o.name
   limit least(greatest(coalesce(p_limit, 500), 1), 1000);
end $$;
revoke all on function public.orphaned_storage_objects(text, integer) from public, anon, authenticated;
grant execute on function public.orphaned_storage_objects(text, integer) to service_role;

create index style_board_items_storage_path on public.style_board_items (storage_path) where storage_path is not null;

commit;
