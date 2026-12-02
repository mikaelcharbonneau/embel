import { accountAdminClient } from "@/server/account/admin";
import {
  accountDeletionInputSchema,
  deleteSignedInAccount,
  getDeletionContext,
  WorkspaceHasMembersError,
} from "@/server/account/deletion";
import { accountDeletionBlockers, workspaceHasMembersResponse } from "@/server/account/deletion-blockers";
import { getVerifiedAccountContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, logServerError, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";
// Rows, files and the Auth user are deleted in this request; a large account takes a while.
export const maxDuration = 300;

/** Permanently deletes the signed-in account. The owner always comes from the
 * verified session; the body only carries the typed email confirmation. */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const input = await readJson(request, accountDeletionInputSchema, 1024);
    const context = await getDeletionContext(request.signal);
    assertExpectedAccount(request, context.user.id);
    await deleteSignedInAccount(context, input.confirmEmail);
    return privateJson({ deleted: true });
  } catch (error) {
    // The workspaces other people use, named so Settings can say what to do with each.
    if (error instanceof WorkspaceHasMembersError) return workspaceHasMembersResponse(error.workspaces);
    return errorResponse(error);
  }
}

/** What has to happen before the account can be deleted: the workspaces it owns that other people belong to. */
export async function GET(request: Request) {
  try {
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { user } = await getVerifiedAccountContext(request.signal);
    assertExpectedAccount(request, user.id);
    const workspaces = await accountDeletionBlockers(accountAdminClient(), user.id).catch((error: unknown) => {
      logServerError("account_deletion_blockers", error);
      throw new ApiError("integration_unavailable");
    });
    return privateJson({ workspaces });
  } catch (error) {
    return errorResponse(error);
  }
}
