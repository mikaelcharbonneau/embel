import { assertNotBotUnlessApp } from "@/server/http/bot-protection";
import { getAuthenticatedContext } from "@/server/auth/context";
import { listGenerations, publicRun, startGenerationSchema } from "@/server/engine/runs";
import { resumeUnstartedRuns, startGeneration, WorkflowStartError } from "@/server/engine/start";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const auth = await getAuthenticatedContext({ projectId: (await context.params).projectId });
    const params = new URL(request.url).searchParams;
    const filter = { kind: params.get("kind") ?? undefined, step: params.get("step") ?? undefined };
    const runs = await listGenerations(auth, (await context.params).projectId, filter, (rows) =>
      resumeUnstartedRuns(auth, rows),
    );
    return privateJson({ runs });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    await assertNotBotUnlessApp(request);
    assertMutationOrigin(request);
    const auth = await getAuthenticatedContext({ projectId: (await context.params).projectId });
    const body = await readJson(request, startGenerationSchema, 32_768);
    const { run } = await startGeneration(auth, (await context.params).projectId, body);
    return privateJson({ run: publicRun(run) }, 202);
  } catch (error) {
    return errorResponse(error instanceof WorkflowStartError ? new ApiError("start_unconfirmed") : error);
  }
}
