import { getVerifiedAccountContext, requestedWorkspace, resolveWorkspace } from "@/server/auth/context";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { listWorkspaces, withCurrent } from "@/server/workspaces";
import { SESSION_STATE_HEADER } from "@/components/auth/session-state";

export const dynamic = "force-dynamic";

/** Who is signed in, the workspaces they belong to, and the one this tab works in: the workspace the tab names in
 * `X-Embel-Workspace` while they still belong to it, else the one they chose last, else their first. */
export async function GET(request: Request) {
  try {
    const { client, user } = await getVerifiedAccountContext();
    // A damaged header is ignored here: the session check is how a tab finds its way back to a workspace.
    const requested = await requestedWorkspace().catch(() => null);
    const [workspaceId, workspaces] = await Promise.all([
      resolveWorkspace(client, requested, "fallback"),
      listWorkspaces(client),
    ]);
    return privateJson({ user: { id: user.id }, ...withCurrent(workspaceId, workspaces) });
  } catch (error) {
    // The app shell only asks whether someone is signed in. It opts in to an
    // ordinary signed-out answer, so a visitor's page load doesn't log a failed
    // request. Every other caller keeps the 401 it uses to expire a session.
    if (
      request.headers.get(SESSION_STATE_HEADER) === "1" &&
      error instanceof ApiError &&
      error.code === "unauthenticated"
    ) {
      return privateJson({ authenticated: false });
    }
    return errorResponse(error);
  }
}
