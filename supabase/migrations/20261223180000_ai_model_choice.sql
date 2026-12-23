-- People choose the AI model that answers their brand conversation and name ideas
-- (docs/ai-models.md). Embel's own default needs no row here: a run without input.model is
-- exactly what it was before.
--
--   1. fluid_private.generation_models: the models people can choose. credit_multiplier multiplies
--      a kind's credits; enabled is the switch for one model. Every model starts switched OFF, so
--      this migration changes nothing people see. Turn one on by hand once its provider answers:
--        update fluid_private.generation_models set enabled = true where id = 'claude-sonnet-5-6';
--   2. generation_kinds.model_choice: the kinds where a model can be chosen (Strategy and Naming).
--   3. public.start_generation: a run whose input names a model is admitted only while that model is
--      on (model_unavailable) and is charged credits x credit_multiplier. Nothing else changes.
--   4. public.get_generation_catalog: also lists the models with their multiplier and switch.
--   5. fluid_private.engine_save_names: accepts the reply ids of other providers than OpenAI.
--
-- Release: apply this before the app that offers the choice. The app before it ignores all of it.
--
-- Rollback: switch every model off (update fluid_private.generation_models set enabled = false).
-- To remove it entirely, restore start_generation from 20261202100000_workspace_access.sql and
-- get_generation_catalog and engine_save_names from 20261110190000_baseline.sql, then drop
-- generation_kinds.model_choice and fluid_private.generation_models.

begin;

-- 1. The models people can choose -----------------------------------------------------------

create table fluid_private.generation_models (
  id text primary key constraint generation_models_id_check check (id ~ '^[a-z0-9][a-z0-9.-]{0,63}$'),
  credit_multiplier integer not null constraint generation_models_multiplier_check check (credit_multiplier between 1 and 20),
  enabled boolean not null default false
);
alter table fluid_private.generation_models enable row level security;
revoke all on table fluid_private.generation_models from public, anon, authenticated, service_role;

-- Haiku and Sonnet cost no more than Embel's default model; Opus costs about twice as much.
insert into fluid_private.generation_models (id, credit_multiplier) values
  ('claude-haiku-5-5', 1),
  ('claude-sonnet-5-6', 1),
  ('claude-opus-5-6', 2);

-- 2. Where a model can be chosen -------------------------------------------------------------

alter table fluid_private.generation_kinds add column model_choice boolean not null default false;
update fluid_private.generation_kinds set model_choice = true where kind like 'strategy.%' or kind = 'naming.generate';

-- 3. Admission: the body of 20261202100000_workspace_access.sql with the part marked "Added",
--    and price in place of k.credits.

