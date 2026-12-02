# Account deletion and data export

_November 10, 2026. Task B5 of `docs/execution-plan.md`, issue M9 of `docs/architecture-review.md`._

## What the person sees

Settings → Account → **Your data** has two rows:

- **Download my data**: one click downloads `embel-data-YYYY-MM-DD.zip`. Three downloads per
  account per day.
- **Delete account**: opens a dialog that explains what is removed and asks the person to type
  their email. **Delete account** in the dialog deletes everything. Deleting needs a sign-in from
  the last 15 minutes; otherwise the dialog asks the person to sign in again first. When it
  finishes, the browser is signed out and returns to Home.
- **Workspaces other people use** (owner decision, December 1, 2026): while the person owns a
  workspace that someone else belongs to, their first workspace included, the dialog opens on
  "Before you delete your account" instead: it lists those workspaces with their number of people
  and says to transfer ownership to another member, or remove the other members, in Workspace
  settings first ([workspaces.md](workspaces.md)). The workspaces only they belong to are deleted
  with the account.

## Deletion

`POST /api/account/deletion` (same origin, `X-Embel-Account`, body `{ "confirmEmail": "…" }`). The
account always comes from the verified session; no request field can name another account.

Steps, each safe to repeat:

1. Check the typed email and the session's sign-in time (the `amr` timestamp in the access token).
2. Refuse with 409 `workspace_has_members` while the person owns a workspace that someone else
   belongs to, their first workspace included (they transfer it or remove the other members first).
   The answer lists them (`error.workspaces`: id, name, number of people), as does `GET
   /api/account/deletion` (`{ workspaces }`), which the dialog reads when it opens. Both come from
   `public.account_deletion_blockers` (server only). The database enforces the same rule:
   `account_deletion_begin` and `account_deletion_purge` raise `workspace_has_members` (55000), so
   a deletion resumed later by the cleanup job cannot purge a workspace someone joined meanwhile.
   Then ask running and queued generations of the account and of every workspace it owns to stop,
   with the person's own login (`cancel_generation`), and cancel those Stripe subscriptions at once
   (best effort, logged; see [payments.md](payments.md#account-deletion)). The billing records are
   purged like any owner table.
3. `account_deletion_begin`: open (or reopen) the deletion receipt. Then each workspace the person
   owns other than one whose id is the account's (`account_owned_workspaces`) is deleted with the
   workspace steps below.
4. `account_deletion_purge`: one database transaction that copies the accounting amounts (below),
   then deletes every row with the person's `owner_id` (or `auth_user_id`) in the `public` and
   `fluid_private` schemas, plus rows of tables without an owner column that point at them. It
   takes the same per-account lock as `start_generation`, so no run is admitted mid-purge. Since
   December 1, 2026 it then removes the person's workspace memberships and their first workspace
   (whose id is the account's id; see [workspaces.md](workspaces.md)). The record that the person
   received the free monthly credits (`fluid_private.free_allowance_claims`, an id and a date) is
   kept, so a workspace can't claim them twice. Since part 2 of workspaces it also clears the
   person's id where it records who started a run (`generation_runs.requested_by`) or created a
   brand (`projects.created_by`) in a workspace that stays, and takes the person's generation
   lock before their first workspace's, as `start_generation` does.
   **A first workspace handed to someone else stays** (workspaces part 6): when the workspace whose
   id is the account's own now belongs to another person (`public.account_first_workspace_kept`),
   the purge deletes only the person's own records, the tables about a person
   (`fluid_private.person_owned_tables`: profile, memberships, export requests, sign-in and worker
   principals) through `fluid_private.purge_person_rows`, and leaves that workspace's brands,
   credits, runs and plan to its new owner. The server then neither stops its runs, cancels its
   plan nor deletes its files.
5. Delete every Storage object under `<account id>/` through the Storage API, 100 at a time,
   always listing from the start so an interrupted run resumes with what is left (skipped when that
   first workspace was handed to someone else: the files are its new owner's).
6. Delete the Auth user through the Auth admin API (already gone counts as done).
7. `account_deletion_complete`: close the receipt and forget the account id.

If any step fails the person sees "Deletion didn't finish… Try again to finish it." The receipt stays
pending. Trying again, or the cleanup job below, continues from where it stopped.

The server uses the project's secret API key (`EMBEL_ENGINE_SUPABASE_SECRET_KEY`, or
`EMBEL_ACCOUNT_ADMIN_SECRET_KEY` if set). It is read only in `src/server/account/admin.ts`, which is
`server-only`.

### History stays unchangeable in normal operation

The history triggers (`prevent_history_change` and eleven other functions) refuse DELETE. The
migration gives each such row trigger a `WHEN` condition: it still fires for every DELETE except
inside the transaction that `account_deletion_purge` opened, recognised by a row in
`fluid_private.account_purge_transactions` keyed by that transaction's id. Only the purge function
writes that table, and the row is removed before it commits. Setting the transaction setting by hand
is not enough, and an API role that tries gets a permission error. Triggers that also fire on INSERT
or UPDATE are split: the original name keeps those events unchanged, and `<name>_on_delete` carries
DELETE with the condition. Trigger function bodies are not changed, so the hashes reviewed earlier
still hold (the manifest file that recorded them was removed with the old worker scripts). The migration fails if any DELETE
row trigger on these schemas is left without the condition and uses an unreviewed function, so a new
blocker is caught when it is applied.

Tables without `on delete cascade` keep refusing a raw Auth deletion while the person still has
data, so an account can only disappear through the purge. Since December 1, 2026 the data of a
workspace points at `public.workspaces` instead of `auth.users`, and the workspace's memberships and
creator point at `auth.users` without cascade: deleting a user from the Supabase dashboard is refused
for every account until the purge has removed its workspace.

### Tables that refer to each other in a loop

The purge deletes one table at a time and retries a table refused by a foreign key after its
children are gone. That cannot work when tables refer to each other in a loop: a naming session
points at the chosen name (`name_selections`), which points at its candidate, which points back at
the session; a transformed name and its transform point at each other's tables; an Identity session
points at its preferences and current selection, which point back at it. Until November 11, 2026
every account that had chosen a brand name failed here with `account_purge_blocked`.

Migration `20261111130000_account_purge_foreign_key_cycles.sql` makes the one foreign key that
closes each loop `DEFERRABLE INITIALLY IMMEDIATE`:

- `naming_sessions_current_selection_id_owner_id_project_id_fkey`
- `name_candidates_transform_id_owner_id_project_id_fkey`
- `identity_sessions_current_selection_id_identity_revision_p_fkey`
- `identity_sessions_project_id_owner_id_current_preferences__fkey`

Outside the purge they behave exactly as before (checked at the end of every statement). The purge
runs `SET CONSTRAINTS ALL DEFERRED` after it registers its transaction and `SET CONSTRAINTS ALL
IMMEDIATE` before it returns, which runs every postponed check there: a purge that left a dangling
reference fails and rolls back. Clearing the session pointers first was not an option, because the
project content guard refuses that update for a project in the trash. The migration fails if any
loop made only of non-deferrable foreign keys remains between `public` and `fluid_private` tables,
so a new one is caught when it is applied; close it the same way.

### What is kept, and why

| Kept | Where | Contents |
|---|---|---|
| Deletion receipt | `fluid_private.account_deletion_receipts` | Random receipt id, a SHA-256 of the account id (support can confirm a deletion when given the id; the receipt never names anyone), state, attempt count, times, numbers of rows and files deleted. |
| Usage for accounting | `fluid_private.deleted_account_usage` | Per credit entry: kind, amount, time. Per generation: kind, status, credits, provider cost, start and finish time. Per older-system job with a recorded provider cost: operation, state, cost, times. Linked only to the receipt id. |

No user id, email, project, input, output, file name or free text is kept. Everything else the
person owned is deleted, including request logs, export requests and the disabled
`shared_accounts` row the production Auth trigger writes when the user is deleted.

## Deleting a workspace

Workspaces, part 3 (`src/server/workspaces/deletion.ts`, `20261202110000_workspaces_switcher.sql`).
`DELETE /api/workspaces/[workspaceId]` (same origin, `X-Embel-Account`, body `{}`), from Settings →
Workspace. Only the owner, and never their first workspace (the one with the Free allowance), which
goes only with the account.

1. `request_workspace_deletion`, with the person's login: checks they own it and that it is not their
   first workspace, opens a receipt (`account_deletion_receipts`, `subject_kind = 'workspace'`, the
   hash of the workspace id) and hides the workspace from every member at once
   (`workspaces.deletion_requested_at`).
2. Stop its runs (`cancel_generation`) and cancel its Stripe subscription (best effort).
3. With the server key: `workspace_deletion_begin`, `workspace_deletion_purge` (one transaction: the
   workspace's generation lock, the accounting copy into `deleted_account_usage`, then every row whose
   `owner_id` is the workspace, through the same loop as the account purge,
   `fluid_private.purge_owned_rows`; records about a person are left alone), the files under
   `<workspace>/` (`account_storage_objects`, 100 at a time), then `workspace_deletion_complete`
   (deletes the workspace and its memberships; profiles that chose it forget it; the receipt forgets
   the id).

Every step can be repeated. A deletion that stopped part-way is finished by asking again, by the
account deletion, or by the cleanup job (`workspace_deletions_pending`).

## Data export

`POST /api/account/export` (same origin, `X-Embel-Account`, body `{}`) streams a ZIP:

- `account.json`: id, email and profile settings.
- `data/<table>.json`: the person's own records and every row of each workspace they own, in each
  `public` table that has an `owner_id` column and that the signed-in role may read
  (`account_export_tables`). A table about the person (`account_export_person_tables`: the profile,
  export requests) is read for the person; every other one for the workspaces they **own**, not
  those they only belong to (owner decision, December 1, 2026). A first workspace whose id is the
  account's own counts only while they still own it: once handed to someone else it is that
  person's to download. Rows are read with the person's own login, so row security decides what is
  included. Internal fields (provider costs, leases, workflow and idempotency ids, internal plans,
  `sent.*` engine markers) are left out.
- `files/…`: the Storage objects of the workspaces they own (a workspace whose id is not the
  account's under `files/workspaces/<id>/`), with an extension from their type.
- `files.json`: every file, and for any not included, why.

**Why a streamed ZIP rather than JSON plus signed links:** private file links expire within a
minute, so a list of them would be useless by the time it is opened. Streaming keeps memory at one
file (the bucket's 50 MB limit) and starts the download at once. File bytes are capped at 400 MB per
download so the request stays within the 300-second function limit; files past the cap are listed in
`files.json` and stay in the account. **Not yet verified on Vercel:** that a streamed response larger
than the 4.5 MB buffered-response limit is delivered in full. Check this on a preview deployment with
an account that has files before relying on it.

The limit (3 a day) is enforced in the database by `admit_account_export`, so it holds across
function instances.

## Cleanup job

`GET /api/maintenance/account-cleanup` with `Authorization: Bearer <CRON_SECRET>` (the header Vercel
Cron sends). Vercel Cron calls it once a day at 03:17 UTC (`vercel.json`, since November 23, 2026), on
the production deployment only. It logs `account_cleanup_done` with its counts when it did something
and `account_cleanup_deletions_failed` when a deletion could not be finished. It:

- finishes brand moves (`brand_moves_pending`, [workspaces.md](workspaces.md)), then workspace
  deletions, then account deletions, left pending for more than 15 minutes (the person already
  asked for them);
- deletes Storage objects older than a day whose workspace no longer exists (the first part of the
  path; for a person's first workspace that is their account id), or whose project row no longer
  exists (`orphaned_storage_objects`). Files of soft-deleted projects are kept, because those
  projects can still be restored.

Needs `CRON_SECRET` (at least 16 characters) in the environment.

## Tests

- `tests/database/account-deletion.test.ts` (PGlite, full migration history): a person with
  projects, history, paid and active runs, credits, a legacy job, a profile, an export request and
  Storage objects is fully purged while another person's rows are byte-for-byte unchanged; so is a
  person who chose and transformed brand names and saved Identity preferences, in a live project and
  in one in the trash, with the session's foreign key still enforced afterwards; the
  accounting copy holds no id or content; history stays immutable outside the purge, including with
  the setting forged; API roles cannot call the server functions; orphan listing; export rate limit.
- `tests/server/account-deletion.test.ts`: step order, resuming after a failure at every step,
  prefix and stuck-Storage guards, email and freshness checks.
- `tests/api/account-deletion.test.ts`, `tests/server/account-export.test.ts`: routes (origin,
  captured account, no owner in the request), ZIP contents and filtering, size cap, cleanup secret.
