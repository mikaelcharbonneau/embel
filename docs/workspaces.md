# Workspaces

People share brands, credits and a plan in a **workspace**. This page records the owner's
decisions (December 1, 2026), how the data is modelled, the parts that built it (all done December 2)
and how they were released to production on December 2 ("Release", below).

## Owner decisions (December 1, 2026)

- **The workspace pays.** Each workspace has its own plan (Free, Pro, Studio) and its own credits.
  Members spend from them. Only the owner manages billing.
- **Two roles.**
  - The **owner** manages billing and members, and can rename, transfer or delete the workspace.
  - A **member** creates, edits and deletes brands, and spends credits.
- **Joining.** People join through an email invitation, or through an invite link that expires
  after 7 days and can be revoked.
- **Limits by plan, counting the owner.**
  - Free: 1 person. Pro: 3. Studio: 10.
  - Pending email invitations count toward the limit.
  - The Free plan's monthly credits go to one workspace per person, once ever: their first.
- **Transfer ownership** is in the first version. Account deletion is blocked while you own a
  workspace that has other members: transfer it or remove them first.
- **Moving a brand between workspaces** is in the first version.
- **Email first.** Production email had to work before any invitation work. It does: see
  [embel-branding.md](embel-branding.md) and review item M11 in
  [architecture-review.md](architecture-review.md).

### Calls made in the plan

The owner may revisit any of these:

- **First workspace.** Everyone has one, named "<first name>’s workspace" or "My workspace". A
  person can own up to 5 workspaces.
- **Limits.**
  - Per-step daily limits stay per person, across all their workspaces.
  - Credits, the one-run-per-brand rule and the cost caps work per workspace.
  - After a downgrade nobody is removed, but the workspace can't invite until it fits its plan.
- **Visibility.** Members see each other's names and emails, and any member can stop a running
  step.
- **Moving a brand.**
  - Done by the source workspace's owner, who must also belong to the target.
  - Not allowed while a step is running.
  - The credits already spent on the brand stay with the old workspace (its charges are the
    billing record). The brand's steps and results move with it, so it keeps working (decided
    December 2, replacing "usage history stays with the old workspace", which would have left the
    brand without its Strategy results). Moving uses no credits.
- **Transferring a first workspace.** It stops receiving the Free plan's monthly credits: those go to
  each person's own first workspace, once ever. Credits already in it stay.
- **Data download.** "Download my data" covers your profile and the workspaces you own.

## Data model

