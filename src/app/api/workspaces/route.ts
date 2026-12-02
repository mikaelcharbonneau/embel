import { createWorkspaceInputSchema } from "@/domain/workspaces";
import { getVerifiedAccountContext, requestedWorkspace, resolveWorkspace } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { createWorkspace, listWorkspaces, withCurrent } from "@/server/workspaces";

export const dynamic = "force-dynamic";

/** The person's workspaces and the one this tab works in (as in `GET /api/session`). */
export async function GET(request: Request) {
  try {
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { client } = await getVerifiedAccountContext(request.signal);
    const requested = await requestedWorkspace().catch(() => null);
    const [workspaceId, workspaces] = await Promise.all([
      resolveWorkspace(client, requested, "fallback"),
      listWorkspaces(client),
    ]);
    return privateJson(withCurrent(workspaceId, workspaces));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Creates a workspace the person owns (at most 5) and makes it their current one. */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { name } = await readJson(request, createWorkspaceInputSchema, 1024);
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    const created = await createWorkspace(client, name);
    const workspaces = await listWorkspaces(client);
    const workspace = workspaces.find((entry) => entry.id === created);
    if (!workspace) throw new ApiError("integration_unavailable");
    return privateJson({ workspace, ...withCurrent(created, workspaces) }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
