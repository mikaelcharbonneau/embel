# Workspace members and invitations

_December 2, 2026. Workspaces, part 5 ([workspaces.md](workspaces.md))._

People join a workspace in two ways, both chosen by the owner on December 1, 2026:

- **Email invitation.** The owner types an address; Embel emails a link. The person signs in, or
  creates an account, **with that address** and accepts. Used once.
- **Invite link.** The owner makes a link and shares it however they like. Anyone signed in who has
  it can join until it expires. The owner can turn it off or replace it (the old one stops working).

Both expire **7 days** after they are made. Members see each other's names and emails.

## Places on the plan

A plan's limit counts the owner: Free 1, Pro 3, Studio 10 (`fluid_private.plans.max_members`). The
workspace's plan is its credit account's (`credit_accounts.plan_id`), Free when it has none.

- **Pending email invitations hold a place** until they are accepted, cancelled or expire. A link
  holds none.
- The owner can't invite (by email or by making a link) while members plus pending invitations fill
  the plan. Inviting the same address again replaces its pending invitation, so it never needs a
  second place.
- Accepting checks again, under the workspace's member lock: two people accepting the last place at
  the same time can't both join.
- **After a downgrade nobody is removed**, but the workspace can't invite until it fits.
- The Members section says "N of M people on the Pro plan", with pending invitations counted, and,
  when the plan is full, why inviting waits (with a link to Plans; credits and plan names only).

## Who can do what

| Action | Who | Route |
| --- | --- | --- |
| See members (name, email, role) and the places used | Any member | `GET /api/workspaces/[workspaceId]/members` |
| See pending invitations and whether a link is on | Owner | same answer (`invitations`, `link`; null for members) |
| Invite by email | Owner | `POST /api/workspaces/[workspaceId]/invitations` `{ email }` |
| Make or replace the invite link | Owner | `POST /api/workspaces/[workspaceId]/invitations/link` `{}` |
| Cancel an invitation or turn off the link | Owner | `DELETE /api/workspaces/[workspaceId]/invitations/[invitationId]` |
| Remove a member (never the owner) | Owner | `DELETE /api/workspaces/[workspaceId]/members/[userId]` |
| Leave (not the owner: transfer first; never the only workspace) | Member | `DELETE /api/workspaces/[workspaceId]/members/[their own id]` |
| See an invitation before signing in | Anyone with the token | `POST /api/invitations/preview` `{ token }` |
| Accept | Signed in, confirmed email | `POST /api/invitations/accept` `{ token }` |

The workspace comes from the path; the database checks membership and ownership. A member asking
for an owner action, or anyone outside the workspace, is told "not found". Writes check the app's
origin and the `X-Embel-Account` person fence. Removing or leaving takes effect at once; brands,
files and runs the person made stay in the workspace.

**Everyone keeps a workspace.** A person with no workspace can't use the app (`/api/session` answers
409), so nobody can leave their only workspace (`last_workspace`; it can happen only after their own
first workspace was transferred away). The owner can always remove a member; someone removed from
their only workspace gets a new, empty "My workspace" of their own (part 3's first-workspace rule; the
Free plan's monthly credits only if they never had them).

After removing someone, the section reads the person's workspace list again (member counts in the
switcher). After leaving, the tab moves to where the person is now (`GET /api/workspaces` without a
workspace header, then part 3's `updateWorkspaces`) and Projects opens.

## Tokens

- 32 random bytes (`crypto.randomBytes`), base64url (43 characters). Only the token's **SHA-256** is
  stored and sent to the database.
- The link is `${getApplicationOrigin()}/invite#t=<token>`. The token sits in the **fragment**,
  which browsers never send to a server or in a referrer. The page reads it and removes it from the
  address bar; preview and accept take it in a POST body. Tokens are never logged (tests check this).
- An invite link's token is shown **once**, when it is made. Afterwards the owner sees only that a
  link is on and until when; to copy one again they make a new link.
- An email invitation's own link is shown to the owner only when the email could not be sent (no
  email service in this environment, or sending failed), so they can pass it on. It works only for
  the invited address.

## The email

`src/server/email/invitation-email.ts`, sent through `sendEmail` (`src/server/email/send.ts`: Resend
in Vercel production with `RESEND_API_KEY`, the local Mailpit with `EMBEL_LOCAL_MAILPIT_URL`, nothing
in previews). Plain text and simple HTML; the inviter's and workspace's names are cleaned of control
characters and escaped. It says what a workspace is (brands built together, shared monthly credits),
never money. The idempotency key is `workspace-invitation-<invitation id>`, so a repeated send of
one invitation sends one email; "Send again" makes a new invitation (and email).

