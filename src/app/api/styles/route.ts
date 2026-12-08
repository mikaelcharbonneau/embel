import { createStyleRequestSchema } from "@/domain/custom-style-saving";
import { getAuthenticatedContext } from "@/server/auth/context";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { createStyle, listStyles } from "@/server/styles";
export const dynamic = "force-dynamic";

/** The Styles page: the workspace's custom styles (CustomStyleSummary[]), most recently changed first. */
export async function GET(request: Request) {
  try {
    const auth = await getAuthenticatedContext({ signal: request.signal });
    return privateJson({ styles: await listStyles(auth) });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Starts a draft with the id the browser made (`{id}`); the same id again returns the same style. */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const auth = await getAuthenticatedContext({ signal: request.signal });
    const { id } = await readJson(request, createStyleRequestSchema);
    return privateJson(await createStyle(auth, id), 201);
  } catch (error) {
    return errorResponse(error);
  }
}
