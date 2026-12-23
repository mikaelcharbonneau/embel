import { getAuthenticatedContext } from "@/server/auth/context";
import { listAiModels } from "@/server/engine/runs";
import { errorResponse, privateJson } from "@/server/http/errors";

export const dynamic = "force-dynamic";

/** The AI models a person can choose now, Embel's default first (docs/ai-models.md). Credits, not prices. */
export async function GET() {
  try {
    return privateJson({ models: await listAiModels(await getAuthenticatedContext()) });
  } catch (error) {
    return errorResponse(error);
  }
}
