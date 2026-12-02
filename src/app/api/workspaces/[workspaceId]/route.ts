import { z } from "zod";
import { renameWorkspaceInputSchema } from "@/domain/workspaces";
import { accountAdminClient } from "@/server/account/admin";
import { getVerifiedAccountContext, requestedWorkspace, resolveWorkspace } from "@/server/auth/context";
import { cancelSubscriptionsForDeletion } from "@/server/billing/account-deletion";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { listWorkspaces, renameWorkspace, withCurrent } from "@/server/workspaces";
import { deleteOwnedWorkspace } from "@/server/workspaces/deletion";

export const dynamic = "force-dynamic";
// Deleting a workspace removes its files through the Storage API, 100 at a time.
export const maxDuration = 300;
type RouteContext = { params: Promise<{ workspaceId: string }> };

async function workspaceId(context: RouteContext) {
  const parsed = z.uuid().safeParse((await context.params).workspaceId);
  if (!parsed.success) throw new ApiError("not_found");
  return parsed.data.toLowerCase();
}

/** Renames a workspace the person owns. */
export async function PATCH(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const id = await workspaceId(context);
    const { name } = await readJson(request, renameWorkspaceInputSchema, 1024);
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    await renameWorkspace(client, id, name);
    const [current, workspaces] = await Promise.all([
      resolveWorkspace(client, await requestedWorkspace().catch(() => null), "fallback"),
      listWorkspaces(client),
    ]);
    const workspace = workspaces.find((entry) => entry.id === id);
    if (!workspace) throw new ApiError("not_found");
    return privateJson({ workspace, ...withCurrent(current, workspaces) });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Deletes a workspace the person owns, with its brands, files, credits and plan. Not their first workspace, which
 * goes only with the account. Answers the workspace the person is in afterwards. */
export async function DELETE(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const id = await workspaceId(context);
    await readJson(request, z.strictObject({}), 1024);
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    await deleteOwnedWorkspace(client, id, accountAdminClient(), cancelSubscriptionsForDeletion);
    const requested = await requestedWorkspace().catch(() => null);
    const [current, workspaces] = await Promise.all([
      resolveWorkspace(client, requested === id ? null : requested, "fallback"),
      listWorkspaces(client),
    ]);
    return privateJson({ deleted: id, ...withCurrent(current, workspaces) });
  } catch (error) {
    return errorResponse(error);
  }
}
