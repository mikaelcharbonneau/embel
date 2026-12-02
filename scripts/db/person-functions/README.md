# Person functions added by later workspace parts

One module per later part (`part3.mjs`, `part5.mjs`, `part6.mjs`, …) lists the functions and
policies it adds where `auth.uid()` deliberately means the signed-in person, so
`tests/database/workspace-scan.test.ts` allows them. Signatures are written as Postgres prints
`regprocedure` with an empty search path (`public.create_workspace(text)`,
`public.leave_workspace(uuid)`); policies as `<schema.table> <policy name>`. Every export is
optional:

```js
export const personFunctions = { "public.create_workspace(text)": "the creator becomes the owner" };
export const personPolicies = { "public.workspace_invitations invitation_reader_read": "the invited person" };
// Tables with an owner_id or auth_user_id column the part adds:
export const workspaceTables = ["public.example_workspace_table"];
export const personTables = { "public.example_person_table": "why its owner column is a person" };
// Functions only the workspace's owner may call (tests/database/workspace-isolation.test.ts then
// expects a member to be refused exactly like an outsider, instead of answered like the owner):
export const ownerOnlyFunctions = { "public.transfer_workspace_ownership(uuid,uuid)": "owner decision" };
// Functions for members other than the owner (the owner is refused, a member is answered; only the
// outsider is compared with a missing id):
export const memberOnlyFunctions = { "public.leave_workspace(uuid)": "the owner must transfer first" };
```

`scripts/db/workspace-convert.mjs` ignores this directory: it only converts what existed before
part 2's generated migration.
