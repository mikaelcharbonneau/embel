# Workspaces

People will share brands, credits and a plan in a **workspace**. This page records the owner's
decisions (December 1, 2026), how the data is modelled and which parts are built. Until every part
ships, nobody sees a workspace: each person works in their own first workspace, exactly as before.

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
  - The brand's credit and usage history stays with the old workspace.
- **Data download.** "Download my data" covers your profile and the workspaces you own.

## Data model

- **`public.workspaces`**: name, `created_by`, and `free_allowance` (whether this workspace receives
  the Free plan's monthly credits).
- **`public.workspace_members`**: one row per person and workspace, with a role of `owner` or
  `member`. There is exactly one owner per workspace.
- **`fluid_private.free_allowance_claims`**: who has received the free credits, kept forever.
- **`fluid_private.plans.max_members`**: 1, 3 and 10.
- **`owner_id` means the owning workspace.** The columns keep their name. Every account's first
  workspace has **the account's own id**. So every existing `owner_id`, storage path
  (`<owner>/<project>/…`), credit account and billing row already names the right workspace, with
  no data rewritten. Workspaces created later get random ids.
- **Workspace tables vs person tables.** The data of a workspace points at `public.workspaces`:
  brands, Home files, runs, credits and billing. Tables about a person keep pointing at
  `auth.users`: the profile, the admin list, and sign-in and worker principals.
- **Accounts still go only through the purge.** Memberships and `created_by` refer to `auth.users`
  without cascade. An account disappears only through the account purge, which removes its
  memberships and first workspace ([account-deletion.md](account-deletion.md)).

## Parts and status

Each part is its own pull request and leaves the app working.

| Part | What | Status |
| --- | --- | --- |
| 0 | Production email (Resend for Supabase Auth; a sending-only `RESEND_API_KEY` on Vercel Production for the app's own emails) | Done December 1 |
| 1 | Foundation: tables, a first workspace per account, foreign keys to workspaces, orphaned-file cleanup and account purge aware of workspaces (`20261201200000_workspaces_foundation.sql`) | This change |
| 2 | Access by membership: policies, storage rules and ~100 functions check membership instead of `owner_id = auth.uid()`; `start_generation` records who asked and keeps daily limits per person | To do |
| 3 | Switcher in the sidebar, create, rename and delete a workspace, Workspace settings; Projects, Library and Home scoped to the current workspace | To do |
| 4 | Billing per workspace: one Stripe customer per workspace, owner-only checkout and portal, free credits on the first workspace only, member limits (`20261202120000_workspace_billing.sql`; see "Part 4" below) | Built December 2 |
| 5 | Members and invitations: email (the app's mail module, Resend in production, Mailpit locally) and invite links, accept page, remove and leave | To do |
| 6 | Transfer ownership; move a brand between workspaces | To do |
| 7 | Records and the full-journey test in a shared workspace | To do |

## Part 4: billing per workspace

The details are in [payments.md](payments.md), "The workspace pays".

- **Database** (`20261202120000_workspace_billing.sql`): `ensure_credit_period` gives the Free plan's monthly
  credits only to a workspace with `free_allowance`; any other workspace on Free gets 0, also when it returns to
  Free from a paid plan. `billing_link_customer` takes a workspace. `public.authorize_workspace_billing(p_workspace_id)`
  lets the owner through (member: `workspace_owner_required`, PT403; stranger: `not_found`).
  `get_billing_summary(p_workspace_id)` adds `workspace` (`id`, `name`, the reader's `role`, `memberCount`,
  `maxMembers` of the plan in effect, `freeAllowance`, `monthlyCredits`) and each plan's `maxMembers`.
  `billing_owned_customers(p_person)` (server only) lists the Stripe customers of the workspaces a person owns.
- **Server** (`src/server/billing/**`, `src/app/api/billing/**`): one Stripe customer per workspace;
  Checkout and the portal are the owner's (403 `workspace_owner_required`); the summary is any member's.
  `cancelSubscriptionsForWorkspace(workspaceId)` is for deleting a workspace; account deletion cancels the plans
  of the workspaces the person owns alone.
- **Browser**: the Plans page, the sidebar's credits row, the account menu and Settings show the current
  workspace's plan and read it again after a switch; a member sees the plan read-only. The Workspace settings
  section is `src/components/workspaces/workspace-plan-section.tsx`. The out-of-credits prompt names the
  workspace.
- **Member limit.** The plan in effect is `credit_accounts.plan_id` (the plan whose credits were granted); its
  limit is `fluid_private.plans.max_members`. Pending invitations are part 5's and are not counted in the
  summary's `memberCount`.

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
- **Tests use random ids.** Tests and fixtures must use workspaces with random ids. While every
  workspace id equals its owner's account id, code that mixes up person and workspace still passes.
