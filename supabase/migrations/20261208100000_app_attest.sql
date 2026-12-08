-- Apple App Attest for the iPhone app (docs/iphone-app-access.md, "Bot check").
--
-- The iPhone app can't pass BotID, so a signed-in app request skips it on the routes that start AI work.
-- App Attest replaces that skip: the app proves once, with a key Apple certifies on the device, that it is
-- the genuine Embel app, then signs each AI request with that key. This migration keeps the server's side:
--
-- 1. One-time challenges: random text the server hands an account before the app attests a new key. Each is
--    used once and lasts five minutes.
-- 2. Attested keys: the public key Apple certified, the account it belongs to and the highest counter the
--    key has signed. An assertion is accepted only with a higher counter, so a recorded request can't be
--    sent again.
--
-- Every function is server-only (service_role): the server checks Apple's certificates and signatures
-- itself, so letting a signed-in person write a key directly would skip the check.
-- Additive: no existing object changes. Apply before or after the matching web release; until the release
-- sets EMBEL_APP_ATTEST, nothing calls these functions.
begin;

create table fluid_private.app_attest_challenges (
  challenge text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  used_at timestamptz,
  constraint app_attest_challenges_challenge_check check (challenge ~ '^[A-Za-z0-9_-]{43}$')
);
create index app_attest_challenges_user_idx on fluid_private.app_attest_challenges (user_id, created_at);
alter table fluid_private.app_attest_challenges enable row level security;
revoke all on fluid_private.app_attest_challenges from public, anon, authenticated, service_role;

create table fluid_private.app_attest_keys (
  key_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  public_key text not null,
  environment text not null,
  app_id text not null,
  counter bigint not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  constraint app_attest_keys_key_id_check check (key_id ~ '^[A-Za-z0-9+/]{43}=$'),
  constraint app_attest_keys_public_key_check check (
    public_key like '-----BEGIN PUBLIC KEY-----%' and length(public_key) between 100 and 400),
  constraint app_attest_keys_environment_check check (environment in ('production', 'development')),
  constraint app_attest_keys_app_id_check check (app_id ~ '^[A-Z0-9]{10}\.[A-Za-z0-9.-]{1,200}$'),
  constraint app_attest_keys_counter_check check (counter >= 0 and counter <= 4294967295)
);
create index app_attest_keys_user_idx on fluid_private.app_attest_keys (user_id);
alter table fluid_private.app_attest_keys enable row level security;
revoke all on fluid_private.app_attest_keys from public, anon, authenticated, service_role;

-- Saves a new challenge for an account. At most 20 in an hour per account, which is plenty for a person
-- reinstalling the app on a few phones. Also drops the account's spent and expired ones.
create function public.app_attest_issue_challenge(p_user uuid, p_challenge text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare expires timestamptz := clock_timestamp() + interval '5 minutes';
begin
  if p_user is null or p_challenge is null or p_challenge !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended('app_attest_challenge:' || p_user::text, 0));
  delete from fluid_private.app_attest_challenges c
   where c.user_id = p_user and c.expires_at < clock_timestamp() - interval '1 hour';
  if (select count(*) from fluid_private.app_attest_challenges c
       where c.user_id = p_user and c.created_at > clock_timestamp() - interval '1 hour') >= 20 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  insert into fluid_private.app_attest_challenges (challenge, user_id, expires_at) values (p_challenge, p_user, expires);
  return expires;
end $$;

-- Spends the challenge and saves the key the server has just verified against it, in one step. Refuses
-- an unknown, expired, spent or foreign challenge (challenge_invalid) and a key that is already known
-- (key_exists), whoever it belongs to: Apple certifies each key once, so a second registration is a replay.
create function public.app_attest_register_key(
  p_user uuid, p_challenge text, p_key_id text, p_public_key text, p_environment text, p_app_id text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_challenge is null or p_key_id is null or p_public_key is null
     or p_environment is null or p_app_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update fluid_private.app_attest_challenges c set used_at = clock_timestamp()
   where c.challenge = p_challenge and c.user_id = p_user and c.used_at is null and c.expires_at > clock_timestamp();
  if not found then raise exception 'challenge_invalid' using errcode = 'P0001'; end if;
  if exists (select 1 from fluid_private.app_attest_keys k where k.key_id = p_key_id) then
    raise exception 'key_exists' using errcode = 'P0001';
  end if;
  insert into fluid_private.app_attest_keys (key_id, user_id, public_key, environment, app_id)
    values (p_key_id, p_user, p_public_key, p_environment, p_app_id);
end $$;

-- The key an assertion names, when it belongs to this account and is not revoked; null otherwise.
create function public.app_attest_key(p_user uuid, p_key_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('publicKey', k.public_key, 'counter', k.counter, 'environment', k.environment)
    from fluid_private.app_attest_keys k
   where k.key_id = p_key_id and k.user_id = p_user and k.revoked_at is null;
$$;

-- Records the counter of an assertion the server has just verified. False when the key is gone or revoked,
-- or when the counter is not above the stored one (a replay, or two requests racing with the same value).
create function public.app_attest_record_counter(p_user uuid, p_key_id text, p_counter bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_counter is null or p_counter < 1 or p_counter > 4294967295 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update fluid_private.app_attest_keys k set counter = p_counter, last_used_at = clock_timestamp()
   where k.key_id = p_key_id and k.user_id = p_user and k.revoked_at is null and k.counter < p_counter;
  return found;
end $$;

revoke all on function public.app_attest_issue_challenge(uuid, text),
  public.app_attest_register_key(uuid, text, text, text, text, text),
  public.app_attest_key(uuid, text),
  public.app_attest_record_counter(uuid, text, bigint)
  from public, anon, authenticated;
grant execute on function public.app_attest_issue_challenge(uuid, text),
  public.app_attest_register_key(uuid, text, text, text, text, text),
  public.app_attest_key(uuid, text),
  public.app_attest_record_counter(uuid, text, bigint)
  to service_role;

commit;
