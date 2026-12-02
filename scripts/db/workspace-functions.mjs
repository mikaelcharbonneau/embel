// Workspaces, part 2 (docs/workspaces.md): the reviewed decisions behind the generated
// migration supabase/migrations/20261202100100_workspace_access_functions.sql.
// scripts/db/workspace-convert.mjs reads this file; tests/database/workspace-scan.test.ts
// checks the result. Change a decision here, never in the generated file.
//
// 1. Every table with an owner column is either a WORKSPACE table (its owner_id names the
//    workspace that owns the row: brands and everything in them, Home files, runs, credits,
//    billing) or a PERSON table (its owner_id or auth_user_id names a person: the profile,
//    export requests, sign-in sessions of the shared write lanes, and the retired workers'
//    principals). Row-level security policies of workspace tables that compared owner_id
//    with auth.uid() are rewritten to check membership:
//      owner_id = any ((select fluid_private.member_workspace_ids())::uuid[])
//    Person tables keep auth.uid().
//
// 2. Every function in public and fluid_private that uses auth.uid(), or whose owner of
//    data comes from a shared write lane, has one decision:
//
//    person(why)        auth.uid() means the signed-in person here. Unchanged.
//    manual(where)      Converted by hand in the named migration.
//    project(param)     Acts on one brand. Every auth.uid() becomes {owner}:
//                         coalesce(fluid_private.member_project_owner(param), fluid_private.first_workspace())
//                       the brand's workspace for a member; for anyone else their own first
//                       workspace as before, where the brand is not found ("not yours").
//    asset/job/run(param)  The same for a design asset, a job or a generation run.
//    workspace()        Tied to no brand. The existing signature keeps acting on the
//                       caller's first workspace ({owner} = fluid_private.first_workspace());
//                       a new overload with p_workspace_id uuid appended (defaults dropped)
//                       acts on that workspace ({owner} = fluid_private.require_member(p_workspace_id)).
//                       Pass { generic: false } to replace nothing and rely on the edits.
//    edit()             Only the listed edits.
//
//    Edits: e(from, to, count = 1) applies to every body written for the function;
//    eOld/eNew only to the existing signature or the new overload. They run after the
//    auth.uid() replacement; "{owner}" in either text stands for the decision's owner
//    expression. Each must match exactly `count` times or the generator stops.
//
//    keep: "why" (as the last argument, an object) records that auth.uid() deliberately
//    stays in the converted body for the person: the scan test allows it there.

const decision = (mode, args) => {
  const options = args.length && !Object.hasOwn(args.at(-1), "from") ? args.pop() : {};
  return { mode, edits: args, ...options };
};
export const e = (from, to, count = 1) => ({ from, to, count, only: null });
export const eOld = (from, to, count = 1) => ({ from, to, count, only: "old" });
export const eNew = (from, to, count = 1) => ({ from, to, count, only: "new" });
export const person = (why) => ({ mode: "person", edits: [], keep: why });
export const manual = (where, keep = null) => ({ mode: "manual", edits: [], where, keep });
export const project = (param, ...rest) => ({ ...decision("project", rest), param });
export const asset = (param, ...rest) => ({ ...decision("asset", rest), param });
export const job = (param, ...rest) => ({ ...decision("job", rest), param });
export const run = (param, ...rest) => ({ ...decision("run", rest), param });
export const workspace = (...rest) => decision("workspace", rest);
export const edit = (...rest) => decision("edit", rest);

// The member check a function body uses for "any of the signed-in person's workspaces".
const MEMBER_ANY = "any(fluid_private.member_workspace_ids())";

