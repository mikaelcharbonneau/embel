-- The Library's "In your brands" lists the files that are part of a brand: those liked or saved,
-- those used by the brand's chosen Creative direction (such as its board), and files used before
-- the identity history existed. A brand's chosen logo was missing: it stayed under "Everything
-- made" only, without its "Chosen" mark, although Creative direction uses that exact logo.
--
-- What this changes: a brand's chosen logo counts as part of the brand. That logo is the one picked
-- at the Logo step (a concept, or a refinement of one), as the concepts stage head records it, read
-- through fluid_private.resolve_logo_raster_source as every other reader of that choice does. It
-- stays the brand's logo while a later change to the brand asks for it to be reviewed, as the
-- Creative direction board stays chosen. A choice that no longer resolves to a committed logo image
-- counts as no choice, so the Library never fails over it.
--   - fluid_private.chosen_logo_asset_id(owner, project), new and private: the Library file (public.assets
--     id) of that logo, or null.
--   - fluid_private.asset_library_record: usage.active (shown as "Chosen") is also true for that file.
--     The Library list, a file's detail (get_asset_detail) and like/save replies (set_asset_retention)
--     all read it.
--   - public.list_account_assets, both overloads: "In your brands" includes that file. The chosen logos
--     are looked up once per call, for the brands in view; the rest of each body is unchanged.
-- No table, data or grant changes; the bodies, settings, owners and privileges are otherwise those
-- of 20261110190000_baseline.sql (asset_library_record) and
-- 20261202100100_workspace_access_functions.sql (list_account_assets).
--
-- Rollback: recreate asset_library_record from the baseline and both list_account_assets overloads
-- from 20261202100100_workspace_access_functions.sql (with their revokes and grants), then drop
-- fluid_private.chosen_logo_asset_id(uuid, uuid).

begin;

