import { getAuthenticatedContext } from "@/server/auth/context";
import { hasAdminAccess } from "@/server/admin/access";
import { errorResponse, privateJson } from "@/server/http/errors";
export const dynamic = "force-dynamic";
/** Whether the signed-in account may open the admin area. The account menu asks once. */
export async function GET() {
  try {
    return privateJson({ admin: await hasAdminAccess(await getAuthenticatedContext()) });
  } catch (error) {
    return errorResponse(error);
  }
}
