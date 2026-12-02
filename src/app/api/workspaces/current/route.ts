import { switchWorkspaceInputSchema } from "@/domain/workspaces";
import { getVerifiedAccountContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { listWorkspaces, rememberWorkspace, withCurrent } from "@/server/workspaces";

export const dynamic = "force-dynamic";

/** Remembers the workspace the person switched to, so their next visit (and a tab without one) opens there. */
export async function PUT(request: Request) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { workspaceId } = await readJson(request, switchWorkspaceInputSchema, 1024);
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    const chosen = await rememberWorkspace(client, workspaceId.toLowerCase());
    return privateJson(withCurrent(chosen, await listWorkspaces(client)));
  } catch (error) {
    return errorResponse(error);
  }
}