**No account-existence leak.** Inviting never looks the address up outside the workspace's own
members, and the answer is the same whether or not the address has an Embel account. "Already in
the workspace" is said only for the workspace's own members, whom the owner already sees.

## The accept page, `/invite`

1. Reads the token from `#t=…`, removes it from the address, and keeps it in this browser
   (`src/components/invitations/pending-invitation.ts`, local storage, at most a day and never past
   the invitation's expiry). Local storage, not session storage, because a new account's
   confirmation link opens in a new tab.
2. Shows the preview: workspace name, who invited, and for an email invitation the address masked
   (`j•••@e•••.com`). The preview runs on the server with the service role; anonymous database
   calls never see invitations.
3. Signed out: **Sign in** or **Create account**. Sign-in (email or Google, Apple, ChatGPT) then lands
   on `/invite` instead of Projects; `/invite` is an allowed provider destination.
4. Signed in: **Accept**. Joining makes the workspace the person's current one; the page reads the
   workspace list, moves the session into the joined workspace (part 3's `updateWorkspaces`) and opens
   Projects. The kept token is forgotten.
5. Truthful states: expired, cancelled, already used, workspace full, unknown link, and a wrong
   account ("sent to j•••@e•••.com", with Sign out, the invitation kept).

## Database (`supabase/migrations/20261202130000_workspace_invitations.sql`)

- `public.workspace_invitations`: workspace (cascade), kind `email` | `link`, lower-cased email,
  `token_hash` (unique), `invited_by` and `accepted_by` (auth.users, no cascade: the account purge
  clears them), created, expires, accepted, revoked. At most one live link per workspace and one live
  invitation per address. RLS forced, no grants.
- Any member: `public.list_workspace_members` (the same answer for the owner and a member),
  `leave_workspace` (not the owner). Owner only: `list_workspace_invitations`, `invite_workspace_member`,
  `create_workspace_invite_link`, `revoke_workspace_invitation`, `remove_workspace_member`. Any
  signed-in person: `accept_workspace_invitation`. Server only (service_role):
  `workspace_invitation_preview`. Part 2's scans know them from `scripts/db/person-functions/part5.mjs`
  (where `auth.uid()` is the person, which are owner-only, and that leaving is member-only).
- Every change takes `pg_advisory_xact_lock(hashtextextended('embel_workspace_members:' || workspace, 0))`.
- Daily caps per workspace: 20 email invitations and 20 links.
- Joining in any way also uses up the person's own pending email invitation to that workspace.

## Abuse protection

The routes that create invitations and accept one are in BotID's list
(`src/domain/bot-protected-routes.ts`). WAF rate-limit rules for the release lead are in
[security-rate-limits.md](security-rate-limits.md#workspace-invitations-two-more-rules).

## Code and tests

- Server: `src/server/workspaces/members.ts`, `src/server/email/invitation-email.ts`, routes under
  `src/app/api/workspaces/[workspaceId]/{members,invitations}` and `src/app/api/invitations`.
- Browser: `src/components/workspaces/workspace-members-section.tsx` (Workspace settings),
  `workspace-members-client.ts`, `src/app/invite/page.tsx`, `src/components/invitations/`. Settings
  mounts the section through the panel's render prop:
  `<WorkspaceSettingsPanel members={(props) => <WorkspaceMembersSection {...props} />} />` in
  `src/components/workspace/settings-workspace.tsx`.
- Tests: `tests/database/workspace-invitations.test.ts`, `tests/api/workspace-members-routes.test.ts`,
  `tests/server/workspace-invitations.test.ts`, `tests/client/workspace-members-section.test.tsx`,
  `tests/client/invitation-page.test.tsx`, `tests/client/pending-invitation.test.ts`,
  `tests/e2e/invite.spec.ts` (stubbed), part 2's `workspace-scan` and `workspace-isolation` tests
  through `scripts/db/person-functions/part5.mjs`, and the reviewed grant lists
  (`workspaceMemberFunctions` in `tests/qa/client-functions.ts`, the preview among the server's functions in
  `tests/qa/database-adversarial.test.ts`, which also calls each client function with another person's ids), and
  the browser journey `tests/journey/shared-workspace.spec.ts`: a real invitation email read from the local
  stack's Mailpit, accepted by a second account, which opens the shared brand and works on it.

## Release

1. Apply `20261202130000_workspace_invitations.sql` (after parts 2 and 3's migrations), then deploy the
   code: the routes call its functions. The migration replaces `public.account_deletion_purge` (part
   3's body plus two statements); a later part that replaces the purge again must keep them.
2. Add the two WAF rules in [security-rate-limits.md](security-rate-limits.md#workspace-invitations-two-more-rules).
3. Email: `RESEND_API_KEY` is already set on Vercel Production; previews never send (the owner gets the
   invitation's link to pass on instead).
