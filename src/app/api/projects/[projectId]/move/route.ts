import { z } from "zod";
import { brandMoveInputSchema } from "@/domain/brand-move";
import { accountAdminClient } from "@/server/account/admin";
import { getVerifiedAccountContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { moveBrand, readBrandMove } from "@/server/workspaces/brand-move";

export const dynamic = "force-dynamic";
// The brand's files are copied, the brand re-keyed and the old files deleted in this request.
export const maxDuration = 300;

type RouteContext = { params: Promise<{ projectId: string }> };
async function projectId(context: RouteContext) {
  const id = z.uuid().safeParse((await context.params).projectId);
  if (!id.success) throw new ApiError("not_found");
  return id.data.toLowerCase();
}

/** Moves the brand to another workspace (or resumes its unfinished move there). The database checks, with the
 * person's own login, that they own the brand's workspace and belong to the target. */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const input = await readJson(request, brandMoveInputSchema, 1024);
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    const move = await moveBrand(client, await projectId(context), input.targetWorkspaceId.toLowerCase(), () =>
      accountAdminClient(),
    );
    return privateJson({ move });
  } catch (error) {
    return errorResponse(error);
  }
}

/** The brand's latest move, for a member of the workspace it left or joined; `move` is null when there is none. */
export async function GET(request: Request, context: RouteContext) {
  try {
    const { client, user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    return privateJson({ move: await readBrandMove(client, await projectId(context)) });
  } catch (error) {
    return errorResponse(error);
  }
}
