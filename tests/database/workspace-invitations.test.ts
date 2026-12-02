import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createTestDatabase,
  fixtureAuthOrigin,
  OWNER_A,
  OWNER_B,
  resetFixture,
  sessionIdFor,
  type TestDatabase,
} from "./local-supabase";

// Workspaces, part 5 (supabase/migrations/20261202130000_workspace_invitations.sql,
// docs/workspace-invitations.md): members and invitations. A shared workspace W with a RANDOM id is
// owned by A; C is a member; B belongs to nothing of W; D, E and F are people being invited. Every call
// runs as the authenticated role with a synthetic verified session, inside a transaction that is rolled
// back unless the test keeps it. Synthetic addresses only. PGlite only (one connection: the race for the
// last place is shown through the lock every change holds until it commits).

const A = OWNER_A,
  B = OWNER_B;
let C: string, D: string, E: string, F: string, W: string;
const email = (person: string) =>
  ({ [A]: "ada@example.test", [B]: "bob@example.test" })[person] ?? `${person.slice(0, 8)}@example.test`;
type Outcome = { ok: true; rows: Record<string, unknown>[] } | { ok: false; code?: string; message: string };

const token = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

describe("workspace members and invitations", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  }, 180_000);
  afterAll(async () => db?.close());

  const claimsFor = (person: string) => ({
    sub: person,
    role: "authenticated",
    aud: "authenticated",
    iss: `${fixtureAuthOrigin}/auth/v1`,
    is_anonymous: false,
    session_id: sessionIdFor(person),
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  /** One statement as a person (or as anon/service_role with person null). keep: commit; else roll back. */
  async function as(
    person: string | null,
    sql: string,
    params: unknown[] = [],
    keep = true,
    role: "authenticated" | "anon" | "service_role" = "authenticated",
  ): Promise<Outcome> {
    await db.exec("begin");
    let outcome: Outcome;
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)", [
        person ?? "",
        person ? JSON.stringify(claimsFor(person)) : "",
      ]);
      await db.exec(`set local role ${role}`);
      outcome = { ok: true, rows: (await db.query<Record<string, unknown>>(sql, params)).rows };
    } catch (error) {
      const failure = error as { code?: string; message: string };
      outcome = { ok: false, code: failure.code, message: failure.message };
    }
    await db.exec(outcome.ok && keep ? "commit" : "rollback");
    return outcome;
  }
  async function value<T = Record<string, unknown>>(person: string | null, sql: string, params: unknown[] = []) {
    const outcome = await as(person, sql, params);
    if (!outcome.ok) throw new Error(`${person} ${sql}: ${outcome.code} ${outcome.message}`);
    return outcome.rows[0]!.v as T;
  }
  async function refusal(person: string | null, sql: string, params: unknown[] = [], role?: "anon" | "service_role") {
    const outcome = await as(person, sql, params, false, role);
    if (outcome.ok) throw new Error(`Expected ${sql} to fail for ${person}`);
    return outcome.message;
  }

  async function addPerson(id: string, confirmed = true) {
    await db.query("insert into auth.users(id, email, email_confirmed_at) values ($1, $2, $3)", [
      id,
      email(id),
      confirmed ? new Date().toISOString() : null,
    ]);
    await db.query("insert into auth.sessions(id, user_id) values ($1, $2)", [sessionIdFor(id), id]);
  }
  const plan = (id: "free" | "pro" | "studio") =>
    db.query(
      `insert into public.credit_accounts (owner_id, plan_id, period_start, period_end)
       values ($1, $2, now() - interval '1 day', now() + interval '29 days')
       on conflict (owner_id) do update set plan_id = excluded.plan_id`,
      [W, id],
    );
  const members = async () =>
    (
      await db.query<{ user_id: string; role: string }>(
        "select user_id, role from public.workspace_members where workspace_id = $1 order by role, user_id",
        [W],
      )
    ).rows;
  const isMember = async (person: string) => (await members()).some((row) => row.user_id === person);

  const invite = (address: string, secret = token(), by = A) =>
    as(by, "select public.invite_workspace_member($1, $2, $3) as v", [W, address, hash(secret)]);
  async function invited(address: string, by = A) {
    const secret = token();
    const outcome = await invite(address, secret, by);
    if (!outcome.ok) throw new Error(`invite ${address}: ${outcome.message}`);
    return { secret, row: outcome.rows[0]!.v as Record<string, unknown> };
  }
  async function link(by = A) {
    const secret = token();
    await value(by, "select public.create_workspace_invite_link($1, $2) as v", [W, hash(secret)]);
    return secret;
  }
  const accept = (person: string, secret: string) =>
    as(person, "select public.accept_workspace_invitation($1) as v", [hash(secret)]);
  const accepted = async (person: string, secret: string) => {
    const outcome = await accept(person, secret);
    if (!outcome.ok) throw new Error(`accept for ${person}: ${outcome.message}`);
    return outcome.rows[0]!.v as { workspace_id: string; workspace_name: string; already_member: boolean };
  };
  const acceptRefusal = async (person: string, secret: string) => {
    const outcome = await accept(person, secret);
    if (outcome.ok) throw new Error(`Expected accept by ${person} to fail`);
    return outcome.message;
  };
  type Members = {
    workspace: { id: string; name: string };
    seats: { members: number; pending: number; limit: number };
    members: { userId: string; name: string | null; email: string | null; role: string }[];
  };
  type Owned = { invitations: { email: string; expired: boolean }[]; link: { id: string; expired: boolean } | null };
  /** What the Members section shows a person: the member list, and the invitations when they own the workspace. */
  const overview = async (person: string) => {
    const list = await value<Members>(person, "select public.list_workspace_members($1) as v", [W]);
    const owned = await as(person, "select public.list_workspace_invitations($1) as v", [W]);
    const invitations = owned.ok ? (owned.rows[0]!.v as Owned) : null;
    return {
      ...list,
      workspace: { ...list.workspace, role: list.members.find((member) => member.userId === person)?.role },
      invitations: invitations?.invitations ?? null,
      link: invitations?.link ?? null,
    };
  };
  const preview = (secret: string) =>
    value<Record<string, unknown>>(null, "select public.workspace_invitation_preview($1) as v", [hash(secret)]).catch(
      () => null,
    );
  async function previewAsServer(secret: string) {
    const outcome = await as(
      null,
      "select public.workspace_invitation_preview($1) as v",
      [hash(secret)],
      true,
      "service_role",
    );
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.rows[0]!.v as Record<string, unknown>;
  }

  beforeEach(async () => {
    await resetFixture(db);
    await db.exec("truncate public.account_profiles, public.credit_accounts cascade");
    for (const person of [A, B])
      await db.query("update auth.users set email = $2 where id = $1", [person, email(person)]);
    [C, D, E, F] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const person of [C, D, E, F]) await addPerson(person);
    await db.query("insert into public.account_profiles(owner_id, full_name) values ($1, 'Ada Lovelace')", [A]);
    W = await value<string>(A, "select public.create_workspace('Studio North') as v");
    expect(W).not.toBe(A);
    await plan("pro");
    // C is already a member (as the database owner: this is the starting point, not what is tested).
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'member')", [
      W,
      C,
    ]);
  });

  it("keeps only the token's hash, and lets the owner see pending invitations and members their names and emails", async () => {
    const { secret, row } = await invited("  Dee@Example.TEST ");
    expect(row).toMatchObject({
      email: "dee@example.test",
      workspace_name: "Studio North",
      inviter_name: "Ada Lovelace",
    });
    const stored = (await db.query<Record<string, unknown>>("select * from public.workspace_invitations")).rows;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      kind: "email",
      email: "dee@example.test",
      token_hash: hash(secret),
      invited_by: A,
    });
    expect(JSON.stringify(stored)).not.toContain(secret);

    const owner = await overview(A);
    expect(owner.workspace.role).toBe("owner");
    expect(owner.seats).toEqual({ members: 2, pending: 1, limit: 3 });
    expect(owner.invitations?.map((invitation) => invitation.email)).toEqual(["dee@example.test"]);
    expect(owner.members.map((member) => [member.userId, member.role, member.email])).toEqual([
      [A, "owner", "ada@example.test"],
      [C, "member", email(C)],
    ]);
    expect(owner.members[0]!.name).toBe("Ada Lovelace");
    const member = await overview(C);
    expect(member.workspace.role).toBe("member");
    expect(member.members).toHaveLength(2);
    expect(member.invitations).toBeNull();
    expect(member.link).toBeNull();
    // The member list is the same for the owner and a member; the invitations are the owner's alone.
    expect(await value(C, "select public.list_workspace_members($1) as v", [W])).toEqual(
      await value(A, "select public.list_workspace_members($1) as v", [W]),
    );
    expect(await refusal(C, "select public.list_workspace_invitations($1)", [W])).toBe("not_found");
  });

  it("refuses outsiders everywhere, members the owner's actions, and every direct table access", async () => {
    const { secret } = await invited(email(D));
    const invitation = (await db.query<{ id: string }>("select id from public.workspace_invitations")).rows[0]!.id;
    for (const person of [B, C]) {
      expect(
        await refusal(person, "select public.invite_workspace_member($1,$2,$3)", [W, email(E), hash(token())]),
      ).toBe("not_found");
      expect(await refusal(person, "select public.create_workspace_invite_link($1,$2)", [W, hash(token())])).toBe(
        "not_found",
      );
      expect(await refusal(person, "select public.revoke_workspace_invitation($1,$2)", [W, invitation])).toBe(
        "not_found",
      );
      expect(await refusal(person, "select public.remove_workspace_member($1,$2)", [W, A])).toBe("not_found");
    }
    expect(await refusal(B, "select public.list_workspace_members($1)", [W])).toBe("not_found");
    expect(await refusal(B, "select public.list_workspace_invitations($1)", [W])).toBe("not_found");
    expect(await refusal(B, "select public.leave_workspace($1)", [W])).toBe("not_found");
    // Nobody reads or writes invitations directly, nor sees the server-only preview.
    expect(await refusal(A, "select * from public.workspace_invitations")).toContain("permission denied");
    expect(await refusal(A, "update public.workspace_invitations set revoked_at = null")).toContain(
      "permission denied",
    );
    expect(await refusal(null, "select * from public.workspace_invitations", [], "anon")).toContain(
      "permission denied",
    );
    expect(await refusal(A, "select public.workspace_invitation_preview($1)", [hash(secret)])).toContain(
      "permission denied",
    );
    expect(await refusal(null, "select public.workspace_invitation_preview($1)", [hash(secret)], "anon")).toContain(
      "permission denied",
    );
    expect(await refusal(null, "select public.accept_workspace_invitation($1)", [hash(secret)], "anon")).toContain(
      "permission denied",
    );
    expect(await refusal(null, "select public.list_workspace_members($1)", [W], "anon")).toContain("permission denied");
    expect(await preview(secret)).toBeNull();
    expect(await isMember(B)).toBe(false);
  });

  it("joins with the invited, confirmed address once; again is harmless; nobody else can reuse it", async () => {
    const { secret } = await invited(email(D));
    expect(await accepted(D, secret)).toEqual({
      workspace_id: W,
      workspace_name: "Studio North",
      already_member: false,
    });
    expect(await isMember(D)).toBe(true);
    // The workspace becomes D's current one.
    expect(
      (await db.query("select current_workspace_id from public.account_profiles where owner_id = $1", [D])).rows,
    ).toEqual([{ current_workspace_id: W }]);
    expect(await accepted(D, secret)).toMatchObject({ already_member: true });
    expect(await acceptRefusal(E, secret)).toBe("invitation_used");
    expect((await previewAsServer(secret)).state).toBe("used");
    expect((await overview(A)).seats).toEqual({ members: 3, pending: 0, limit: 3 });
  });

  it("refuses another address, and the invited address until it is confirmed", async () => {
    await plan("studio");
    const { secret } = await invited(email(D));
    expect(await acceptRefusal(E, secret)).toBe("invitation_wrong_email");
    const unconfirmed = randomUUID();
    await addPerson(unconfirmed, false);
    await db.query("update auth.users set email = $2 where id = $1", [unconfirmed, "late@example.test"]);
    const late = await invited("late@example.test");
    expect(await acceptRefusal(unconfirmed, late.secret)).toBe("email_unconfirmed");
    expect(await isMember(E)).toBe(false);
    expect(await isMember(unconfirmed)).toBe(false);
  });

  it("refuses expired, revoked and replaced invitations, and unknown tokens", async () => {
    const expired = await invited(email(D));
    await db.query(
      "update public.workspace_invitations set created_at = now() - interval '8 days', expires_at = now() - interval '1 day' where token_hash = $1",
      [hash(expired.secret)],
    );
    expect(await acceptRefusal(D, expired.secret)).toBe("invitation_expired");
    expect((await previewAsServer(expired.secret)).state).toBe("expired");
    // An expired invitation holds no place.
    expect((await overview(A)).seats.pending).toBe(0);

    const revoked = await invited(email(E));
    await value(A, "select public.revoke_workspace_invitation($1, $2) as v", [W, revoked.row.invitation_id]);
    // Revoking twice is harmless.
    await value(A, "select public.revoke_workspace_invitation($1, $2) as v", [W, revoked.row.invitation_id]);
    expect(await acceptRefusal(E, revoked.secret)).toBe("invitation_revoked");
    expect((await previewAsServer(revoked.secret)).state).toBe("revoked");

    // Inviting an address again replaces its live invitation: the old link stops working.
    const first = await invited(email(D));
    const second = await invited(email(D));
    expect(await acceptRefusal(D, first.secret)).toBe("invitation_revoked");
    expect((await overview(A)).seats.pending).toBe(1);
    expect((await accepted(D, second.secret)).already_member).toBe(false);

    expect(await acceptRefusal(D, token())).toBe("not_found");
    expect(await acceptRefusal(D, "not-a-token")).toBe("not_found");
  });

  it("counts pending email invitations toward the plan's limit, when inviting and when accepting", async () => {
    // Pro: 3 places. A and C are members; one invitation fills the plan.
    const pending = await invited(email(D));
    expect((await invite(email(E))) as Outcome).toMatchObject({ ok: false, message: "workspace_full" });
    expect(await refusal(A, "select public.create_workspace_invite_link($1, $2)", [W, hash(token())])).toBe(
      "workspace_full",
    );
    // The invited person still joins: their invitation already holds its place.
    expect((await accepted(D, pending.secret)).already_member).toBe(false);
    expect((await overview(A)).seats).toEqual({ members: 3, pending: 0, limit: 3 });
    // Cancelling an invitation frees its place.
    await db.query("delete from public.workspace_members where workspace_id = $1 and user_id = $2", [W, D]);
    const again = await invited(email(E));
    await value(A, "select public.revoke_workspace_invitation($1, $2) as v", [W, again.row.invitation_id]);
    expect((await invite(email(F))).ok).toBe(true);
  });

  it("lets anyone with the link join until it is full, keeps one link and turns the old one off on reset", async () => {
    await db.query("delete from public.workspace_members where workspace_id = $1 and user_id = $2", [W, C]);
    const secret = await link();
    expect((await previewAsServer(secret)).state).toBe("open");
    expect((await accepted(C, secret)).already_member).toBe(false);
    expect((await accepted(D, secret)).already_member).toBe(false);
    expect(await acceptRefusal(E, secret)).toBe("workspace_full");
    expect((await previewAsServer(secret)).state).toBe("full");
    expect(await isMember(E)).toBe(false);
    // A member opening the link again is simply already in.
    expect((await accepted(C, secret)).already_member).toBe(true);

    await plan("studio");
    const replacement = await link();
    expect(await acceptRefusal(E, secret)).toBe("invitation_revoked");
    expect((await accepted(E, replacement)).already_member).toBe(false);
    const live = (
      await db.query(
        "select count(*)::int as n from public.workspace_invitations where kind = 'link' and revoked_at is null",
      )
    ).rows;
    expect(live).toEqual([{ n: 1 }]);
    expect((await overview(A)).link).toMatchObject({ expired: false });

    // Joining by the link also uses up the person's own pending email invitation.
    const pending = await invited(email(F));
    expect((await overview(A)).seats.pending).toBe(1);
    expect((await accepted(F, replacement)).already_member).toBe(false);
    expect((await overview(A)).seats.pending).toBe(0);
    expect(await acceptRefusal(B, pending.secret)).toBe("invitation_used");
  });

  it("serializes the last place: an acceptance holds the workspace's member lock until it commits", async () => {
    const secret = await link();
    // Pro: A and C are members, one place is left.
    const locked = async (person: string, sql: string, params: unknown[]) => {
      await db.exec("begin");
      try {
        await db.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)", [
          person,
          JSON.stringify(claimsFor(person)),
        ]);
        await db.exec("set local role authenticated");
        await db.query(sql, params);
        await db.exec("reset role");
        return (
          await db.query<{ held: boolean }>(
            `select exists (
               select 1 from pg_catalog.pg_locks l
                where l.locktype = 'advisory' and l.granted and l.objsubid = 1
                  and ((l.classid::bigint << 32) | l.objid::bigint)
                      = pg_catalog.hashtextextended('embel_workspace_members:' || $1::text, 0)) as held`,
            [W],
          )
        ).rows[0]!.held;
      } finally {
        await db.exec("rollback");
      }
    };
    expect(await locked(D, "select public.accept_workspace_invitation($1)", [hash(secret)])).toBe(true);
    expect(await locked(A, "select public.invite_workspace_member($1, $2, $3)", [W, email(E), hash(token())])).toBe(
      true,
    );
    expect(await locked(A, "select public.list_workspace_members($1)", [W])).toBe(false);
    // Two people for the last place: whoever commits first joins, the other finds the workspace full.
    expect((await accepted(D, secret)).already_member).toBe(false);
    expect(await acceptRefusal(E, secret)).toBe("workspace_full");
    expect((await members()).map((row) => row.user_id).sort()).toEqual([A, C, D].sort());
  });

  it("lets a member leave and the owner remove members, but never the owner", async () => {
    const { secret } = await invited(email(D));
    await accepted(D, secret);
    expect(await value(C, "select public.leave_workspace($1) as v", [W])).toBe(C);
    expect(await isMember(C)).toBe(false);
    expect(await refusal(C, "select public.list_workspace_members($1)", [W])).toBe("not_found");
    expect(await refusal(A, "select public.leave_workspace($1)", [W])).toBe("owner_cannot_leave");
    expect(await refusal(D, "select public.remove_workspace_member($1, $2)", [W, A])).toBe("not_found");
    expect(await refusal(A, "select public.remove_workspace_member($1, $2)", [W, A])).toBe("owner_cannot_leave");
    expect(await refusal(A, "select public.remove_workspace_member($1, $2)", [W, B])).toBe("not_found");
    expect(await value(A, "select public.remove_workspace_member($1, $2) as v", [W, D])).toBe(D);
    expect(await members()).toEqual([{ user_id: A, role: "owner" }]);
  });

  it("never leaves a person without a workspace: leaving the only one is refused, removal gives a new one", async () => {
    // G's own first workspace went elsewhere (a transfer, part 6); W is now G's only workspace.
    const G = randomUUID();
    await addPerson(G);
    await db.query("delete from public.workspaces where created_by = $1", [G]);
    await db.query("insert into public.workspace_members(workspace_id, user_id, role) values ($1, $2, 'member')", [
      W,
      G,
    ]);
    expect(await refusal(G, "select public.leave_workspace($1)", [W])).toBe("last_workspace");
    expect(await isMember(G)).toBe(true);
    expect(await value(A, "select public.remove_workspace_member($1, $2) as v", [W, G])).toBe(G);
    const own = (
      await db.query<{ role: string; free_allowance: boolean; name: string }>(
        `select m.role, w.free_allowance, w.name from public.workspace_members m
           join public.workspaces w on w.id = m.workspace_id where m.user_id = $1`,
        [G],
      )
    ).rows;
    // A new, empty workspace of their own, without a second Free allowance.
    expect(own).toEqual([{ role: "owner", free_allowance: false, name: "My workspace" }]);
    expect(await value(G, "select public.current_workspace() as v")).not.toBeNull();
    // Someone with another workspace is simply removed, and gets nothing new.
    const before = (await db.query("select count(*)::int as n from public.workspaces")).rows;
    expect(await value(A, "select public.remove_workspace_member($1, $2) as v", [W, C])).toBe(C);
    expect((await db.query("select count(*)::int as n from public.workspaces")).rows).toEqual(before);
  });

  it("caps invitations at 20 emails and 20 links a day per workspace", async () => {
    await db.query(
      `insert into public.workspace_invitations (workspace_id, kind, email, token_hash, invited_by, revoked_at)
       select $1, 'email', 'cap' || g || '@example.test', encode(sha256(convert_to('cap' || g, 'UTF8')), 'hex'), $2, now()
         from generate_series(1, 20) g`,
      [W, A],
    );
    expect(await invite(email(D))).toMatchObject({ ok: false, message: "invitation_limit" });
    await db.query(
      `insert into public.workspace_invitations (workspace_id, kind, token_hash, invited_by, revoked_at)
       select $1, 'link', encode(sha256(convert_to('link' || g, 'UTF8')), 'hex'), $2, now()
         from generate_series(1, 20) g`,
      [W, A],
    );
    expect(await refusal(A, "select public.create_workspace_invite_link($1, $2)", [W, hash(token())])).toBe(
      "invitation_limit",
    );
    // Yesterday's do not count.
    await db.query("update public.workspace_invitations set created_at = now() - interval '2 days'");
    expect((await invite(email(D))).ok).toBe(true);
  });

  it("says an address is already in only for this workspace's own members, and refuses malformed input", async () => {
    await plan("studio");
    expect(await invite(email(C))).toMatchObject({ ok: false, message: "already_member" });
    expect(await invite("ADA@example.test")).toMatchObject({ ok: false, message: "already_member" });
    // B has an account but is not a member: the answer is an ordinary invitation.
    expect((await invite(email(B))).ok).toBe(true);
    expect((await invite("nobody-yet@example.test")).ok).toBe(true);
    expect(await invite("not an address")).toMatchObject({ ok: false, message: "invalid_input" });
    expect(await refusal(A, "select public.invite_workspace_member($1,$2,$3)", [W, email(D), "short"])).toBe(
      "invalid_input",
    );
  });

  it("after a downgrade removes nobody, but inviting waits until the workspace fits", async () => {
    const { secret } = await invited(email(D));
    await accepted(D, secret);
    await plan("free");
    const seen = await overview(A);
    expect(seen.seats).toEqual({ members: 3, pending: 0, limit: 1 });
    expect((await members()).length).toBe(3);
    expect(await invite(email(E))).toMatchObject({ ok: false, message: "workspace_full" });
    expect(await refusal(A, "select public.create_workspace_invite_link($1, $2)", [W, hash(token())])).toBe(
      "workspace_full",
    );
  });

  it("shows the accept page who invited, to which workspace and whether it is still usable", async () => {
    const { secret } = await invited(email(D));
    expect(await previewAsServer(secret)).toMatchObject({
      kind: "email",
      state: "open",
      workspace_name: "Studio North",
      inviter_name: "Ada Lovelace",
      email: email(D),
    });
    await expect(previewAsServer(token())).rejects.toThrow("not_found");
    // A workspace being deleted takes its invitations with it.
    await db.query("update public.workspaces set deletion_requested_at = now() where id = $1", [W]);
    expect((await previewAsServer(secret)).state).toBe("revoked");
    expect(await acceptRefusal(D, secret)).toBe("invitation_revoked");
  });

  it("deletes a workspace's invitations with it", async () => {
    await invited(email(D));
    await db.query("delete from public.workspaces where id = $1", [W]);
    expect((await db.query("select count(*)::int as n from public.workspace_invitations")).rows).toEqual([{ n: 0 }]);
  });

  it("the account purge clears a deleted person as sender and acceptor, so the account can go", async () => {
    const { secret } = await invited(email(D));
    await accepted(D, secret);
    // D sent an invitation in W while they owned it (ownership moved to A since: part 6). Fixture row.
    await db.query(
      "insert into public.workspace_invitations (workspace_id, kind, email, token_hash, invited_by) values ($1, 'email', 'later@example.test', $2, $3)",
      [W, hash(token()), D],
    );
    // D's own first workspace goes first (part 3 deletes it before the account).
    await db.query("delete from public.workspaces where created_by = $1 and id <> $1", [D]);
    await as(null, "select public.account_deletion_begin($1)", [D], true, "service_role");
    const purged = await as(null, "select public.account_deletion_purge($1) as v", [D], true, "service_role");
    expect(purged.ok).toBe(true);
    const rows = (
      await db.query<{ email: string; invited_by: string | null; accepted_by: string | null; accepted_at: unknown }>(
        "select email, invited_by, accepted_by, accepted_at from public.workspace_invitations order by email",
      )
    ).rows;
    expect(rows.map((row) => [row.email, row.invited_by, row.accepted_by])).toEqual([
      [email(D), A, null],
      ["later@example.test", null, null],
    ]);
    // Still recorded as used.
    expect(rows[0]!.accepted_at).not.toBeNull();
    await db.query("delete from auth.users where id = $1", [D]);
    expect(await isMember(D)).toBe(false);
  });
});
