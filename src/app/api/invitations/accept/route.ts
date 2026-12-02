import { invitationTokenInputSchema } from "@/domain/workspace-members";
import { getVerifiedAccountContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { assertNotBot } from "@/server/http/bot-protection";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { acceptInvitation } from "@/server/workspaces/members";

export const dynamic = "force-dynamic";

/** The signed-in person joins the workspace. The database checks expiry, single use, the confirmed email of an
 * email invitation and the plan's limit, under the workspace's member lock. */
export async function POST(request: Request) {
  try {
    await assertNotBot();
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { token } = await readJson(request, invitationTokenInputSchema, 256);
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    return privateJson(await acceptInvitation(client, token));
  } catch (error) {
    return errorResponse(error);
  }
}