- **`public.workspaces`**: name, `created_by`, and `free_allowance` (whether this workspace receives
  the Free plan's monthly credits).
- **`public.workspace_members`**: one row per person and workspace, with a role of `owner` or
  `member`. There is exactly one owner per workspace.
- **`fluid_private.free_allowance_claims`**: who has received the free credits, kept forever.
- **`fluid_private.plans.max_members`**: 1, 3 and 10.
- **`owner_id` means the owning workspace.** The columns keep their name. Every account that
  existed before part 3 has a first workspace with **the account's own id**, so every existing
  `owner_id`, storage path (`<owner>/<project>/…`), credit account and billing row already names
  the right workspace, with no data rewritten. From part 3 on, a new account's first workspace and
  every workspace created later get random ids: never assume a workspace id equals a person id.
- **The current workspace.** `account_profiles.current_workspace_id` remembers the workspace the
  person last chose; each browser tab names the one it works in (`X-Embel-Workspace`,
  [workspaces-part3-contract.md](workspaces-part3-contract.md)).
- **Workspace tables vs person tables.** The data of a workspace points at `public.workspaces`:
  brands, Home files, runs, credits and billing. Tables about a person keep pointing at
  `auth.users`: the profile, the admin list, and sign-in and worker principals.
- **Accounts still go only through the purge.** Memberships and `created_by` refer to `auth.users`
  without cascade. An account disappears only through the account purge, which removes its
  memberships and first workspace ([account-deletion.md](account-deletion.md)). Since part 3 the
  server first deletes every other workspace the person owns (the same steps as deleting one
  workspace), and the purge refuses while one remains.

## Parts and status

Each part is its own pull request and leaves the app working.

| Part | What | Status |
| --- | --- | --- |
| 0 | Production email (Resend for Supabase Auth; a sending-only `RESEND_API_KEY` on Vercel Production for the app's own emails) | Done December 1 |
| 1 | Foundation: tables, a first workspace per account, foreign keys to workspaces, orphaned-file cleanup and account purge aware of workspaces (`20261201200000_workspaces_foundation.sql`) | Done |
| 2 | Access by membership: policies, storage rules and ~100 functions check membership instead of `owner_id = auth.uid()`; `start_generation` records who asked and keeps daily limits per person (`20261202100000` to `20261202100200`; contract in [workspaces-part2-contract.md](workspaces-part2-contract.md)) | Done December 2 (#312) |
| 3 | Switcher in the sidebar, create, rename and delete a workspace, Workspace settings; Projects, Library and Home scoped to the current workspace; a new account's first workspace gets a random id (`20261202110000_workspaces_switcher.sql`; contract in [workspaces-part3-contract.md](workspaces-part3-contract.md)) | Done December 2 (#313) |
| 4 | Billing per workspace: one Stripe customer per workspace, owner-only checkout and portal, free credits on the first workspace only, member limits (`20261202120000_workspace_billing.sql`; see "Part 4" below) | Done December 2 (#314) |
| 5 | Members and invitations: email (the app's mail module, Resend in production, Mailpit locally) and invite links, accept page, remove and leave ([workspace-invitations.md](workspace-invitations.md), `20261202130000_workspace_invitations.sql`) | Done December 2 (#315) |
| 6 | Transfer ownership; move a brand between workspaces; account deletion refused while you own a workspace others use (`20261202140000_brand_move.sql`, `20261202140100_workspace_transfer.sql`) | Done December 2 (#316) |
| 7 | Records, the release order, and a browser journey in a shared workspace (`tests/journey/shared-workspace.spec.ts`) | Done December 2 (#317) |

## Release

**Released December 2, 2026** (18:00 to 18:25 UTC), in the order below:

- **Code:** `260cdf4` was deployed first (`dpl_3FS6zNhwvzKbuJZGyzeCgmMskgNq`). Then `main` at `dcb6b4d`
  was built without the domain (`dpl_Cms1CdcdAtt8ELe3n3vjCMdLf9fs`) and promoted seconds after parts 3
  to 6 were applied. Before the release, production ran `8bb08ef`.
- **Database:** the 9 files were sent unchanged from `main` through Supabase's Management API, one
  transaction each with its history row ("Applied by hand from supabase/migrations/<file> (main
  dcb6b4d)"). Afterwards, `supabase/tests/baseline-parity.sql` on production matched CI's
  `schema-fingerprint` for `dcb6b4d` exactly (2,391 rows, no difference). The 11 existing accounts each
  got their first workspace, with their own id.
- **Firewall:** the two invitation rules are live (version 5 of the project's firewall).
- **Restore point:** Supabase's daily backup of December 2, 08:53 UTC.

The order, kept for reference: before the release, production's database had none of the workspace
migrations (its latest was `20261130120000_admin_inspiration`). Release parts 1 to 6 together, in this
order, from a clean clone of `main` ([database-release.md](database-release.md)):

1. **Apply part 1:** `20261201200000_workspaces_foundation.sql`. No code depends on it.
2. **Deploy part 2's code:** the commit that merged it, `260cdf4`
   (`git checkout 260cdf4 && vercel deploy --prod --scope embel`). It accepts both the old and the new
   fingerprints of the hash-pinned functions, so it works before and after part 2's migrations.
3. **Apply part 2:** `20261202100000_workspace_access.sql`, `20261202100100_workspace_access_functions.sql`,
   `20261202100200_workspace_project_request.sql`. `…100100` needs `postgres` to hold the admin option on
   `fluid_identity_writer_definer_v1`; if it doesn't, the migration fails cleanly and changes nothing.
4. **At a quiet moment, apply parts 3 to 6, then deploy `main` right away:**
   - `20261202110000_workspaces_switcher.sql`;
   - `20261202120000_workspace_billing.sql`;
   - `20261202130000_workspace_invitations.sql`;
   - `20261202140000_brand_move.sql`: makes about 150 foreign keys deferrable, which takes short table locks;
   - `20261202140100_workspace_transfer.sql`;
   - then `vercel deploy --prod --scope embel` from `main`. Until it is live, part 2's code doesn't know the new
     functions: an account created in between can't check out or delete itself, and the Plans page may fail.
5. **Add the two WAF rules** for invitations ([security-rate-limits.md](security-rate-limits.md#workspace-invitations-two-more-rules)).
6. **Check:** compare each applied migration with its file; sign in, open Settings → Workspace, invite an
   address you own, and accept it from another account.

Never run part 3's code alone against part 4's migration (it rejects the new plan summary), and never
release part 3 without part 4 (every new workspace would get the Free plan's monthly credits).
`RESEND_API_KEY` is already set on Vercel Production, and Stripe live mode is off.

**Afterwards (code):** once production runs part 2's functions, a follow-up removes their old fingerprints
from `src/server/shared-account/qualification.ts` and `logo-qualification.ts`. Done after the December 2
release, for the nine lane functions part 2 changed (six account and three Logo lane functions).

**Rollback:** each migration's header gives its own steps. Code rolls back with Vercel's instant rollback
to the previous deployment, but only while the database still matches it: roll the code back before
reverting a migration it needs.

## Access by membership (part 2)

- **Policies.** Every row-level security policy of a workspace table checks
  `owner_id = any ((select fluid_private.member_workspace_ids())::uuid[])`. Person tables (the
  profile, export requests, the shared write lanes' sessions, the retired workers' principals)
  keep `auth.uid()`. The classification of every table with an owner column, and the decision
  for every function, are reviewed in `scripts/db/workspace-functions.mjs`.
- **Functions.** About 100 functions were generated from their previous bodies by
  `scripts/db/workspace-convert.mjs`. One that acts on a brand, design asset, job or run acts in
  that row's workspace when the caller belongs to it; anyone else acts, as before, in their own
  first workspace, where the row is not found. One tied to no brand keeps acting on the first
  workspace and has an overload with `p_workspace_id`. `auth.uid()` remains only where it means
  the person: admin checks, export limits, session checks, uploader checks, who created a brand
  or started a run (`tests/database/workspace-scan.test.ts` enforces the list).
- **Storage.** Members read and attach a workspace's files; the uploader is still a person.
- **Write lanes.** The Home, Identity and Logo lanes keep checking the person's session and
  eligibility; their requests record the workspace they act in, and the person must still
  belong to it when the request is used.
- **Generation.** `start_generation` charges the brand's workspace and records the person in
  `generation_runs.requested_by`; daily limits count the person's runs in every workspace. Any
  member can stop a run.
- **Who created a brand:** `projects.created_by`. The account purge clears both person columns
  (a trigger exception lets it do so on a brand in the trash).

Tests: `tests/database/workspace-isolation.test.ts` (a workspace with a random id, its owner,
a member and an outsider) and `tests/database/workspace-scan.test.ts`.

## Part 4: billing per workspace

The details are in [payments.md](payments.md), "The workspace pays".

- **Database** (`20261202120000_workspace_billing.sql`): `ensure_credit_period` gives the Free plan's monthly
  credits only to a workspace with `free_allowance`; any other workspace on Free gets 0, also when it returns to
  Free from a paid plan. `billing_link_customer` takes a workspace. `public.authorize_workspace_billing(p_workspace_id)`
  lets only the owner through; a member is refused like a stranger (`not_found`; listed in
  `scripts/db/person-functions/part4.mjs` as owner-only). `get_billing_summary(p_workspace_id)` adds
  `workspace` (`id`, `name`, `memberCount`, `maxMembers` of the plan in effect, `freeAllowance`,
  `monthlyCredits`) and each plan's `maxMembers`; every member reads the same answer (the reader's role comes from
  the browser's session).
- **Server** (`src/server/billing/**`, `src/app/api/billing/**`): one Stripe customer per workspace;
  Checkout and the portal are the owner's: the workspace context has already checked membership, so the
  database's refusal is answered 403 `workspace_owner_required`. The summary is any member's.
  `cancelSubscriptionsForDeletion(admin, workspaceId)` cancels a workspace's subscriptions before it is purged
  (part 3's workspace and account deletion call it for each workspace), `cancelSubscriptionsForWorkspace` the same
  with the server's key.
- **Browser**: the Plans page, the sidebar's credits row and the account menu show the current workspace's plan
  and read it again after a switch; a member sees the plan read-only. Settings → Workspace shows Plan and credits
  (`src/components/workspaces/workspace-plan-section.tsx`, through the panel's `plan` render prop): plan, credits
  left this month, people "N of M", the renewal and a link to Plans. It replaces the Account tab's plan card,
  since the plan is the workspace's. The out-of-credits prompt names the workspace.
- **Member limit.** The plan in effect is `credit_accounts.plan_id` (the plan whose credits were granted); its
  limit is `fluid_private.plans.max_members`. Pending invitations are part 5's and are not counted in the
  summary's `memberCount`.

## Part 5: members and invitations

Details in [workspace-invitations.md](workspace-invitations.md).

- **Joining.** An email invitation (for one address, used once) or the workspace's invite link (anyone
  with it, until it expires). Both last 7 days. Only a token's SHA-256 is stored; the token travels in the
  link's fragment (`/invite#t=…`).
- **Places.** Members plus pending email invitations, against the plan's `max_members`. Checked when
  inviting, making a link and accepting, under the lock `embel_workspace_members:<workspace>`.
- **Owner:** invite by email, make, replace or turn off the link, cancel invitations, remove members.
  **Member:** see the others (names and emails), leave. The owner can neither leave nor be removed.
  Nobody leaves their only workspace; someone removed from their only one gets a new, empty workspace.
- **Accepting** needs a signed-in account whose confirmed email matches an email invitation, and makes
  the workspace the person's current one. The accept page works before sign-in through a server-only
  preview and keeps the invitation through sign-in or account creation.
- **Account purge.** Invitations refer to their sender and acceptor without cascade; the purge clears
  both. A later part that replaces `public.account_deletion_purge` must keep those two statements.
- **Release.** Apply the migration before deploying the code (the routes call its functions). Add the
  two WAF rules in [security-rate-limits.md](security-rate-limits.md#workspace-invitations-two-more-rules).

## Transfer, moving a brand, deleting an account (part 6)

### Transfer ownership

Workspace settings → **Transfer ownership** (`src/components/workspaces/workspace-transfer-section.tsx`,
owners only): choose a member, confirm in a dialog. `POST /api/workspaces/[workspaceId]/transfer`
`{ newOwnerId }` calls `public.transfer_workspace_ownership` with the person's own login:

- only the owner can hand it over, and only to someone who is already a member (anyone else is told
  the workspace is not found; a non-member is `transfer_member_required`);
- the new owner may own at most 5 workspaces (`transfer_owner_limit`);
- afterwards there is exactly one owner and the old owner stays a member;
- a first workspace stops receiving the Free plan's monthly credits (`free_allowance = false`);
- billing follows the new owner: the workspace's Stripe customer gets the new owner's email
  (`src/server/billing/customer-email.ts`, best effort and logged; the transfer stands either way).
  A paid plan continues on the payment details already on file until the new owner changes them in
  Manage plan; the dialog says so.

`GET` on the same route lists the members the owner can choose (`public.workspace_transfer_candidates`).

### Moving a brand

Brand actions → **Move to workspace** (`src/components/workspaces/brand-move-dialog.tsx`). The
owner of the brand's workspace chooses another workspace they belong to. `POST
/api/projects/[projectId]/move` `{ targetWorkspaceId }` runs the whole move in that request
(`src/server/workspaces/brand-move.ts`); `GET` reads the brand's latest move. A move is a
resumable job, like deleting an account:

1. **Request** (`public.request_brand_move`, the person's login): the caller owns the brand's
   workspace and belongs to the target; the brand is not in the trash, no step of it is running
   (`brand_busy`), and it shares no copied names with another brand (`brand_linked_names`: a brand
   made from another brand's name checks that name's origin in the same workspace, so neither can
   move alone). A move record opens (`fluid_private.brand_moves`); asking again resumes it. While
   it copies, no new step can start on the brand (`brand_moving`).
2. **Copy** (server, Storage API with the secret key): every file under
   `<source>/<brand>/…` and the brand's attached Home files `<source>/home/<file>/…` to the same
   path under `<target>/` (`public.brand_move_pending_copies` lists what is left).
3. **Re-key** (`public.brand_move_rekey`, one transaction): the brand and every row tied to it get
   `owner_id = target`; `asset_versions.storage_path` and every occurrence of the source
   workspace's id inside the brand's jsonb (receipts carrying `ownerId` or a path) are rewritten
   the same way. The brand's tables are found from the catalog (a uuid `owner_id` and a uuid
   `project_id`), plus `public.projects` and the outputs of its runs. Before this commits, the
   brand is untouched in its old workspace. If it can no longer move (sent to the trash, a step
   started, the person lost access, a key the target already uses), the move turns to
   `cancelling` and its copies are deleted instead.
4. **Clean-up**: the old files are deleted (a file still missing at the new path is copied first),
   then `public.brand_move_finish` closes the move. The daily clean-up job resumes moves left
   unfinished for 15 minutes (`public.brand_moves_pending`).

What moves and what stays:

- **Moves:** everything of the brand: its revisions, Strategy, Voice and Identity work, names,
  logos, directions, assets and files, its attached Home files, its generation runs and their
  outputs, and the old system's jobs and settled reservations (they reference its revisions).
- **Stays with the old workspace:** the credit entries, which are the actual charges (each still
  names its run). Nothing is charged or refunded by a move.
- **So the usage list** of the new workspace shows the moved brand's past steps, while the old
  workspace keeps the charges for them.
- **Cost caps:** today's provider cost of the moved runs now counts toward the new workspace's
  daily cost cap instead of the old one's (the global cap is unaffected).

How the re-key changes rows that are otherwise immutable, narrowly:

- Every foreign key between the brand's tables that includes `owner_id` (about 150) is
  `DEFERRABLE INITIALLY IMMEDIATE`: outside a move nothing changes; the re-key defers them, updates
  every table, and `SET CONSTRAINTS ALL IMMEDIATE` checks them all before it returns.
- Each history or lifecycle trigger that refuses an UPDATE of a brand row has its UPDATE event in
  `<name>_on_update` with a `WHEN` condition: it fires for every UPDATE except inside the re-key's
  own transaction (registered in `fluid_private.brand_move_transactions`), and then only for a row
  of the moved brand whose owner changes from the move's source to its target. The migration fails
  if a brand table gets an UPDATE trigger with an unreviewed function, or a foreign key that would
  tie a brand to another table.

### Deleting an account

Refused while the person owns a workspace that someone else belongs to, their first workspace
included: Settings → Delete account lists those workspaces (`GET /api/account/deletion`,
`public.account_deletion_blockers`) and says to transfer them or remove their members first. The
other workspaces they own (no one else in them) are deleted with the account. A first workspace
whose id is the account's own and that they transferred stays with its new owner, with its brands,
credits, plan and files: the purge then deletes only the person's own records. Part 6 replaces
`public.account_deletion_purge` once more, keeping part 3's shared purge loop and part 5's two
invitation statements; a later part that replaces it must keep all of them. See
[account-deletion.md](account-deletion.md).

**Release:** apply the two migrations before deploying the code (the routes, Settings and "Download
my data" call their functions). They change no hash-pinned function.

### Downloading your data

"Download my data" covers the person's own records (profile, export requests) and the workspaces
they own, not those they only belong to. A first workspace whose id is the account's own counts
only while they own it: once transferred, it is the new owner's to download, files included
(`public.account_export_person_tables`, `src/server/account/export.ts`).

Tests: `tests/database/brand-move.test.ts`, `tests/database/brand-move-logo.test.ts`,
`tests/database/workspace-transfer.test.ts` (transfer rules, deletion blocked and allowed, a
transferred first workspace kept, export scope), `tests/server/brand-move.test.ts` (a failure at
each step, then resuming; the daily clean-up), `tests/server/workspace-transfer.test.ts`,
`tests/server/account-deletion.test.ts`, `tests/server/account-export-scope.test.ts`,
`tests/api/brand-move-route.test.ts`, `tests/api/workspace-transfer-route.test.ts`,
`tests/api/account-deletion-blockers.test.ts`, and the client tests for the transfer section, the
move dialog, the brand actions and the Delete account dialog.

## Hazards the later parts must respect

- **Hash-pinned functions.** About 45 database function bodies and a storage policy are pinned by
  hash in `src/server/shared-account/qualification.ts`, `logo-qualification.ts` and
  `src/server/runtime/shared-storage-policy-qualification.ts`. Release in three steps: first deploy
  code that accepts both the old and the new hashes, then apply the migration, then remove the old
  hashes.
- **No workspace in a request header.** Neither the Storage API, the engine's database login, the
  shared write lanes nor the webhook would see one. Policies check membership of the row's
  `owner_id`. Functions that act on a brand, run, asset or job take the workspace from that row.
  The few functions tied to no brand take an explicit workspace id.
- **Two locks for daily limits.** `start_generation` must take a per-person lock, then the
  per-workspace lock, in that order. Otherwise per-person daily limits could be exceeded across two
  workspaces.
- **The server still reads by person.** About 30 places in `src/server` filter or compare
  `owner_id` with `auth.userId` (see [workspaces-part2-contract.md](workspaces-part2-contract.md)).
  They are right for a first workspace only; part 3 must switch them with the overloads.
- **Data download.** The export reads with the person's login, so after part 2 it would include
  every workspace they belong to; the owner decided it covers only the workspaces they own (done
  in part 6: a table that is not about the person is read for the owned workspaces only).
- **Tests use random ids.** Tests and fixtures must use workspaces with random ids. While every
  workspace id equals its owner's account id, code that mixes up person and workspace still passes.
