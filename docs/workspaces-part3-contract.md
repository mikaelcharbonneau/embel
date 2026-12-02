# Workspaces, part 3: the contract later parts build on

December 2, 2026. How a route finds the workspace it acts in, how the browser names it, and where parts 4 to 6 plug
into Workspace settings. Background and owner decisions: [workspaces.md](workspaces.md).

## Words

- **Person**: the signed-in account (`auth.uid()`, `userId`). Daily limits, the profile, sign-in checks and the
  `X-Embel-Account` write fence are per person.
- **Workspace**: what owns the data (`owner_id`, the first segment of storage paths `<workspace>/<project>/…`,
  credits, plan). Never assume a workspace id equals a person id: from part 3 on, a new account's first workspace has a
  random id.

## Server: the workspace a route acts in

`src/server/auth/context.ts`:

```ts
getAuthenticatedContext(scope?: { projectId?: unknown; signal?: AbortSignal })
  : Promise<{ client: SupabaseClient; userId: string; workspaceId: string }>
type AuthenticatedContext = Awaited<ReturnType<typeof getAuthenticatedContext>>;
```

- **Workspace routes** (no brand in the path: Projects, Library, Home, credits, billing, usage, jobs…) call
  `getAuthenticatedContext()`. The workspace is the one the browser names in the `X-Embel-Workspace` header, checked
  for membership with `public.current_workspace(p_requested)`. Without the header it is the person's current
  workspace (the one they last chose, else their first). A header naming a workspace the person no longer belongs to
  (removed, or deleted in another tab) is refused with **409 `workspace_unavailable`**, never answered for another
  workspace; a header that is not a uuid is 422 `invalid_input`.
- **Brand routes** (`/api/projects/[projectId]/…`) call `getAuthenticatedContext({ projectId: (await context.params).projectId })`.
  They act in the **brand's own** workspace (read with the person's login, so row security decides), whatever the
  header says; an unknown or foreign brand is 404. The browser then switches to that workspace.
- Rows read by their own id (asset versions for downloads, previews and logo exports) take the workspace from the
  row; row security and the Storage policy check membership.
- Use `auth.workspaceId` for every `owner_id` filter, storage path and `p_workspace_id` argument. Use `auth.userId`
  only for person things. `tests/server/workspace-owner-scan.test.ts` fails on `"owner_id", auth.userId`,
  `` `${auth.userId}/ `` and similar in `src`.
- Owner-only actions: `await assertWorkspaceOwner(auth)` (404 `not_found` for a member, as for a stranger).
- Routes about the person only (admin, account): `getPersonContext()` (`{ client, userId }`, no workspace lookup).
- Lower-level helpers, for routes that already hold a client: `requestedWorkspace()` (the header, or null) and
  `resolveWorkspace(client, requested, "strict" | "fallback")`.
- Writes keep `assertMutationOrigin(request)` and `assertExpectedAccount(request, auth.userId)`
  (`src/server/http/account-fence.ts`, the person fence).

## Browser: naming the workspace

- `useAccountSession().session`, when ready: `{ status: "ready", userId, workspaceId, generation }`
  (`VerifiedAccount`). The person's list is beside it, `useAccountSession().workspaces` (`WorkspaceSummary[]` from
  `src/domain/workspaces.ts`: `id, name, role: "owner" | "member", first, memberCount`), so a rename or a new
  workspace doesn't start a new generation. `currentWorkspace(session, workspaces)` finds the current one.
- `switchWorkspace(id)` moves the tab at once (a new generation: responses that started in the previous workspace
  are dropped, since `isCurrent(account)` turns false, and per-account caches are emptied) and saves the choice
  (`PUT /api/workspaces/current`). `updateWorkspaces(list, workspaceId?)` takes the list a create, rename or delete
  answered, and moves to `workspaceId` when given. `followWorkspace(owner)` is for brand pages: a brand answered for
  another of the person's workspaces moves the tab there (the page reads again); it returns false for the tab's own
  workspace or an unknown one (then the usual mismatch handling applies).
- `isCurrent` and `expire` take an `AccountFence` (`{ userId, generation }`).
- `accountRequest` (`src/components/workspace/account-api.ts`) sends `X-Embel-Workspace` on every request: the
  `workspaceId` option when given, else the session's current workspace. Code that calls `fetch` itself adds
  `workspaceHeaders(account)`.
- Workspace data is compared with `account.workspaceId`, never `account.userId` (for example
  `project.owner_id === account.workspaceId`). Drafts that belong to the person stay keyed by `userId`.
- A 409 `workspace_unavailable` makes the session check again; it then lands in the person's current workspace.
- Switching from a brand page opens Home (`leavesBrandPage` in `src/components/workspaces/workspace-client.ts`):
  the brand belongs to the previous workspace.
- Tests: `tests/client/session-stand-in.ts` fills `workspaceId` (the account's id when a fixture names none, like an
  account from before part 3), the list and stable callbacks; `tests/helpers/session-reply.ts` and
  `signedInSession` in `tests/e2e/account-check.ts` build signed-in `/api/session` answers. New tests use a workspace
  id different from the person's (`SIGNED_IN_PERSON` in `tests/helpers/workspace-person.ts` for server tests).

## API

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/session` | | `{ user: { id }, workspaceId, workspaces }` |
| `GET /api/workspaces` | | `{ workspaceId, workspaces }` |
| `POST /api/workspaces` | `{ name }` | 201 `{ workspace, workspaceId, workspaces }`; the new workspace becomes current. 409 `workspace_limit` past 5 owned |
| `PATCH /api/workspaces/[workspaceId]` | `{ name }` | `{ workspace, workspaceId, workspaces }`; owner only |
| `DELETE /api/workspaces/[workspaceId]` | `{}` | `{ deleted, workspaceId, workspaces }`; owner only, 409 `first_workspace` for the first workspace |
| `PUT /api/workspaces/current` | `{ workspaceId }` | `{ workspaceId, workspaces }` |

