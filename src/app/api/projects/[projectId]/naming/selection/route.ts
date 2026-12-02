import { selectProjectNameSchema } from "@/domain/project-naming";
import { getAuthenticatedContext } from "@/server/auth/context";
import { selectProjectName } from "@/server/data/project-naming";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ projectId: string }> };
export async function POST(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    const auth = await getAuthenticatedContext({ projectId: (await context.params).projectId });
    const input = await readJson(request, selectProjectNameSchema, 2_048);
    return privateJson(await selectProjectName(auth, (await context.params).projectId, input));
  } catch (error) {
    return errorResponse(error);
  }
}