create or replace function public.start_generation(p_project_id uuid, p_kind text, p_idempotency_key text, p_input jsonb default '{}'::jsonb)
returns public.generation_runs
language plpgsql security definer set search_path = '' as $_$
declare me uuid := auth.uid(); o uuid; k fluid_private.generation_kinds; r public.generation_runs; s fluid_private.engine_settings;
  today integer; spent bigint; spent_free bigint; a public.credit_accounts; m fluid_private.generation_models; price integer;
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_project_id is null or p_kind is null or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
     or p_input is null or jsonb_typeof(p_input) <> 'object' or pg_column_size(p_input) > 65536 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- The person's admissions are serialized first (daily limits), then the
  -- workspace's (balances, one run per brand), so neither can race.
  perform pg_advisory_xact_lock(hashtextextended('embel_generation_person:' || me::text, 0));
  o := coalesce(fluid_private.member_project_owner(p_project_id), fluid_private.first_workspace());
  if o is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended('embel_generation:' || o::text, 0));
  select * into r from public.generation_runs where owner_id = o and idempotency_key = p_idempotency_key;
  if found then
    if r.project_id <> p_project_id or r.kind <> p_kind then raise exception 'idempotency_conflict' using errcode = '23505'; end if;
    return r;
  end if;
  if not exists (select 1 from public.projects where id = p_project_id and owner_id = o and deleted_at is null and deletion_requested_at is null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into k from fluid_private.generation_kinds where kind = p_kind;
  if not found or not k.enabled then raise exception 'generation_unavailable' using errcode = '55000'; end if;
  -- Added: a chosen model must be on, and sets the price. Without one, the price is the kind's own.
  -- The price is read from the same input the workflow runs, so a run can't be bought as one model and run as another.
  price := k.credits;
  if k.model_choice and p_input ? 'model' then
    select * into m from fluid_private.generation_models where id = p_input->>'model';
    if not found or not m.enabled then raise exception 'model_unavailable' using errcode = 'PT409'; end if;
    price := k.credits * m.credit_multiplier;
  end if;
  select * into strict s from fluid_private.engine_settings where id;
  if s.paused then raise exception 'generation_paused' using errcode = '55000'; end if;
  perform fluid_private.expire_overdue_generation_runs(o);
  if exists (select 1 from public.generation_runs where project_id = p_project_id and kind = p_kind and status in ('queued', 'running')) then
    raise exception 'generation_active' using errcode = 'PT409';
  end if;
  -- The person's runs of this kind in the past day, in every workspace. Runs from
  -- before workspaces have no requested_by; they were all the account's own, in its first
  -- workspace (owner_id = the person's id), and age out of this count a day after release.
  select (select count(*) from public.generation_runs g
           where g.requested_by = me and g.kind = p_kind and g.created_at > now() - interval '1 day')
       + (select count(*) from public.generation_runs g
           where g.requested_by is null and g.owner_id = me and g.kind = p_kind and g.created_at > now() - interval '1 day')
    into today;
  if today >= k.max_per_day then raise exception 'daily_limit' using errcode = 'PT429'; end if;
  -- Spend of the past day, including accounts deleted since (their outputs are gone,
  -- the purge kept each run's cost in deleted_account_usage).
  select coalesce((select sum(o2.cost_microusd) from public.generation_outputs o2 where o2.created_at > now() - interval '1 day'), 0)
       + coalesce((select sum(d.cost_microusd) from fluid_private.deleted_account_usage d
                    where d.source = 'generation_run' and d.occurred_at > now() - interval '1 day'), 0)
    into spent;
  if spent >= s.global_daily_cost_cap_microusd then
    raise exception 'generation_paused' using errcode = '55000', detail = 'cost_cap';
  end if;
  a := fluid_private.ensure_credit_period(o);
  if a.plan_id = 'free' then
    -- What accounts without a paid plan spent in the past day. Deleted accounts count here:
    -- their plan is no longer known, and sign up, spend, delete is a Free pattern.
    select coalesce((select sum(o2.cost_microusd) from public.generation_outputs o2
                      where o2.created_at > now() - interval '1 day'
                        and not exists (select 1 from public.credit_accounts ca
                                         where ca.owner_id = o2.owner_id and ca.plan_id <> 'free')), 0)
         + coalesce((select sum(d.cost_microusd) from fluid_private.deleted_account_usage d
                      where d.source = 'generation_run' and d.occurred_at > now() - interval '1 day'), 0)
      into spent_free;
    if spent_free >= s.free_daily_cost_cap_microusd then
      raise exception 'generation_paused' using errcode = '55000', detail = 'free_cost_cap';
    end if;
  end if;
  if price > 0 and fluid_private.credit_balance(o) < price then
    raise exception 'insufficient_credits' using errcode = 'PT402';
  end if;
  -- The run records who started it.
  insert into public.generation_runs (owner_id, requested_by, project_id, kind, idempotency_key, input, credits)
    values (o, me, p_project_id, p_kind, p_idempotency_key, p_input, price) returning * into r;
  if price > 0 then
    insert into public.credit_entries (owner_id, delta, kind, run_id) values (o, -price, 'charge', r.id);
  end if;
  return r;
end $_$;
revoke all on function public.start_generation(uuid, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.start_generation(uuid, text, text, jsonb) to authenticated;

-- 4. The catalog also lists the models --------------------------------------------------------

create or replace function public.get_generation_catalog() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  return jsonb_build_object(
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'monthlyCredits', p.monthly_credits) order by p.monthly_credits)
                         from fluid_private.plans p where p.active), '[]'::jsonb),
    'kinds', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'credits', k.credits, 'enabled', k.enabled) order by k.kind)
                         from fluid_private.generation_kinds k), '[]'::jsonb),
    'models', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'creditMultiplier', m.credit_multiplier, 'enabled', m.enabled) order by m.id)
                         from fluid_private.generation_models m), '[]'::jsonb));
end $$;
revoke all on function public.get_generation_catalog() from public, anon, authenticated, service_role;
grant execute on function public.get_generation_catalog() to authenticated;

-- 5. Name saves accept any provider's reply id: the body of 20261110190000_baseline.sql with a
--    wider id check ("resp_..." from OpenAI, "msg_..." from Anthropic).

