import { z } from "zod";
import { getVerifiedAccountContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { assertNotBot } from "@/server/http/bot-protection";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { createInviteLink } from "@/server/workspaces/members";

export const dynamic = "force-dynamic";

/** The owner makes the workspace's invite link, or a new one in place of the current link (which stops working).
 * The answer carries the link once; only its hash is kept. */
export async function POST(request: Request, context: { params: Promise<{ workspaceId: string }> }) {
  try {
    await assertNotBot();
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    await readJson(request, z.strictObject({}), 64);
    const { workspaceId } = await context.params;
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    return privateJson(await createInviteLink(client, workspaceId), 201);
  } catch (error) {
    return errorResponse(error);
  }
}
