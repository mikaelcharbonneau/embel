-- Since December 1 the brand conversation runs through every step, so people type messages to
-- Embel at Logo and Creative direction too. Each message is saved in the brand
-- (context.intake.conversation and context.intake.guidedInterview), which makes a new project
-- revision. fluid_private.logo_workspace_base_json marked the saved logo brief stale
-- (project_revision_changed) whenever the whole saved context differed from the one the brief was
-- made from, so a single message after the logo concepts were drawn made the chosen logo
-- "outdated": Creative direction refused to start ("Your logo uses earlier inputs. Review your
-- concept choice before generating directions."), with no clear way forward, since the Logo step
-- saves the brief again only when its content changes. Renaming the brand (context.displayName,
-- D-074) did the same.
--
-- What this changes: the comparison leaves out the parts of the context that never feed the logo
-- brief: the conversation (intake.conversation), the interview's turns and answers
-- (intake.guidedInterview), the step the interview is at (intake.step, which a first message after
-- the interview can move) and the name given with Rename (displayName). The brief is built from
-- the brand's name, activity, offering, description, audience, personality and identity notes
-- (src/server/data/logo-saved-inputs.ts, deriveSavedLogoInputs). Every decision confirmed in the
-- conversation that the brief uses is also written to those fields (only the slogan, which the
-- brief does not use, stays in the interview alone), and every other field is still compared, so a
-- real change to the brand marks the brief stale exactly as before. Missing or non-object revisions
-- still fail closed. Only that one comparison changes; the body, signature, settings, owner and
-- privileges are those of the baseline.
--
-- Rollback: recreate the function from 20261110190000_baseline.sql (lines 4764-4802, which compare
-- source_revision.context=current_revision.context), with the same owner and revoke.

begin;

CREATE OR REPLACE FUNCTION fluid_private.logo_workspace_base_json(p_owner uuid, p_project uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare project public.projects; w bigint; rr bigint; pr bigint; s text; row public.logo_stage_revisions; stages jsonb:='{}'; revisions jsonb:='{}'; stale jsonb:='[]'; reasons jsonb;
begin
 select * into project from public.projects where id=p_project and owner_id=p_owner;
 if not found then raise exception 'logo_project_not_found' using errcode='P0002'; end if;
 select revision into w from public.logo_workspaces where project_id=p_project and owner_id=p_owner;
 select reference_revision into rr from public.identity_reference_heads where project_id=p_project and owner_id=p_owner;
 select current_preferences_revision into pr from public.identity_sessions where project_id=p_project and owner_id=p_owner;
 foreach s in array array['brief_references','concepts','vector','refinements','directions','deliverables'] loop
  select r.* into row from public.logo_stage_heads h join public.logo_stage_revisions r on r.id=h.revision_id and r.owner_id=h.owner_id and r.project_id=h.project_id and r.stage=h.stage
   where h.project_id=p_project and h.owner_id=p_owner and h.stage=s;
  stages:=stages||jsonb_build_object(s,case when row.id is null then null else jsonb_build_object('stage',s,'id',row.id,'revision',row.revision) end);
  revisions:=revisions||jsonb_build_object(s,coalesce(row.revision,0));
  if row.id is not null then
   reasons:='[]';
   if s='brief_references' and not exists(
    select 1 from public.project_revisions source_revision
    join public.project_revisions current_revision
      on current_revision.project_id=source_revision.project_id and current_revision.owner_id=source_revision.owner_id
    where source_revision.project_id=p_project and source_revision.owner_id=p_owner
      and source_revision.revision=(row.record#>>'{payload,sourceProjectRevision}')::bigint
      and current_revision.revision=project.current_revision
      and jsonb_typeof(source_revision.context)='object' and jsonb_typeof(current_revision.context)='object'
      -- The conversation, the interview's turns and answers, the step it is at and the Rename name never feed the
      -- brief: a change to them alone keeps it current.
      and (source_revision.context-'displayName')#-'{intake,conversation}'#-'{intake,guidedInterview}'#-'{intake,step}'
        =(current_revision.context-'displayName')#-'{intake,conversation}'#-'{intake,guidedInterview}'#-'{intake,step}'
   ) then reasons:=reasons||'"project_revision_changed"'::jsonb; end if;
   if exists(select 1 from jsonb_array_elements(row.record->'inputRevisions') i left join public.logo_stage_heads h on h.owner_id=p_owner and h.project_id=p_project and h.stage=i->>'stage'
    left join public.logo_stage_revisions r on r.id=h.revision_id and r.owner_id=p_owner and r.project_id=p_project
    where (r.id is null or r.id::text<>i->>'id' or r.revision<>(i->>'revision')::bigint)
    and not (i->>'stage'='brief_references' and fluid_private.logo_brief_same_except_types(p_owner,p_project,(i->>'id')::uuid,r.id))) then reasons:=reasons||'"input_revision_changed"'::jsonb; end if;
   if jsonb_array_length(reasons)>0 then stale:=stale||jsonb_build_array(jsonb_build_object('stage',s,'reasons',reasons)); end if;
  end if;
 end loop;
 return jsonb_build_object('version',2,'ownerId',p_owner,'projectId',p_project,'heads',jsonb_build_object('projectRevision',project.current_revision,'referenceRevision',coalesce(rr,0),'preferencesRevision',coalesce(pr,0),'workspaceRevision',coalesce(w,0),'stageRevisions',revisions),
  'stages',stages,'approvedLogo',null,'staleStages',stale,'capabilities',jsonb_build_object('save',jsonb_build_object('status','available'),'upload',jsonb_build_object('status','unavailable','reason','logo_upload_unavailable'),
   'generate',jsonb_build_object('status','unavailable','reason','logo_pipeline_unavailable'),'convert',jsonb_build_object('status','unavailable','reason','logo_pipeline_unavailable'),'export',jsonb_build_object('status','unavailable','reason','logo_pipeline_unavailable')));
end $$;

ALTER FUNCTION fluid_private.logo_workspace_base_json(p_owner uuid, p_project uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION fluid_private.logo_workspace_base_json(p_owner uuid, p_project uuid) FROM PUBLIC;

commit;
