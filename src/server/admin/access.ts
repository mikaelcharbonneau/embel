import "server-only";
import type { AuthenticatedContext } from "@/server/auth/context";
import { ApiError } from "@/server/http/errors";

/** Whether this account may use the admin area (docs/admin.md). The database keeps the
 * list of admin accounts and checks it again inside every admin function. Before the
 * admin migration is applied the check function is missing, and nobody is an admin. */
export async function hasAdminAccess(auth: AuthenticatedContext): Promise<boolean> {
  const result = await auth.client.rpc("get_admin_access");
  if (result.error) {
    if (["PGRST202", "42883"].includes(result.error.code)) return false;
    throw new ApiError("integration_unavailable");
  }
  return result.data === true;
}

/** Admin routes answer "not found" to everyone else, like any page that is not theirs. */
export async function requireAdmin(auth: AuthenticatedContext): Promise<void> {
  if (!(await hasAdminAccess(auth))) throw new ApiError("not_found");
}
