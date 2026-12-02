// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDialogMethods } from "../helpers/dialog-methods";
import { BrandMoveDialog, type MoveWorkspace } from "@/components/workspaces/brand-move-dialog";

const person = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const P = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const T = "33333333-3333-4333-8333-333333333333";
const U = "44444444-4444-4444-8444-444444444444";
const workspaces: MoveWorkspace[] = [
  { id: S, name: "Agency", role: "owner", memberCount: 2 },
  { id: T, name: "Studio", role: "member", memberCount: 3 },
  { id: U, name: "Side project", role: "owner", memberCount: 1 },
];
const move = (state: string, reason: string | null = null) => ({
  id: "55555555-5555-4555-8555-555555555555",
  projectId: P,
  sourceWorkspaceId: S,
  targetWorkspaceId: T,
  sourceWorkspaceName: "Agency",
  targetWorkspaceName: "Studio",
  state,
  reason,
  filesCopied: 4,
  filesRemoved: state === "completed" ? 4 : 0,
  requestedAt: "2026-12-02T10:00:00Z",
  movedAt: state === "completed" ? "2026-12-02T10:00:05Z" : null,
  finishedAt: state === "completed" || state === "cancelled" ? "2026-12-02T10:00:06Z" : null,
});

let root: Root, host: HTMLDivElement, restoreDialogs: () => void;
let fetcher: ReturnType<typeof vi.fn<(path: string, init?: RequestInit) => Promise<Response>>>;
const handlers = { onClose: vi.fn(), onMoved: vi.fn() };
const dialog = () => document.querySelector("dialog")!;
const button = (label: string) =>
  [...dialog().querySelectorAll("button")].find((node) => node.textContent === label) as HTMLButtonElement | undefined;
async function render(list: MoveWorkspace[] = workspaces) {
  await act(async () =>
    root.render(
      createElement(BrandMoveDialog, {
        account: { userId: person },
        project: { id: P, name: "Cedar" },
        source: { id: S, name: "Agency" },
        workspaces: list,
        openHref: `/brands/account/${P}`,
        ...handlers,
      }),
    ),
  );
}
async function pick(name: string) {
  const radio = [...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((node) =>
    node.closest("label")?.textContent?.includes(name),
  )!;
  await act(async () => radio.click());
}

beforeEach(() => {
  restoreDialogs = installDialogMethods();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.values(handlers).forEach((handler) => handler.mockReset());
  fetcher = vi.fn(async () => Response.json({ move: move("completed") }));
  vi.stubGlobal("fetch", fetcher);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  restoreDialogs();
  vi.unstubAllGlobals();
});

describe("Move to workspace", () => {
  it("offers the person's other workspaces, says what moves and what stays, and moves on one click", async () => {
    await render();
    const names = [...dialog().querySelectorAll(".e-choice__title")].map((node) => node.textContent);
    expect(names).toEqual(["Studio", "Side project"]);
    expect(dialog().textContent).toContain("its steps and results, names, logos, directions and files");
    expect(dialog().textContent).toContain("Credits already spent on it stay in Agency’s history");
    expect(dialog().textContent).toContain("moving it uses no credits and refunds none");
    expect(button("Move brand")!.disabled).toBe(true);
    await pick("Studio");
    await act(async () => button("Move brand")!.click());
    const [path, init] = fetcher.mock.calls[0]!;
    expect(path).toBe(`/api/projects/${P}/move`);
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", mode: "same-origin", cache: "no-store" });
    expect(new Headers(init!.headers).get("X-Embel-Account")).toBe(person);
    expect(JSON.parse(String(init!.body))).toEqual({ targetWorkspaceId: T });
    expect(dialog().textContent).toContain("“Cedar” is now in Studio");
    expect(handlers.onMoved).toHaveBeenCalledWith(
      expect.objectContaining({ state: "completed", targetWorkspaceId: T }),
    );
    const open = [...dialog().querySelectorAll("a")].find((node) => node.textContent === "Open in Studio")!;
    expect(open.getAttribute("href")).toBe(`/brands/account/${P}`);
  });

  it("explains when the person belongs to no other workspace", async () => {
    await render([workspaces[0]!]);
    expect(dialog().textContent).toContain("You don’t belong to another workspace yet");
    expect(button("Move brand")).toBeUndefined();
  });

  it("says why a brand cannot move, and offers to try again when a move did not finish", async () => {
    fetcher.mockImplementationOnce(async () =>
      Response.json({ error: { code: "brand_linked_names", message: "…" } }, { status: 409 }),
    );
    await render([workspaces[0]!, workspaces[1]!]);
    await act(async () => button("Move brand")!.click());
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("names copied from or to another brand");
    fetcher.mockImplementationOnce(async () =>
      Response.json({ error: { code: "move_incomplete", message: "…" } }, { status: 503 }),
    );
    await act(async () => button("Move brand")!.click());
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("Your brand is safe");
    await act(async () => button("Try again")!.click());
    expect(dialog().textContent).toContain("“Cedar” is now in Studio");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("reports a move that was cancelled before the brand changed workspace", async () => {
    fetcher.mockImplementationOnce(async () => Response.json({ move: move("cancelled", "brand_busy") }));
    await render([workspaces[0]!, workspaces[1]!]);
    await act(async () => button("Move brand")!.click());
    expect(dialog().textContent).toContain("A step started on this brand while it was being moved");
    expect(handlers.onMoved).not.toHaveBeenCalled();
  });
});
