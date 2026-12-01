import { z } from "zod";
import { transferInputSchema } from "@/domain/workspace-transfer";
import { accountAdminClient } from "@/server/account/admin";
import { getVerifiedAccountContext } from "@/server/auth/context";
import { followOwnerEmail } from "@/server/billing/customer-email";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { listTransferCandidates, transferWorkspace } from "@/server/workspaces/transfer";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ workspaceId: string }> };
async function workspaceId(context: RouteContext) {
  const id = z.uuid().safeParse((await context.params).workspaceId);
  if (!id.success) throw new ApiError("not_found");
  return id.data.toLowerCase();
}

/** The members the owner can hand this workspace to. Owner only (anyone else: not found). */
export async function GET(request: Request, context: RouteContext) {
  try {
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    return privateJson({ members: await listTransferCandidates(client, await workspaceId(context)) });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Makes a member the owner. The old owner stays a member; billing follows the new owner. */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const input = await readJson(request, transferInputSchema, 1024);
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    const result = await transferWorkspace(client, await workspaceId(context), input.newOwnerId, (id, email) =>
      followOwnerEmail(accountAdminClient(), id, email),
    );
    return privateJson(result);
  } catch (error) {
    return errorResponse(error);
  }
}
