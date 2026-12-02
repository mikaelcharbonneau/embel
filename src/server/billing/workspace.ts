import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getVerifiedAccountContext } from "../auth/context";
import { ApiError } from "../http/errors";

/**
 * The person and the workspace a billing request acts in. Until part 3's workspace context is merged, the
 * workspace is the person's first one (its id is the account's id); afterwards this is
 * `getAuthenticatedContext({ signal })`, which reads the `X-Embel-Workspace` header and checks membership.
 */
export async function billingContext(request: Request) {
  const { client, user } = await getVerifiedAccountContext(request.signal);
  return { client, userId: user.id, workspaceId: user.id };
}

const authorizationSchema = z.strictObject({ workspaceId: z.uuid(), email: z.string().max(320).nullable() });

/** What Checkout and the portal need about a workspace whose billing the signed-in person may manage. */
export type WorkspaceBilling = { id: string; email: string | null };

/**
 * Checkout and the portal are the workspace owner's (`public.authorize_workspace_billing`, with the person's own
 * login). The database refuses everyone but the owner alike ("not found"). The workspace comes from the request's
 * workspace context, which has already refused a workspace the person does not belong to (or one being deleted),
 * so a refusal here means a member: 403 `workspace_owner_required`. Answers the workspace and its owner's email,
 * where Stripe sends receipts.
 */
export async function authorizeWorkspaceBilling(
  client: SupabaseClient,
  workspaceId: string,
): Promise<WorkspaceBilling> {
  const { data, error } = await client.rpc("authorize_workspace_billing", { p_workspace_id: workspaceId });
  if (error) {
    if (error.code === "P0002") throw new ApiError("workspace_owner_required");
    if (error.code === "42501") throw new ApiError("unauthenticated");
    throw new ApiError("integration_unavailable");
  }
  const parsed = authorizationSchema.safeParse(data);
  if (!parsed.success || parsed.data.workspaceId.toLowerCase() !== workspaceId.toLowerCase()) {
    throw new ApiError("integration_unavailable");
  }
  return { id: parsed.data.workspaceId.toLowerCase(), email: parsed.data.email || null };
}