// prettier-ignore
export const functionDecisions = {
  // People: admin list, export admission, sign-in and Storage session checks, catalogs.
  "fluid_private.is_app_admin()": person("the admin list is of people"),
  "public.get_admin_access()": person("the admin list is of people"),
  "public.admin_add_inspiration_reference(jsonb,double precision)": person("the admin list is of people"),
  "public.admin_set_inspiration_edit(uuid,jsonb)": person("the admin list is of people"),
  "public.get_inspiration_catalog_edits()": person("checks that someone is signed in; the catalog is the same for everyone"),
  "public.get_inspiration_reference_ids()": person("checks that someone is signed in; the catalog is the same for everyone"),
  "public.get_generation_catalog()": person("checks that someone is signed in; plans and step prices are the same for everyone, so no workspace overload"),
  "public.admit_account_export()": person("export requests are limited per person"),
  "fluid_private.shared_http_customer_storage_live()": person("the signed-in person's verified session (restrictive Storage policy)"),
  "fluid_private.shared_storage_legacy_registry_present()": person("the signed-in person or service actor (restrictive Storage policy)"),
  "fluid_private.engine_identity_customer(uuid)": person("checks that someone is signed in; shared_identity_customer returns the brand's workspace"),

  // Converted by hand.
  "public.start_generation(uuid,text,text,jsonb)": manual("20261202100000_workspace_access.sql", "the person's lock, daily limit and requested_by"),

  // Tied to no brand: the existing signature acts on the first workspace, a new overload on p_workspace_id.
  "public.create_project(text,text,jsonb,text)": workspace(e("insert into public.projects(owner_id, scope, title) values(v_owner, p_scope, p_title)", "insert into public.projects(owner_id, scope, title, created_by) values(v_owner, p_scope, p_title, auth.uid())"), { keep: "records who created the brand (created_by)" }),
  "fluid_private.create_project_with_request(uuid,text,text,jsonb,text)": workspace(eNew("v_project := public.create_project(p_scope,p_title,p_context,p_input_hash);", "v_project := public.create_project(p_scope,p_title,p_context,p_input_hash,v_owner);")),
  "public.list_account_assets(jsonb)": workspace(),
  "public.get_account_names(jsonb)": workspace(),
  "public.get_credit_summary()": workspace(),
  "public.get_billing_summary()": workspace(),
  "public.save_attached_home_project(jsonb,text)": workspace(e("p:=public.create_project(body->>'scope',body->>'title',body->'context',encode(sha256(convert_to(p_context_text,'UTF8')),'hex'));", "p:=public.create_project(body->>'scope',body->>'title',body->'context',encode(sha256(convert_to(p_context_text,'UTF8')),'hex'),owner);")),
  "public.read_home_attachment_request(uuid)": workspace(),
  "public.read_attached_home_project_request(uuid)": workspace(),

  // One brand.
  "public.append_project_revision(uuid,integer,jsonb,text,text)": project("p_project_id"),
  "public.apply_logo_workspace_command(uuid,jsonb)": project("p_project_id"),
  "public.cancel_logo_input_request(uuid,jsonb)": project("p_project_id"),
  "public.create_brand_from_project_name(uuid,uuid,integer,text,boolean,text)": project("p_project_id", e("v_project:=public.create_project('complete_brand',btrim(p_title),v_context,encode(sha256(convert_to(v_context::text,'UTF8')),'hex'));", "v_project:=public.create_project('complete_brand',btrim(p_title),v_context,encode(sha256(convert_to(v_context::text,'UTF8')),'hex'),v_owner);")),
  "fluid_private.capture_identity_reference_snapshot(uuid,bigint)": project("p_project_id"),
  "fluid_private.identity_current_references(uuid)": project("p_project_id"),
  "fluid_private.identity_current_state(uuid)": project("p_project_id"),
  "fluid_private.identity_proofs(uuid,uuid[])": project("p_project", e("declare v_queue uuid[]:=p_ids;", "declare v_owner uuid:={owner};v_queue uuid[]:=p_ids;"), e("owner_id={owner}", "owner_id=v_owner", 3)),
  "public.get_identity_logo_source(uuid,uuid)": project("p_project_id"),
  "public.get_identity_references(uuid,jsonb)": project("p_project_id"),
  "public.get_identity_system(uuid,uuid)": project("p_project_id"),
  "public.get_logo_deliverables(uuid,jsonb)": project("p_project_id"),
  "public.get_logo_export(uuid,uuid)": project("p_project_id"),
  "public.get_logo_workspace(uuid)": project("p_project_id"),
  "public.get_name_feed(uuid,timestamp with time zone,uuid,integer)": project("p_project"),
  "public.get_naming_availability(uuid)": project("p_project_id"),
  "public.get_naming_batch(uuid,uuid)": project("p_project_id"),
  "public.get_naming_batches(uuid,jsonb)": project("p_project_id"),
  "public.get_naming_generation(uuid,timestamp with time zone,uuid,integer)": project("p_project"),
  "public.get_project_deletion(uuid)": project("p_project_id"),
  "public.get_project_identity(uuid,jsonb)": project("p_project_id"),
  "public.get_project_inspiration(uuid)": project("p_project_id"),
  "public.get_project_name(uuid,uuid)": project("p_project_id"),
  "public.get_project_name_transform(uuid,uuid)": project("p_project_id"),
  "public.get_project_naming(uuid,jsonb)": project("p_project_id"),
  "public.get_project_screening(uuid,jsonb)": project("p_project_id"),
  "public.get_project_visual_direction(uuid)": project("p_project_id"),
  "public.get_strategy_job_summaries(uuid,uuid)": project("p_project_id"),
  "public.import_local_name(uuid,integer,jsonb,jsonb,text,text)": project("p_project_id"),
  "public.initialize_existing_brand_logo(uuid,jsonb)": project("p_project_id"),
  "public.list_logo_input_fonts(uuid)": project("p_project_id"),
  "public.list_logo_input_references(uuid,jsonb)": project("p_project_id"),
  "public.list_logo_input_requests(uuid,jsonb)": project("p_project_id"),
  "public.list_logo_workspace_base_records(uuid,text,jsonb)": project("p_project_id"),
  "public.list_logo_workspace_records(uuid,text,jsonb)": project("p_project_id"),
  "public.persist_name_transform(uuid,uuid,uuid,jsonb,jsonb,text)": project("p_project_id"),
  "public.read_logo_current_vector(uuid)": project("p_project_id"),
  "public.read_logo_deliverable_sources(uuid)": project("p_project_id"),
  "public.read_logo_direction_selection_sources(uuid,jsonb)": project("p_project"),
  "public.read_logo_input_request(uuid,uuid)": project("p_project_id"),
  "public.read_logo_request(uuid,uuid)": project("p_project_id"),
  "public.read_logo_variant_set(uuid,uuid)": project("p_project_id"),
  "public.read_logo_workspace_base_record(uuid,text,uuid)": project("p_project_id"),
  "public.read_logo_workspace_record(uuid,text,uuid)": project("p_project_id"),
  "public.record_project_screening(uuid,jsonb)": project("p_project_id"),
  "public.request_project_deletion(uuid,integer,integer)": project("p_project_id"),
  "public.restore_project_deletion(uuid,integer,integer)": project("p_project_id"),
  "public.review_project_visual_direction(uuid,jsonb)": project("p_project_id"),
  "public.save_naming_preferences(uuid,integer,jsonb)": project("p_project_id"),
  "public.save_naming_view(uuid,integer,jsonb)": project("p_project_id"),
  "public.select_project_name(uuid,uuid,integer,boolean)": project("p_project_id"),
  "public.set_identity_preferences(uuid,jsonb)": project("p_project_id"),
  "public.set_identity_reference_reaction(uuid,uuid,jsonb)": project("p_project_id"),
  "public.set_name_retention(uuid,uuid,integer,boolean,boolean)": project("p_project_id"),
  "public.set_project_deleted(uuid,integer,integer,boolean)": project("p_project_id"),
  "public.set_project_inspiration_reaction(uuid,uuid,jsonb)": project("p_project_id", e("between admission and the preference write. {owner}, never a body owner.", "between admission and the preference write. The brand's workspace, never a body owner.")),

  // One design asset, job or generation run.
  "public.get_asset_detail(uuid,jsonb)": asset("p_asset_id"),
  "public.select_asset_version(uuid,uuid,integer,integer,boolean)": asset("p_asset_id"),
  "public.set_asset_retention(uuid,integer,boolean,boolean)": asset("p_asset_id"),
  "public.request_job_cancel(uuid)": job("p_job_id"),
  "public.cancel_generation(uuid)": run("p_run_id"),

  // Several rows at once, or a row named by something other than its brand: any of the person's workspaces.
  "public.get_naming_usage(uuid[])": edit(e("r.owner_id=auth.uid()", `r.owner_id=${MEMBER_ANY}`)),
  "public.get_project_deletion_states(uuid[])": edit(e("from public.projects p where p.owner_id=v_owner and", `from public.projects p where p.owner_id=${MEMBER_ANY} and`), { keep: "checks that someone is signed in" }),
  "public.read_logo_asset(jsonb)": edit(e("where owner_id=owner and version_id", `where owner_id=${MEMBER_ANY} and version_id`), { keep: "checks that someone is signed in" }),
  "public.read_logo_font_record(uuid)": edit(e("and owner_id=auth.uid();", `and owner_id=${MEMBER_ANY};`), { keep: "checks that someone is signed in" }),
  "public.attach_home_files_to_project(jsonb)": edit(e("  -- One brand's links are serialized", "  -- The brand's workspace, when the person belongs to it (otherwise their first workspace,\n  -- where the brand is not found, as before). The project id was validated above.\n  o := coalesce(fluid_private.member_project_owner((p_input->>'projectId')::uuid), fluid_private.first_workspace());\n  -- One brand's links are serialized"), { keep: "checks that someone is signed in before the input is validated" }),
  "fluid_private.identity_current_logo_brief(uuid,uuid)": edit(e("o is distinct from auth.uid()", "not fluid_private.is_member(o)")),
  "fluid_private.identity_job_logo_brief(uuid,uuid,uuid)": edit(e("o is distinct from auth.uid()", "not fluid_private.is_member(o)")),
  "fluid_private.identity_verified_system(public.identity_system_versions)": edit(e("p_system.owner_id is distinct from auth.uid()", "not fluid_private.is_member(p_system.owner_id)")),

  // Storage: the path's first segment (the workspace) must be one of the person's.
  "fluid_private.owner_staging_object_allowed(text,text)": edit(
    e("declare owner uuid := auth.uid();", "declare workspaces uuid[] := fluid_private.member_workspace_ids(); -- the signed-in person's"),
    e("or owner is null or name is null", "or pg_catalog.cardinality(workspaces) = 0 or name is null"),
    e("where h.owner_id = owner", "where h.owner_id = any (workspaces)"),
    e("where p.owner_id = owner", "where p.owner_id = any (workspaces)")),
  "fluid_private.guard_project_storage_lifecycle()": edit(e("declare v_owner uuid:=auth.uid();", "declare v_owner uuid:=auth.uid(); v_workspaces uuid[]:=fluid_private.member_workspace_ids();"), e("=v_owner)", "=any(v_workspaces))", 3), { keep: "only tells whether a signed-in person made the request" }),

  // Shared write lanes: the person's verified session stays the person's; the data owner is the workspace.
  "public.issue_shared_account_request(text,text,jsonb)": workspace(
    e("owner uuid:=auth.uid(); sid uuid;", "owner uuid:=auth.uid(); workspace uuid; sid uuid;"),
    eOld(" if p_lane='identity' and not exists(select 1 from public.projects where id=(p_arguments->>0)::uuid and owner_id=owner)\n  or p_lane='home'", " -- The workspace the request acts in: an Identity request's brand's, when the person belongs\n -- to it; a Home request's is the person's first workspace (its id is theirs).\n workspace:=case when p_lane='identity' then (select owner_id from public.projects where id=(p_arguments->>0)::uuid and fluid_private.person_is_member(owner,owner_id))\n  when fluid_private.person_is_member(owner,owner) then owner end;\n if workspace is null\n  or p_lane='home'"),
    eNew(" if p_lane='identity' and not exists(select 1 from public.projects where id=(p_arguments->>0)::uuid and owner_id=owner)\n  or p_lane='home'", " -- The named workspace, which the person must belong to (and, for Identity, the brand's).\n workspace:=case when p_lane='identity' then (select owner_id from public.projects where id=(p_arguments->>0)::uuid and owner_id=p_workspace_id and fluid_private.person_is_member(owner,owner_id))\n  when fluid_private.person_is_member(owner,p_workspace_id) then p_workspace_id end;\n if workspace is null\n  or p_lane='home'"),
    e("where id=(p_arguments->>0)::uuid and owner_id=owner)\n then raise exception 'shared_http_scope_missing'", "where id=(p_arguments->>0)::uuid and owner_id=workspace)\n then raise exception 'shared_http_scope_missing'"),
    e("(select eligibility_epoch from fluid_private.shared_accounts where owner_id=owner),expires,false);", "(select eligibility_epoch from fluid_private.shared_accounts where owner_id=owner),expires,false,workspace);"),
    { generic: false, keep: "the person's verified session issues the request" }),
  "public.issue_shared_logo_request(text,jsonb)": edit(
    e("owner uuid:=auth.uid(); sid uuid;", "owner uuid:=auth.uid(); workspace uuid; sid uuid;"),
    e(" if not exists(select 1 from public.projects where id=(p_arguments->>0)::uuid and owner_id=owner)\n  or p_action='asset_readback'", " -- The workspace the request acts in: its brand's, when the person belongs to it.\n workspace:=(select owner_id from public.projects where id=(p_arguments->>0)::uuid and fluid_private.person_is_member(owner,owner_id));\n if workspace is null\n  or p_action='asset_readback'"),
    e("where id=(p_arguments->>1)::uuid and project_id=(p_arguments->>0)::uuid and owner_id=owner)", "where id=(p_arguments->>1)::uuid and project_id=(p_arguments->>0)::uuid and owner_id=workspace)"),
    e("(select eligibility_epoch from fluid_private.shared_accounts where owner_id=owner),expires,false);", "(select eligibility_epoch from fluid_private.shared_accounts where owner_id=owner),expires,false,workspace);"),
    { keep: "the person's verified session issues the request" }),
  "fluid_private.shared_http_redeem(text,text,text,jsonb)": edit(e("r.eligibility_epoch,r.expires_at);", "r.eligibility_epoch,r.expires_at,r.workspace_id);")),
  "fluid_private.shared_logo_http_redeem(text,text,text,jsonb)": edit(e("r.eligibility_epoch,r.expires_at);", "r.eligibility_epoch,r.expires_at,r.workspace_id);")),
  "fluid_private.shared_http_context_owner(text)": edit(e(" return c.owner_id;", " -- The data belongs to the workspace the request was issued for (the person's first workspace\n -- for requests issued before workspaces), which the person must still belong to.\n if not fluid_private.person_is_member(c.owner_id,coalesce(c.workspace_id,c.owner_id))\n then raise exception 'shared_http_context_required' using errcode='42501'; end if;\n return coalesce(c.workspace_id,c.owner_id);")),
  "fluid_private.shared_logo_http_context_owner(text)": edit(e(" return c.owner_id;", " -- The data belongs to the workspace the request was issued for (the person's first workspace\n -- for requests issued before workspaces), which the person must still belong to.\n if not fluid_private.person_is_member(c.owner_id,coalesce(c.workspace_id,c.owner_id))\n then raise exception 'shared_logo_http_context_required' using errcode='42501'; end if;\n return coalesce(c.workspace_id,c.owner_id);")),
  "public.execute_shared_home_request(text,text,jsonb,jsonb)": edit(
    e("result:=public.save_attached_home_project(p_arguments->0,p_arguments->>1);", "result:=public.save_attached_home_project(p_arguments->0,p_arguments->>1,fluid_private.shared_http_context_owner('home'));"),
    e("result:=public.read_attached_home_project_request((p_arguments->>0)::uuid);", "result:=public.read_attached_home_project_request((p_arguments->>0)::uuid,fluid_private.shared_http_context_owner('home'));")),
  "fluid_private.shared_identity_customer(uuid)": edit(
    e("declare o uuid:=auth.uid();c jsonb:=auth.jwt();sid uuid;", "declare o uuid:=auth.uid();c jsonb:=auth.jwt();sid uuid;w uuid;"),
    e(" if not exists(select 1 from public.projects where id=p_project and owner_id=o and deleted_at is null and deletion_requested_at is null)\n then raise exception 'shared_identity_project_missing' using errcode='P0002'; end if;\n return o;", " -- The person is verified above; the data is the brand's workspace, which they must belong to.\n select owner_id into w from public.projects where id=p_project and deleted_at is null and deletion_requested_at is null\n  and fluid_private.person_is_member(o,owner_id);\n if w is null\n then raise exception 'shared_identity_project_missing' using errcode='P0002'; end if;\n return w;"),
    { keep: "the person's verified session" }),
  // The Identity writer login checks that the claimed person belongs to the workspace it writes.
  "fluid_private.prepare_identity_transaction(uuid,jsonb,boolean)": edit(e("if pg_catalog.current_setting('request.jwt.claim.sub',true) is distinct from v_owner::text then", "if not fluid_private.is_member(v_owner) then")),
  "fluid_private.commit_identity_transaction(uuid,jsonb,jsonb)": edit(e("if pg_catalog.current_setting('request.jwt.claim.sub',true) is distinct from v_owner::text then", "if not fluid_private.is_member(v_owner) then")),

  // Account deletion: the person's lock before their first workspace's, and their name off other workspaces' runs and brands.
  "public.account_deletion_purge(uuid)": edit(
    e("  -- The same lock start_generation takes: no run can be admitted mid-purge.\n  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || p_owner::text, 0));", "  -- The same locks start_generation takes, in the same order (the person's, then their first\n  -- workspace's): no run can be admitted mid-purge, in any workspace.\n  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation_person:' || p_owner::text, 0));\n  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || p_owner::text, 0));"),
    e("  update public.workspaces set created_by = null where created_by = p_owner;", "  update public.workspaces set created_by = null where created_by = p_owner;\n  -- Workspaces, part 2: their name as who started a run or created a brand in a workspace\n  -- that stays. The brand lifecycle guard lets this purge clear it on a brand in the trash.\n  update public.generation_runs set requested_by = null where requested_by = p_owner;\n  update public.projects set created_by = null where created_by = p_owner;")),
};

