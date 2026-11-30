import { z } from "zod";
import { getAuthenticatedContext } from "@/server/auth/context";
import { addInspirationReference, getAdminInspiration, updateInspirationReferences } from "@/server/admin/inspiration";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { errorResponse, privateJson } from "@/server/http/errors";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    return privateJson(await getAdminInspiration(await getAuthenticatedContext()));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const auth = await getAuthenticatedContext();
    // The body is checked after the admin check, so other accounts only ever see "not found".
    return privateJson(await addInspirationReference(auth, await readJson(request, z.unknown(), 32_768)), 201);
  } catch (error) {
    return errorResponse(error);
  }
}
/** The same change for several entries: remove or put back, add tags, or move them together. */
export async function PATCH(request: Request) {
  try {
    assertMutationOrigin(request);
    const auth = await getAuthenticatedContext();
    return privateJson(await updateInspirationReferences(auth, await readJson(request, z.unknown(), 65_536)));
  } catch (error) {
    return errorResponse(error);
  }
}
