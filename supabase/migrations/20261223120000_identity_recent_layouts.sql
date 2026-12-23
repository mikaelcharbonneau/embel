-- Creative directions stop repeating Embel's latest layouts (docs/generation-engine.md, "Layouts that
-- repeat").
--
--   0. fluid_private.engine_identity_recent_layouts (engine login only): the layouts of the six latest
--      direction specifications Embel accepted, for any workspace, newest first, the asking round's own
--      included. Each entry is a fingerprint only: the layout plan, the renderer's layout and graphic
--      choices and the background colour (which the engine reduces to light or dark at once). No name,
--      words, logo or other brand content leaves its workspace. Specifications made before layout plans
--      were requested have none and are skipped.
--   1. A partial index so the lookup reads only specification outputs, newest first.
--
-- Rollback: drop function fluid_private.engine_identity_recent_layouts(uuid) and index
-- public.generation_outputs_specifications. The engine treats a missing function as "no recent
-- layouts" and logs it, so rolling the database back first is safe.

begin;

create index generation_outputs_specifications on public.generation_outputs (created_at desc)
  where output_key like 'spec.%';

create function fluid_private.engine_identity_recent_layouts(p_run_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r public.generation_runs; result jsonb;
begin
  select * into r from public.generation_runs where id = p_run_id;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.kind <> 'identity.directions' then raise exception 'invalid_input' using errcode = '22023'; end if;
  select coalesce(pg_catalog.jsonb_agg(recent.layout order by recent.created_at desc, recent.id desc), '[]'::jsonb)
    into result
    from (
      select o.id, o.created_at, pg_catalog.jsonb_build_object(
          'layoutPlan', o.output #> '{specification,layoutPlan}',
          'layout', o.output #> '{specification,applicationDesign,layout}',
          'graphic', o.output #> '{specification,applicationDesign,graphic}',
          'background', (
            select swatch ->> 'hex'
              from pg_catalog.jsonb_array_elements(o.output #> '{specification,components,colors,swatches}') swatch
             where swatch ->> 'key' = o.output #>> '{specification,applicationDesign,paletteRoles,background}'
             limit 1)) as layout
        from public.generation_outputs o
        join public.generation_runs g on g.id = o.run_id
       where o.output_key like 'spec.%'
         and o.output_key ~ '^spec\.[1-3]\.[1-9]$'
         and g.kind = 'identity.directions'
         and o.output ->> 'state' = 'ready'
         and pg_catalog.jsonb_typeof(o.output #> '{specification,layoutPlan}') = 'object'
         and pg_catalog.jsonb_typeof(o.output #> '{specification,components,colors,swatches}') = 'array'
       order by o.created_at desc, o.id desc
       limit 6) recent;
  return result;
end $$;
revoke all on function fluid_private.engine_identity_recent_layouts(uuid) from public, anon, authenticated, service_role;
grant execute on function fluid_private.engine_identity_recent_layouts(uuid) to embel_engine;

commit;
