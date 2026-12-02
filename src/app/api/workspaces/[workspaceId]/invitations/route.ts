import { inviteByEmailInputSchema } from "@/domain/workspace-members";
import { getVerifiedAccountContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { assertNotBot } from "@/server/http/bot-protection";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { inviteByEmail } from "@/server/workspaces/members";

export const dynamic = "force-dynamic";

/** The owner invites an address. The answer never says whether the address has an Embel account. */
export async function POST(request: Request, context: { params: Promise<{ workspaceId: string }> }) {
  try {
    await assertNotBot();
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { email } = await readJson(request, inviteByEmailInputSchema, 1024);
    const { workspaceId } = await context.params;
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    return privateJson(await inviteByEmail(client, workspaceId, email), 201);
  } catch (error) {
    return errorResponse(error);
  }
}
