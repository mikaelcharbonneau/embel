import { getVerifiedAccountContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin } from "@/server/http/request";
import { revokeInvitation } from "@/server/workspaces/members";

export const dynamic = "force-dynamic";

/** The owner cancels an email invitation or the invite link. */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ workspaceId: string; invitationId: string }> },
) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { workspaceId, invitationId } = await context.params;
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    return privateJson(await revokeInvitation(client, workspaceId, invitationId));
  } catch (error) {
    return errorResponse(error);
  }
}
