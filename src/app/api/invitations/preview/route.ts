import { invitationTokenInputSchema } from "@/domain/workspace-members";
import { accountAdminClient } from "@/server/account/admin";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { previewInvitation } from "@/server/workspaces/members";

export const dynamic = "force-dynamic";

/**
 * What the accept page shows before anyone signs in: the workspace's name, who invited, the kind and whether the
 * invitation can still be used. A POST so the token stays out of addresses and logs. The lookup runs on the server
 * with the service role; anonymous database calls never see invitations.
 */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { token } = await readJson(request, invitationTokenInputSchema, 256);
    return privateJson({ invitation: await previewInvitation(accountAdminClient(), token) });
  } catch (error) {
    return errorResponse(error);
  }
}
