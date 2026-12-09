-- The brand conversation's AI-chat behaviour (docs/chat-feedback.md): Embel's live thoughts and
-- thumbs up or down on its replies.
--
--   0. fluid_private.engine_save_thoughts (engine login only): saves a Strategy run's thoughts
--      (summaries of the model's reasoning, output "thoughts.<attempt>") and replaces them as
--      more stream in, while the run works. No cost: their tokens are in the reply's usage.
--   1. public.reply_feedback: one row per person and reply. A reply is a guided-interview turn
--      (its id is in the project's saved conversation). owner_id is the brand's workspace and
--      project_id the brand, so moving a brand to another workspace re-keys the rows with it
--      (fluid_private.brand_move_tables finds every table with both columns), and deleting the
--      brand or the workspace removes them. Deleting an account removes that person's ratings.
--   2. Row-level security: each person reads only their own ratings, on brands of a workspace
--      they belong to. Nobody writes the table directly.
--   3. public.set_reply_feedback (the person's own login): rate a reply up or down, or clear the
--      rating with null. Private by default with an explicit grant.
--
-- The ratings are product feedback for Embel's team (read them with the database's owner login);
-- they never change a brand or a run.
--
-- Rollback: drop function public.set_reply_feedback(uuid, uuid, text), table public.reply_feedback
-- and function fluid_private.engine_save_thoughts(uuid, text, jsonb). Saved "thoughts.N" outputs
-- may stay: nothing but the conversation reads them.

begin;

create function fluid_private.engine_save_thoughts(p_run_id uuid, p_key text, p_output jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r public.generation_runs;
begin
  if p_key is null or p_key !~ '^thoughts\.[1-9][0-9]?$'
     or pg_catalog.jsonb_typeof(p_output) is distinct from 'object'
     or p_output -> 'version' is distinct from '1'::jsonb
     or pg_catalog.jsonb_typeof(p_output -> 'parts') is distinct from 'array'
     or pg_catalog.octet_length(p_output::text) > 65536 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into r from public.generation_runs where id = p_run_id;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.status <> 'running' then raise exception 'run_not_running' using errcode = '55000'; end if;
  if r.kind not like 'strategy.%' then raise exception 'invalid_input' using errcode = '22023'; end if;
  insert into public.generation_outputs (run_id, owner_id, output_key, output, provider_response_id, cost_microusd)
    values (r.id, r.owner_id, p_key, p_output, null, 0)
    on conflict (run_id, output_key) do update set output = excluded.output;
  return true;
end $$;
revoke all on function fluid_private.engine_save_thoughts(uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function fluid_private.engine_save_thoughts(uuid, text, jsonb) to embel_engine;

create table public.reply_feedback (
  owner_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  turn_id uuid not null,
  person_id uuid not null references auth.users (id) on delete cascade,
  rating text not null constraint reply_feedback_rating_check check (rating in ('up', 'down')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, turn_id, person_id)
);
create index reply_feedback_owner on public.reply_feedback (owner_id);
create index reply_feedback_person on public.reply_feedback (person_id);
alter table public.reply_feedback enable row level security;
alter table public.reply_feedback force row level security;
revoke all on table public.reply_feedback from public, anon, authenticated, service_role;
grant select on table public.reply_feedback to authenticated;
create policy reply_feedback_own_read on public.reply_feedback for select to authenticated
  using (person_id = (select auth.uid()) and owner_id = any ((select fluid_private.member_workspace_ids())::uuid[]));

-- Rates one reply of a brand in a workspace the person belongs to. p_rating 'up' or 'down'
-- saves the rating (a second call changes it); null clears it. The turn must be one of the
-- brand's saved conversation turns. Returns the rating now saved.
create function public.set_reply_feedback(p_project_id uuid, p_turn_id uuid, p_rating text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  p public.projects;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_project_id is null or p_turn_id is null or (p_rating is not null and p_rating not in ('up', 'down')) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into p from public.projects where id = p_project_id;
  if not found or p.deleted_at is not null or p.deletion_requested_at is not null or not fluid_private.is_member(p.owner_id) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1
      from public.project_revisions r,
           pg_catalog.jsonb_array_elements(coalesce(r.context #> '{intake,guidedInterview,turns}', '[]'::jsonb)) t
     where r.project_id = p.id and r.revision = p.current_revision and t ->> 'id' = p_turn_id::text
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_rating is null then
    delete from public.reply_feedback where project_id = p.id and turn_id = p_turn_id and person_id = auth.uid();
    return null;
  end if;
  insert into public.reply_feedback (owner_id, project_id, turn_id, person_id, rating)
    values (p.owner_id, p.id, p_turn_id, auth.uid(), p_rating)
    on conflict (project_id, turn_id, person_id) do update set rating = excluded.rating, updated_at = now();
  return p_rating;
end $$;
revoke all on function public.set_reply_feedback(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_reply_feedback(uuid, uuid, text) to authenticated;

commit;
