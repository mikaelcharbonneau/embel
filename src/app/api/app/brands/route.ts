import { z } from "zod";
import { promptProjectInput } from "@/domain/guided-start";
import { getAuthenticatedContext } from "@/server/auth/context";
import { createProject } from "@/server/data/projects";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";

const startSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(12_000),
  // The app's own key for this start: a retry with the same key returns the same brand.
  requestKey: z.uuid(),
});

/**
 * Starts a brand from one prompt, for the iPhone app (see docs/iphone-app-access.md). The project is saved
 * exactly as the website's Home saves it, with competitor research as the first turn of the interview; the
 * app then asks for that research through `POST /api/projects/{id}/generations`, as the project page does.
 * This route starts no AI work and spends nothing.
 */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const auth = await getAuthenticatedContext();
    assertExpectedAccount(request, auth.userId);
    const { prompt, requestKey } = await readJson(request, startSchema, 64_000);
    const project = await createProject(auth, { ...promptProjectInput(prompt), requestKey });
    return privateJson({ project }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
