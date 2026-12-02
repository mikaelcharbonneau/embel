import { getVerifiedAccountContext } from "@/server/auth/context";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { readWorkspaceMembers } from "@/server/workspaces/members";

export const dynamic = "force-dynamic";

/** The workspace's members (any member), with its pending invitations and invite link for the owner. The database
 * checks membership; a workspace the person doesn't belong to is not found. */
export async function GET(request: Request, context: { params: Promise<{ workspaceId: string }> }) {
  try {
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { workspaceId } = await context.params;
    const { client, user } = await getVerifiedAccountContext(request.signal);
    return privateJson(await readWorkspaceMembers(client, workspaceId, user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
