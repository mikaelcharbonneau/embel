-- Custom styles: Unsplash photos were refused when added to a board (docs/custom-styles.md).
--
-- The three shape checks of 20261208150000_custom_styles.sql compare a JSON object's sorted keys
-- with a fixed list in byte order. They sorted with the database's own collation, which is
-- en_US.UTF-8 in production: there "photographerName" sorts before "photoUrl", so every stock photo
-- failed style_stock_photo_valid and add_style_stock_item answered invalid_input. Local and test
-- databases use C ordering, which is why the tests passed. The keys are now sorted with
-- collate "C" whatever the database's collation. Only the sort changes; the rules are the same.
--
-- No stored row is affected: no stock photo could be saved before this change, and palettes and
-- rules use lowercase keys, which sort alike in both orders.
--
-- Rollback: re-create the three functions from 20261208150000_custom_styles.sql (stock photos are
-- then refused again in production).

begin;

create or replace function fluid_private.style_palette_valid(p_palette jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_typeof(p_palette) = 'array'
     and pg_catalog.jsonb_array_length(p_palette) <= 8
     and not exists (
       select 1 from pg_catalog.jsonb_array_elements(p_palette) c
        where pg_catalog.jsonb_typeof(c) <> 'object'
           or coalesce((
                (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(c) k) <> array['hex', 'name']
                or coalesce(c ->> 'hex', '') !~ '^#[0-9A-Fa-f]{6}$'
                or pg_catalog.jsonb_typeof(c -> 'name') not in ('string', 'null')
                or (pg_catalog.jsonb_typeof(c -> 'name') = 'string'
                    and pg_catalog.char_length(pg_catalog.btrim(c ->> 'name')) not between 1 and 40)), true)), false)
$$;
revoke all on function fluid_private.style_palette_valid(jsonb) from public, anon, authenticated, service_role;

create or replace function fluid_private.style_rules_valid(p_rules jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_typeof(p_rules) = 'array'
     and pg_catalog.jsonb_array_length(p_rules) <= 40
     and not exists (
       select 1 from pg_catalog.jsonb_array_elements(p_rules) r
        where pg_catalog.jsonb_typeof(r) <> 'object'
           or coalesce((
                (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(r) k)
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
create or replace function fluid_private.style_stock_photo_valid(p_photo jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select p_photo is null or coalesce((pg_catalog.jsonb_typeof(p_photo) = 'object'
     and (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(p_photo) k)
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

commit;