Writes need the same origin and `X-Embel-Account`. Schemas: `src/domain/workspaces.ts`.

## Database (`supabase/migrations/20261202110000_workspaces_switcher.sql`)

- `account_profiles.current_workspace_id` (choosing one does not advance the profile revision).
- `public.list_my_workspaces()`: `id, name, role, first, member_count`; `public.current_workspace(p_requested uuid
  default null)`; `public.set_current_workspace(p_workspace_id)`; `public.create_workspace(p_name)`;
  `public.rename_workspace(p_workspace_id, p_name)` (owner).
- Deletion: `public.request_workspace_deletion(p_workspace_id)` (owner, not the first workspace), then server-only
  `workspace_deletion_begin`, `workspace_deletion_purge`, `account_storage_objects` (files under `<workspace>/`),
  `account_deletion_files_removed`, `workspace_deletion_complete`, `workspace_deletions_pending`,
  `account_owned_workspaces`. A workspace being deleted (`workspaces.deletion_requested_at`) is hidden at once.
- Server: `src/server/workspaces/deletion.ts` (`runWorkspaceDeletion`), reused by account deletion and the daily
  clean-up job.

## Workspace settings: where parts 4 to 6 plug in

`src/components/workspaces/workspace-settings-panel.tsx` renders, in order: Name, **Plan and credits** (part 4),
**Members and invitations** (part 5), **Transfer ownership** (part 6), Delete workspace. `WorkspaceSettingsPanel`
takes each later section as a render prop, `plan`, `members` and `transfer`, each
`(props: WorkspaceSectionProps) => ReactNode` with `WorkspaceSectionProps = { account: VerifiedAccount; workspace:
WorkspaceSummary }`; the places are marked in the panel. Settings (`src/components/workspace/settings-workspace.tsx`)
renders `<WorkspaceSettingsPanel />` in its Workspace tab: plug a section in there, for example
`<WorkspaceSettingsPanel members={(props) => <MembersSection {...props} />} />`. Until a part ships, its place shows
nothing. The switcher's "Workspace settings" opens that tab (`openSettingsTab("workspace")`, or a link to
`/settings?tab=workspace`).

## Release notes for parts 4 to 6

- Hash-pinned functions: part 3 changes none of them. Part 2's old hashes stay accepted until a later release.
- Billing: `POST /api/billing/checkout` and `/api/billing/portal` already act for the request's workspace, owner only
  (`assertWorkspaceOwner`); the Stripe customer's metadata `embel_owner_id` is the workspace. Part 4 replaced the
  check with `public.authorize_workspace_billing`, which answers a member 403 `workspace_owner_required`
  ([payments.md](payments.md), "The workspace pays").
- `fluid_private.first_workspace()` finds the person's first workspace by lookup (their Free-allowance workspace they
  created, while they belong to it), so part 2's old signatures keep working for new accounts with random ids.
