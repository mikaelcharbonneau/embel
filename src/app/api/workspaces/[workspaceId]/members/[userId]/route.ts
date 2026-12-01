import { getVerifiedAccountContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin } from "@/server/http/request";
import { removeMember } from "@/server/workspaces/members";

export const dynamic = "force-dynamic";

/** The owner removes a member; a member naming themselves leaves. The owner can do neither to themselves. */
export async function DELETE(request: Request, context: { params: Promise<{ workspaceId: string; userId: string }> }) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { workspaceId, userId } = await context.params;
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    return privateJson(await removeMember(client, workspaceId, userId, user.id));
  } catch (error) {
    return errorResponse(error);
  }
}