create or replace function fluid_private.engine_save_names(p_run_id uuid, p_key text, p_output jsonb, p_response_id text, p_cost bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare r public.generation_runs; total integer; inserted jsonb := '[]'::jsonb; item jsonb; v_id uuid; v_identity text; v_revision integer; v_basis jsonb;
begin
  -- The row lock serializes saves of one run, so the 100-name cap and duplicate checks hold.
  select * into r from public.generation_runs where id = p_run_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.kind <> 'naming.generate' or p_key is null or p_key !~ '^round\.[1-3]\.[1-9]$'
     or jsonb_typeof(p_output) is distinct from 'object' or jsonb_typeof(p_output->'names') is distinct from 'array'
     or jsonb_array_length(p_output->'names') > 100 or length(coalesce(p_output->>'model', '')) not between 1 and 150
     or p_response_id is null or p_response_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,199}$' or pg_column_size(p_output) > 262144 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if r.status <> 'running' then raise exception 'run_not_running' using errcode = '55000'; end if;
  select count(*) into total from public.name_candidates c
   where c.project_id = r.project_id and c.owner_id = r.owner_id and c.batch_id is null and c.origin->>'runId' = r.id::text;
  insert into public.generation_outputs (run_id, owner_id, output_key, output, provider_response_id, cost_microusd)
    values (r.id, r.owner_id, p_key, p_output, p_response_id, greatest(coalesce(p_cost, 0), 0))
    on conflict (run_id, output_key) do nothing;
  if not found then
    return jsonb_build_object('saved', false, 'savedCount', least(total, 100), 'inserted', coalesce((select jsonb_agg(c.identity_key order by c.created_at, c.id)
      from public.name_candidates c where c.project_id = r.project_id and c.owner_id = r.owner_id and c.batch_id is null
       and c.origin->>'runId' = r.id::text and c.origin->>'outputKey' = p_key), '[]'::jsonb));
  end if;
  v_revision := case when jsonb_typeof(r.input->'revision') = 'number' then (r.input->>'revision')::integer end;
  v_basis := r.input #> '{brief,strategyBasis}';
  if v_revision is null or jsonb_typeof(v_basis) is distinct from 'object' then raise exception 'invalid_run_input' using errcode = '22023'; end if;
  for item in select value from jsonb_array_elements(p_output->'names') loop
    if jsonb_typeof(item) is distinct from 'object'
       or (select array_agg(k order by k) from jsonb_object_keys(item) k) is distinct from array['identityKey', 'primaryApproach', 'rationale', 'value']
       or jsonb_typeof(item->'value') is distinct from 'string' or length(item->>'value') not between 1 and 160 or btrim(item->>'value') = ''
       or jsonb_typeof(item->'rationale') is distinct from 'string' or length(item->>'rationale') not between 1 and 600
       or jsonb_typeof(item->'identityKey') is distinct from 'string' or length(item->>'identityKey') not between 1 and 320
       or coalesce(item->>'primaryApproach', '') not in ('real_words', 'compounds', 'blends', 'invented', 'modified', 'phrases', 'initials',
         'other_languages', 'classical_roots', 'people_places', 'stories_culture') then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    exit when total >= 100;
    v_identity := item->>'identityKey';
    continue when exists (select 1 from public.name_candidates where project_id = r.project_id and identity_key = v_identity);
    v_id := gen_random_uuid();
    -- clock_timestamp keeps the feed in the order the AI proposed the names.
    insert into public.name_candidates (id, owner_id, project_id, value, identity_key, context_revision, strategy_basis, origin, rationale, caution, created_at)
    values (v_id, r.owner_id, r.project_id, item->>'value', v_identity, v_revision, v_basis,
      jsonb_build_object('kind', 'brainstorm', 'version', 2, 'profile', 'brainstorm_v1', 'ownerId', r.owner_id, 'projectId', r.project_id,
        'candidateId', v_id, 'contextRevision', v_revision, 'value', item->>'value', 'runId', r.id, 'outputKey', p_key,
        'responseId', p_response_id, 'model', p_output->>'model', 'primaryApproach', item->>'primaryApproach', 'generatedAt', clock_timestamp()),
      item->>'rationale', 'Unchecked brainstorm. Research and screening are needed before use.', clock_timestamp());
    inserted := inserted || to_jsonb(v_identity);
    total := total + 1;
  end loop;
  return jsonb_build_object('saved', true, 'inserted', inserted, 'savedCount', total);
end $_$;
revoke all on function fluid_private.engine_save_names(uuid, text, jsonb, text, bigint) from public, anon, authenticated, service_role;
grant execute on function fluid_private.engine_save_names(uuid, text, jsonb, text, bigint) to embel_engine;

commit;