-- The Library file of the logo a brand has chosen at its Logo step, or null when none is chosen or the
-- choice no longer resolves to a committed logo image.
CREATE FUNCTION fluid_private.chosen_logo_asset_id(p_owner uuid, p_project uuid) RETURNS uuid
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare selected jsonb;
begin
 select r.record#>'{payload,selected}' into selected from public.logo_stage_heads h
  join public.logo_stage_revisions r on r.id=h.revision_id and r.owner_id=h.owner_id and r.project_id=h.project_id and r.stage=h.stage
  where h.owner_id=p_owner and h.project_id=p_project and h.stage='concepts';
 if jsonb_typeof(selected) is distinct from 'object' then return null;end if;
 return (fluid_private.resolve_logo_raster_source(p_owner,p_project,selected)#>>'{preview,reference,assetId}')::uuid;
exception when invalid_parameter_value or no_data_found or invalid_text_representation then return null;
end $$;

ALTER FUNCTION fluid_private.chosen_logo_asset_id(p_owner uuid, p_project uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION fluid_private.chosen_logo_asset_id(p_owner uuid, p_project uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION fluid_private.asset_library_record(p_asset public.assets) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
 select jsonb_build_object('id',p_asset.id,'ownerId',p_asset.owner_id,'projectId',p_asset.project_id,'kind',p_asset.kind,'purpose',p_asset.purpose,'createdAt',p_asset.created_at,
 'versionCount',(select count(*) from public.asset_versions v where v.asset_id=p_asset.id and v.project_id=p_asset.project_id and v.owner_id=p_asset.owner_id),
 'retentionRevision',p_asset.retention_revision,'liked',p_asset.liked,'saved',p_asset.saved,'usage',jsonb_build_object('active',exists(select 1 from public.asset_usages u join public.identity_sessions ih on ih.current_selection_id=u.selection_id and ih.project_id=u.project_id and ih.owner_id=u.owner_id where u.asset_id=p_asset.id and u.project_id=p_asset.project_id and u.owner_id=p_asset.owner_id)
  or p_asset.id is not distinct from fluid_private.chosen_logo_asset_id(p_asset.owner_id,p_asset.project_id),'legacy',p_asset.legacy_used),
 'selectionRevision',h.selection_revision,'currentSelection',fluid_private.asset_library_selection(s))
 from public.asset_heads h left join public.asset_selections s on s.id=h.current_selection_id and s.version_id=h.current_version_id and s.asset_id=h.asset_id and s.project_id=h.project_id and s.owner_id=h.owner_id
 where h.asset_id=p_asset.id and h.project_id=p_asset.project_id and h.owner_id=p_asset.owner_id;
$$;

ALTER FUNCTION fluid_private.asset_library_record(p_asset public.assets) OWNER TO postgres;

REVOKE ALL ON FUNCTION fluid_private.asset_library_record(p_asset public.assets) FROM PUBLIC;

-- public.list_account_assets(jsonb): acts on the caller's first workspace
CREATE OR REPLACE FUNCTION public.list_account_assets(p_query jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_owner uuid:=fluid_private.first_workspace();v_query jsonb;v_asset public.assets;v_project public.projects;v_items jsonb:='[]';v_count integer:=0;v_last public.assets;v_next jsonb;v_cursor jsonb;v_chosen uuid[]:='{}';
begin
 if v_owner is null then raise exception 'unauthenticated' using errcode='42501';end if;v_query:=fluid_private.asset_library_query(p_query,false);v_cursor:=v_query->'cursor';
 if v_query ? 'projectId' and not exists(select 1 from public.projects where id=(v_query->>'projectId')::uuid and owner_id=v_owner) then raise exception 'not_found' using errcode='P0002';end if;
 if v_cursor is not null and not exists(select 1 from public.assets where id=(v_cursor->>'assetId')::uuid and owner_id=v_owner and purpose<>'reference_media' and created_at=(v_cursor->>'createdAt')::timestamptz and(not(v_query ? 'projectId') or project_id=(v_query->>'projectId')::uuid)) then raise exception 'not_found' using errcode='P0002';end if;
 -- "In your brands" also holds each brand's chosen logo, looked up once per brand rather than once per file.
 if v_query->>'tab' is distinct from 'all_generations' then
  select coalesce(array_agg(c.asset_id),'{}') into v_chosen from(select fluid_private.chosen_logo_asset_id(v_owner,p.id) asset_id
   from public.projects p where p.owner_id=v_owner and(not(v_query ? 'projectId') or p.id=(v_query->>'projectId')::uuid)) c where c.asset_id is not null;
 end if;
 for v_asset in select a.* from public.assets a where a.owner_id=v_owner and a.purpose<>'reference_media'
  and(v_query->>'tab'='all_generations' or a.liked or a.saved or a.legacy_used or a.id=any(v_chosen) or exists(select 1 from public.asset_usages u join public.identity_sessions ih on ih.current_selection_id=u.selection_id and ih.project_id=u.project_id and ih.owner_id=u.owner_id where u.asset_id=a.id and u.project_id=a.project_id and u.owner_id=a.owner_id))
  and(not(v_query ? 'projectId') or a.project_id=(v_query->>'projectId')::uuid)
  and(not(v_query ? 'format') or exists(select 1 from public.asset_versions v where v.asset_id=a.id and v.project_id=a.project_id and v.owner_id=v_owner and fluid_private.asset_library_format(v.mime_type)=v_query->>'format'))
  and(v_cursor is null or(a.created_at,a.id)<((v_cursor->>'createdAt')::timestamptz,(v_cursor->>'assetId')::uuid))
  order by a.created_at desc,a.id desc limit (v_query->>'limit')::integer+1 loop
  v_count:=v_count+1;if v_count>(v_query->>'limit')::integer then
   v_next:=jsonb_build_object('createdAt',v_last.created_at,'assetId',v_last.id,'tab',v_query->>'tab','projectId',v_query->'projectId','format',v_query->'format');exit;
  end if;
  select * into strict v_project from public.projects where id=v_asset.project_id and owner_id=v_owner;
  v_items:=v_items||jsonb_build_array(fluid_private.asset_library_item(v_asset,v_project,v_query->>'format'));v_last:=v_asset;
 end loop;
 return jsonb_build_object('ownerId',v_owner,'query',v_query,'items',v_items,'nextCursor',v_next);
end $function$;
revoke all on function public.list_account_assets(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.list_account_assets(jsonb) to authenticated;

-- public.list_account_assets(jsonb,uuid): new overload, acts on p_workspace_id
CREATE OR REPLACE FUNCTION public.list_account_assets(p_query jsonb, p_workspace_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_owner uuid:=fluid_private.require_member(p_workspace_id);v_query jsonb;v_asset public.assets;v_project public.projects;v_items jsonb:='[]';v_count integer:=0;v_last public.assets;v_next jsonb;v_cursor jsonb;v_chosen uuid[]:='{}';
begin
 if v_owner is null then raise exception 'unauthenticated' using errcode='42501';end if;v_query:=fluid_private.asset_library_query(p_query,false);v_cursor:=v_query->'cursor';
 if v_query ? 'projectId' and not exists(select 1 from public.projects where id=(v_query->>'projectId')::uuid and owner_id=v_owner) then raise exception 'not_found' using errcode='P0002';end if;
 if v_cursor is not null and not exists(select 1 from public.assets where id=(v_cursor->>'assetId')::uuid and owner_id=v_owner and purpose<>'reference_media' and created_at=(v_cursor->>'createdAt')::timestamptz and(not(v_query ? 'projectId') or project_id=(v_query->>'projectId')::uuid)) then raise exception 'not_found' using errcode='P0002';end if;
 -- "In your brands" also holds each brand's chosen logo, looked up once per brand rather than once per file.
 if v_query->>'tab' is distinct from 'all_generations' then
  select coalesce(array_agg(c.asset_id),'{}') into v_chosen from(select fluid_private.chosen_logo_asset_id(v_owner,p.id) asset_id
   from public.projects p where p.owner_id=v_owner and(not(v_query ? 'projectId') or p.id=(v_query->>'projectId')::uuid)) c where c.asset_id is not null;
 end if;
 for v_asset in select a.* from public.assets a where a.owner_id=v_owner and a.purpose<>'reference_media'
  and(v_query->>'tab'='all_generations' or a.liked or a.saved or a.legacy_used or a.id=any(v_chosen) or exists(select 1 from public.asset_usages u join public.identity_sessions ih on ih.current_selection_id=u.selection_id and ih.project_id=u.project_id and ih.owner_id=u.owner_id where u.asset_id=a.id and u.project_id=a.project_id and u.owner_id=a.owner_id))
  and(not(v_query ? 'projectId') or a.project_id=(v_query->>'projectId')::uuid)
  and(not(v_query ? 'format') or exists(select 1 from public.asset_versions v where v.asset_id=a.id and v.project_id=a.project_id and v.owner_id=v_owner and fluid_private.asset_library_format(v.mime_type)=v_query->>'format'))
  and(v_cursor is null or(a.created_at,a.id)<((v_cursor->>'createdAt')::timestamptz,(v_cursor->>'assetId')::uuid))
  order by a.created_at desc,a.id desc limit (v_query->>'limit')::integer+1 loop
  v_count:=v_count+1;if v_count>(v_query->>'limit')::integer then
   v_next:=jsonb_build_object('createdAt',v_last.created_at,'assetId',v_last.id,'tab',v_query->>'tab','projectId',v_query->'projectId','format',v_query->'format');exit;
  end if;
  select * into strict v_project from public.projects where id=v_asset.project_id and owner_id=v_owner;
  v_items:=v_items||jsonb_build_array(fluid_private.asset_library_item(v_asset,v_project,v_query->>'format'));v_last:=v_asset;
 end loop;
 return jsonb_build_object('ownerId',v_owner,'query',v_query,'items',v_items,'nextCursor',v_next);
end $function$;
revoke all on function public.list_account_assets(jsonb,uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_account_assets(jsonb,uuid) to authenticated;

commit;
