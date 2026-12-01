-- Workspaces, part 2 (docs/workspaces.md): the Data API entry point that creates a brand
-- with a request key, for a named workspace.
--
-- public.create_project_with_request is the SQL wrapper the web server calls to create a
-- brand; it forwards to fluid_private.create_project_with_request. The generated migration
-- (20261202100100_workspace_access_functions.sql) gave the private function an overload
-- with p_workspace_id; this is the matching public overload, written the same way as the
-- existing wrapper (SECURITY INVOKER, executable by authenticated). The existing wrapper
-- keeps creating brands in the caller's first workspace. Nothing calls the new one until
-- the server switches to it (part 3).
--
-- Rollback: drop function public.create_project_with_request(uuid, text, text, jsonb, text, uuid);

begin;

create function public.create_project_with_request(p_request_key uuid, p_scope text, p_title text, p_context jsonb,
  p_input_hash text, p_workspace_id uuid)
returns table(id uuid, owner_id uuid, scope text, title text, current_revision integer, created_at timestamp with time zone, context jsonb)
language sql set search_path = ''
begin atomic
  select r.id, r.owner_id, r.scope, r.title, r.current_revision, r.created_at, r.context
    from fluid_private.create_project_with_request(p_request_key, p_scope, p_title, p_context, p_input_hash, p_workspace_id) r;
end;
revoke all on function public.create_project_with_request(uuid, text, text, jsonb, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_project_with_request(uuid, text, text, jsonb, text, uuid) to authenticated;

commit;
