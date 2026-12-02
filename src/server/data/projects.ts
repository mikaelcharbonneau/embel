import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { contextSnapshotSchema, createProjectInputSchema } from "@/domain/projects";
import {
  accountProjectSchema,
  accountProjectSummarySchema,
  accountRevisionSchema,
  updateProjectInputSchema,
} from "@/domain/project-api";
import type { AuthenticatedContext } from "../auth/context";
import { ApiError } from "../http/errors";
import { projectDisplayName, readProjectDisplayNames } from "./project-display-names";

const storedProjectSchema = accountProjectSummarySchema;
const storedRevisionSchema = accountRevisionSchema;
const projectColumns =
  "id,owner_id,scope,title,current_revision,created_at,deleted_at,lifecycle_version,deletion_requested_at";

/** Hash validated context, whose schema fixes key order and fills explicit defaults. */
function contextHash(context: z.output<typeof contextSnapshotSchema>): string {
  return createHash("sha256").update(JSON.stringify(context)).digest("hex");
}

function databaseError(error: { code?: string } | null): void {
  if (!error) return;
  if (error.code === "P0002") throw new ApiError("not_found");
  if (error.code === "23505" || error.code === "40001" || error.code === "PT409") throw new ApiError("conflict");
  if (["23514", "23502", "22023"].includes(error.code ?? "")) throw new ApiError("invalid_input");
  throw new ApiError("integration_unavailable");
}

export async function listProjects(auth: AuthenticatedContext) {
  const { data, error } = await auth.client
    .from("projects")
    .select(projectColumns)
    .eq("owner_id", auth.workspaceId)
    .is("deleted_at", null)
    .is("deletion_requested_at", null)
    .order("created_at", { ascending: false })
    .limit(100);
  databaseError(error);
  const projects = z.array(storedProjectSchema).parse(data);
  // Lists show the project's visible name (Rename, else the chosen brand name), as the project bar does.
  const names = await readProjectDisplayNames(auth, projects);
  return projects.map((project) => ({
    ...project,
    title: projectDisplayName(project.title, names.get(project.id.toLowerCase()), 160),
  }));
}

export async function getProject(auth: AuthenticatedContext, projectId: string) {
  if (!z.uuid().safeParse(projectId).success) throw new ApiError("not_found");
  const { data, error } = await auth.client
    .from("projects")
    .select(projectColumns)
    .eq("id", projectId)
    .eq("owner_id", auth.workspaceId)
    .is("deleted_at", null)
    .is("deletion_requested_at", null)
    .maybeSingle();
  databaseError(error);
  if (!data) throw new ApiError("not_found");
  const project = storedProjectSchema.parse(data);
  const revisionResult = await auth.client
    .from("project_revisions")
    .select("project_id,owner_id,revision,context,input_hash,created_at")
    .eq("project_id", project.id)
    .eq("owner_id", auth.workspaceId)
    .eq("revision", project.current_revision)
    .maybeSingle();
  databaseError(revisionResult.error);
  if (!revisionResult.data) throw new ApiError("not_found");
  return { ...project, context: storedRevisionSchema.parse(revisionResult.data).context };
}

export async function createProject(auth: AuthenticatedContext, input: unknown) {
  const parsed = createProjectInputSchema.safeParse(input);
  if (!parsed.success) throw new ApiError("invalid_input");
  const { title, scope, context, requestKey } = parsed.data;
  const { data, error } = await auth.client
    .rpc(requestKey ? "create_project_with_request" : "create_project", {
      p_scope: scope,
      p_title: title,
      p_context: context,
      p_input_hash: contextHash(context),
      p_workspace_id: auth.workspaceId,
      ...(requestKey ? { p_request_key: requestKey } : {}),
    })
    .single();
  databaseError(error);
  // A replay can recover a project edited since creation. Its current context
  // and revision are read together by the RPC, never reconstructed from input.
  if (requestKey) {
    const project = accountProjectSchema.parse(data);
    if (project.owner_id !== auth.workspaceId) throw new ApiError("not_found");
    return project;
  }
  return { ...storedProjectSchema.parse(data), context };
}

export async function appendProjectRevision(auth: AuthenticatedContext, input: unknown) {
  const parsed = updateProjectInputSchema.extend({ projectId: z.uuid() }).safeParse(input);
  if (!parsed.success) throw new ApiError("invalid_input");
  const { projectId, expectedRevision, context, title } = parsed.data;
  const { data, error } = await auth.client
    .rpc("append_project_revision", {
      p_project_id: projectId,
      p_expected_revision: expectedRevision,
      p_context: context,
      p_input_hash: contextHash(context),
      ...(title === undefined ? {} : { p_title: title }),
    })
    .single();
  databaseError(error);
  return storedRevisionSchema.parse(data);
}
