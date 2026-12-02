import { getAuthenticatedContext } from "@/server/auth/context";
import { errorResponse, privateJson } from "@/server/http/errors";
export const dynamic = "force-dynamic";
import { getHomeAttachmentCapability } from "@/server/home-attachments";
export async function GET() {
  try {
    const auth = await getAuthenticatedContext();
    const policy = await getHomeAttachmentCapability(auth);
    return privateJson({
      // Home files belong to the current workspace; the browser checks this against it.
      ownerId: auth.workspaceId.toLowerCase(),
      policy,
      reason: policy ? null : "Files can’t be added right now. Your prompt is kept.",
    });
  } catch (error) {
    return errorResponse(error);
  }
}