// The membership helpers themselves (20261202100000_workspace_access.sql) use auth.uid().
export const helperFunctions = [
  "fluid_private.member_workspace_ids()",
  "fluid_private.is_member(uuid,boolean)",
  "fluid_private.require_member(uuid,boolean)",
  "fluid_private.first_workspace()",
  "fluid_private.member_project_owner(uuid)",
  "fluid_private.member_asset_owner(uuid)",
  "fluid_private.member_job_owner(uuid)",
  "fluid_private.member_run_owner(uuid)",
];

// Tables whose owner_id names the workspace that owns the row.
export const workspaceTables = [
  // Retired worker records tied to a brand (project_id; composite key into public.jobs).
  "fluid_private.api_text_dispatches",
  "public.asset_heads",
  "public.asset_selection_receipts",
  "public.asset_selections",
  "public.asset_usages",
  "public.asset_versions",
  "public.assets",
  "public.credit_accounts",
  "public.credit_entries",
  "public.generation_outputs",
  "public.generation_runs",
  "public.home_attachment_project_requests",
  "public.home_attachments",
  "public.idea_revisions",
  "public.ideas",
  "public.identity_batches",
  "public.identity_component_changes",
  "public.identity_generated_roots",
  "public.identity_input_snapshots",
  "public.identity_preferences",
  "public.identity_reference_heads",
  "public.identity_reference_reactions",
  "public.identity_reference_snapshots",
  "public.identity_references",
  "public.identity_selections",
  "public.identity_sessions",
  "public.identity_system_files",
  "public.identity_system_versions",
  "public.job_steps",
  "public.jobs",
  "public.logo_approvals",
  "public.logo_asset_publications",
  "public.logo_concept_attempts",
  "public.logo_concept_batches",
  "public.logo_concept_slots",
  "public.logo_cost_quotes",
  "public.logo_direction_font_checks",
  "public.logo_direction_inputs",
  "public.logo_direction_publications",
  "public.logo_direction_records",
  "public.logo_export_inputs",
  "public.logo_export_manifests",
  "public.logo_export_publications",
  "public.logo_font_records",
  "public.logo_input_receipts",
  "public.logo_input_rejections",
  "public.logo_input_requests",
  "public.logo_input_rights",
  "public.logo_operation_rejections",
  "public.logo_operation_requests",
  "public.logo_provider_responses",
  "public.logo_raster_refinements",
  "public.logo_raster_results",
  "public.logo_reference_snapshots",
  "public.logo_reference_sources",
  "public.logo_stage_heads",
  "public.logo_stage_revisions",
  "public.logo_variant_reviews",
  "public.logo_variant_sets",
  "public.logo_vector_edit_cancellations",
  "public.logo_vector_revisions",
  "public.logo_workspace_requests",
  "public.logo_workspaces",
  "public.name_candidates",
  "public.name_retention",
  "public.name_selections",
  "public.name_transforms",
  "public.naming_batch_results",
  "public.naming_batches",
  "public.naming_preferences",
  "public.naming_sessions",
  "public.project_inspiration_choices",
  "public.project_inspiration_heads",
  "public.project_revisions",
  "public.project_screening_records",
  "public.project_visual_directions",
  "public.projects",
  "public.standalone_name_jobs",
  "public.subscription_job_partials",
  "public.usage_accounts",
  "public.usage_reservations",
  "fluid_private.billing_customers",
  "fluid_private.billing_invoice_grants",
  "fluid_private.billing_subscriptions",
  "fluid_private.identity_system_applications",
  "fluid_private.local_prototype_jobs",
  "fluid_private.logo_local_jobs",
  "fluid_private.logo_vector_publications",
  "fluid_private.naming_rounds",
  "fluid_private.project_create_requests",
  "fluid_private.shared_identity_admissions",
  "fluid_private.shared_identity_reference_requests",
  "fluid_private.shared_identity_rejected_intents",
  "fluid_private.shared_identity_requests",
  "fluid_private.shared_job_admissions",
  "fluid_private.shared_worker_executions",
];

