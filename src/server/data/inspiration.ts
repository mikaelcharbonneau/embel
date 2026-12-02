import "server-only";
import { z } from "zod";
import {
  INSPIRATION_REFERENCE_LIMIT,
  inspirationCatalog,
  inspirationCatalogStateSchema,
  inspirationMutationSchema,
  inspirationOverviewSchema,
  resolveInspirationCatalog,
  sameInspirationChoice,
  type InspirationCatalogState,
  type InspirationOverview,
} from "@/domain/inspiration";
import type { AuthenticatedContext } from "@/server/auth/context";
import { ApiError } from "@/server/http/errors";

function uuid(value: string) {
  const result = z.uuid().safeParse(value);
  if (!result.success) throw new ApiError("not_found");
  return result.data.toLowerCase();
}
/** An admin's changes to the catalog (docs/admin.md). Undefined means the shipped catalog:
 * nothing was changed, or the read failed or its database function is not installed yet.
 * A failed read must never fail the overview it accompanies. */
export async function readInspirationCatalogState(
  auth: AuthenticatedContext,
): Promise<InspirationCatalogState | undefined> {
  try {
    const result = await auth.client.rpc("get_inspiration_catalog_edits");
    const parsed = inspirationCatalogStateSchema.safeParse(result.error ? null : result.data);
    return parsed.success && (parsed.data.edits.length || parsed.data.added.length) ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
async function call(
  auth: AuthenticatedContext,
  projectId: string,
  name: string,
  args: Record<string, unknown>,
  catalog: Promise<InspirationCatalogState | undefined> | InspirationCatalogState | undefined,
): Promise<InspirationOverview> {
  const [result, state] = await Promise.all([auth.client.rpc(name, args), catalog]);
  if (result.error) {
    if (result.error.code === "P0002") throw new ApiError("not_found");
    if (["PT409", "40001", "23505"].includes(result.error.code)) throw new ApiError("conflict");
    if (["22023", "23514", "22P02"].includes(result.error.code)) throw new ApiError("invalid_input");
    throw new ApiError("integration_unavailable");
  }
  // The catalog state rides beside the database's answer, so saved likes on uploaded
  // entries are checked against their descriptors like any shipped entry.
  const data: unknown = result.data;
  const parsed = inspirationOverviewSchema.safeParse(
    state && data && typeof data === "object" ? { ...data, catalog: state } : data,
  );
  if (!parsed.success) throw new ApiError("integration_unavailable");
  if (parsed.data.ownerId !== auth.workspaceId || parsed.data.projectId !== projectId) throw new ApiError("not_found");
  return parsed.data;
}
export async function getProjectInspiration(auth: AuthenticatedContext, id: string) {
  const projectId = uuid(id);
  const overview = await call(
    auth,
    projectId,
    "get_project_inspiration",
    { p_project_id: projectId },
    readInspirationCatalogState(auth),
  );
  return withAvailableReferences(auth, overview);
}
async function withAvailableReferences(
  auth: AuthenticatedContext,
  overview: InspirationOverview,
): Promise<InspirationOverview> {
  // Additive rollout: new references remain browseable but unsaveable until their
  // immutable catalog rows are installed. Old web clients keep their old RPC shape.
  const catalog = resolveInspirationCatalog(overview.catalog);
  const fallback = {
    ...overview,
    availableReferenceIds: inspirationCatalog.filter((item) => !item.availableSince).map((item) => item.id),
  };
  try {
    const available = await auth.client.rpc("get_inspiration_reference_ids");
    const ids = z
      .array(z.uuid())
      .max(INSPIRATION_REFERENCE_LIMIT)
      .safeParse(available.error ? null : available.data);
    return ids.success
      ? {
          ...overview,
          availableReferenceIds: ids.data.filter((id) => catalog.base(id)),
        }
      : fallback;
  } catch {
    // Optional discovery must never turn an acknowledged selection write into
    // an apparently failed save or encourage replay of a completed mutation.
    return fallback;
  }
}
export async function setProjectInspiration(auth: AuthenticatedContext, id: string, reference: string, value: unknown) {
  const projectId = uuid(id),
    referenceId = uuid(reference),
    parsed = inspirationMutationSchema.safeParse(value);
  if (!parsed.success) throw new ApiError("invalid_input");
  // A shipped reference is checked before any database call; only an unknown id may be an uploaded one.
  const shipped = resolveInspirationCatalog().base(referenceId);
  const loaded = shipped ? undefined : await readInspirationCatalogState(auth);
  const design = shipped ?? resolveInspirationCatalog(loaded).base(referenceId);
  if (!design || parsed.data.elements.some((element) => !design.elements.includes(element)))
    throw new ApiError("invalid_input");
  const state = shipped ? readInspirationCatalogState(auth) : loaded;
  const result = await call(
    auth,
    projectId,
    "set_project_inspiration_reaction",
    { p_project_id: projectId, p_reference_id: referenceId, p_input: parsed.data },
    state,
  );
  const choice = result.choices.find((item) => item.referenceId === referenceId);
  if (
    result.projectRevision !== parsed.data.expectedProjectRevision ||
    !choice ||
    choice.revision !== parsed.data.expectedRevision + 1 ||
    !sameInspirationChoice(choice, parsed.data)
  )
    throw new ApiError("integration_unavailable");
  return withAvailableReferences(auth, result);
}
