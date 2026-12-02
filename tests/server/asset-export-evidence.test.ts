import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { getAssetLogoExport } from "@/server/data/asset-export-evidence";
import type { AuthenticatedContext } from "@/server/auth/context";
import { SIGNED_IN_PERSON } from "../helpers/workspace-person";
const id = (n: number) => `97000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const asset = {
  id: id(9),
  reference: { ownerId: id(1), projectId: id(2), assetId: id(3), versionId: id(4), contentHash: "a".repeat(64) },
  verification: {
    status: "verified",
    checkedAt: "2026-10-07T00:00:00Z",
    contentHash: "a".repeat(64),
    mimeType: "image/svg+xml",
    byteLength: 100,
  },
  purpose: "brand_asset",
  sourceReceiptId: id(8),
  rightsEvidenceId: null,
  publicationState: "committed",
};
const manifest = {
  id: id(10),
  ownerId: id(1),
  projectId: id(2),
  requestKey: id(11),
  approvedLogoId: id(12),
  directionApprovalId: id(13),
  variantSetId: id(14),
  variantReviewId: id(15),
  sourceSnapshotHash: "c".repeat(64),
  files: [{ role: "primary.black", format: "svg", variantId: id(16), asset }],
  licenseOmissions: [],
  inputRevisions: [],
  createdAt: "2026-10-07T00:00:00Z",
};
let row: Record<string, unknown>, records: unknown[], calls: unknown[];
beforeEach(() => {
  row = {
    id: id(4),
    owner_id: id(1),
    project_id: id(2),
    asset_id: id(3),
    content_hash: "a".repeat(64),
    mime_type: "image/svg+xml",
  };
  records = [{ record: manifest }];
  calls = [];
});
function auth() {
  return {
    userId: SIGNED_IN_PERSON,
    workspaceId: id(1),
    client: {
      from(table: string) {
        const q = {
          select: (...args: unknown[]) => {
            calls.push([table, "select", ...args]);
            return q;
          },
          eq: (...args: unknown[]) => {
            calls.push([table, "eq", ...args]);
            return q;
          },
          contains: (...args: unknown[]) => {
            calls.push([table, "contains", ...args]);
            return q;
          },
          order: () => q,
          limit: () => q,
          abortSignal: () => q,
          maybeSingle: async () => ({ data: row, error: null }),
          then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: records, error: null }).then(resolve),
        };
        return q;
      },
    },
  } as unknown as AuthenticatedContext;
}
it("resolves only a committed manifest matching the exact owned immutable file", async () => {
  const result = await getAssetLogoExport(auth(), id(4));
  expect(result.manifest?.id).toBe(id(10));
  expect(result).toMatchObject({ ownerId: id(1), projectId: id(2), versionId: id(4) });
  // The version is read by its id (row security limits it to the person's workspaces); its own workspace then
  // scopes the evidence, whichever workspace the request named.
  expect(calls).toContainEqual(["asset_versions", "eq", "id", id(4)]);
  expect(calls).not.toContainEqual(["asset_versions", "eq", "owner_id", id(1)]);
  expect(calls).toContainEqual(["logo_export_manifests", "eq", "owner_id", id(1)]);
});
it("retains unknown evidence when there is no approved export manifest", async () => {
  records = [];
  expect((await getAssetLogoExport(auth(), id(4))).manifest).toBeNull();
});
it("rejects foreign or different-byte evidence rather than upgrading labels", async () => {
  for (const changed of [
    { ...manifest, ownerId: id(99) },
    {
      ...manifest,
      files: [
        { ...manifest.files[0], asset: { ...asset, reference: { ...asset.reference, contentHash: "f".repeat(64) } } },
      ],
    },
  ]) {
    records = [{ record: changed }];
    await expect(getAssetLogoExport(auth(), id(4))).rejects.toMatchObject({ code: "integration_unavailable" });
  }
});
it("answers a version of another of the person's workspaces for that workspace", async () => {
  row.owner_id = id(98);
  records = [
    {
      record: {
        ...manifest,
        ownerId: id(98),
        files: [{ ...manifest.files[0], asset: { ...asset, reference: { ...asset.reference, ownerId: id(98) } } }],
      },
    },
  ];
  expect(await getAssetLogoExport(auth(), id(4))).toMatchObject({ ownerId: id(98), versionId: id(4) });
  expect(calls).toContainEqual(["logo_export_manifests", "eq", "owner_id", id(98)]);
});
it("does not query export evidence after an invalid asset read", async () => {
  row.id = id(99);
  await expect(getAssetLogoExport(auth(), id(4))).rejects.toMatchObject({ code: "not_found" });
  expect(calls.some((c) => (c as unknown[])[0] === "logo_export_manifests")).toBe(false);
});