// Tables whose owner_id (or auth_user_id) names a person, with why.
export const personTables = {
  "public.account_profiles": "the person's profile",
  "fluid_private.account_export_requests": "data downloads are limited per person",
  "fluid_private.shared_accounts": "a person's eligibility for the shared write lanes",
  "fluid_private.shared_http_requests":
    "a person's verified session delegating one request (workspace_id names the workspace)",
  "fluid_private.shared_http_contexts": "the same, inside the transaction that redeemed it",
  "fluid_private.shared_logo_http_requests":
    "a person's verified session delegating one Logo request (workspace_id names the workspace)",
  "fluid_private.shared_logo_http_contexts": "the same, inside the transaction that redeemed it",
  "fluid_private.shared_service_actors": "service sign-in accounts",
  "fluid_private.identity_web_principals": "a login bound to a person (legacy Identity writer)",
  "fluid_private.home_attachment_principals": "a login bound to a person (legacy Home writer)",
  "fluid_private.logo_asset_web_principals": "a login bound to a person (legacy Logo writer)",
  "fluid_private.api_text_worker_principals": "retired worker principal (references auth.users)",
  "fluid_private.api_text_gateway_context": "retired worker session context",
  "fluid_private.local_prototype_strategy_capabilities": "retired worker principal (references auth.users)",
  "fluid_private.logo_runtime_policies": "retired worker principal (references auth.users)",
  "fluid_private.logo_storage_principals": "retired worker principal (references auth.users)",
  "fluid_private.logo_generative_storage_grants": "retired worker principal (auth_user_id)",
  "fluid_private.logo_worker_principals": "retired worker principal (references auth.users)",
  "fluid_private.logo_worker_readiness": "retired worker principal (references auth.users)",
  "fluid_private.strategy_billing_routes": "retired worker principal (references auth.users)",
  "fluid_private.subscription_registrations": "retired worker principal (references auth.users)",
  "fluid_private.subscription_runtime_policy": "retired worker principal (references auth.users)",
  "fluid_private.subscription_worker_principals": "retired worker principal (references auth.users)",
};

// Policies that keep auth.uid(): the person's profile, and the uploader of a Storage object
// (storage.objects.owner_id, set by Storage from the JWT).
export const personPolicies = {
  "public.account_profiles profile_owner_insert": "the person's profile",
  "public.account_profiles profile_owner_read": "the person's profile",
  "public.account_profiles profile_owner_update": "the person's profile",
  "storage.objects fluid_asset_insert":
    "the uploader (storage.objects.owner_id); the version's workspace is checked by membership",
  "storage.objects fluid_owner_staging_insert":
    "the uploader; the path's workspace is checked by owner_staging_object_allowed",
  "storage.objects fluid_owner_staging_read":
    "the uploader; the path's workspace is checked by owner_staging_object_allowed",
};
