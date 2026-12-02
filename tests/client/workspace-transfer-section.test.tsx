// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDialogMethods } from "../helpers/dialog-methods";
const session = vi.hoisted(() => ({ updateWorkspaces: vi.fn() }));
vi.mock("@/components/workspace/account-session", () => ({ useAccountSession: () => session }));
import { ToastProvider } from "@/components/ui/toast";
import { WorkspaceTransferSection, type TransferWorkspace } from "@/components/workspaces/workspace-transfer-section";

const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const member = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const W = "11111111-1111-4111-8111-111111111111";
const studio: TransferWorkspace = { id: W, name: "Studio", role: "owner", first: true, memberCount: 2 };
const after = [{ id: W, name: "Studio", role: "member", first: false, memberCount: 2 }];

let root: Root, host: HTMLDivElement, restoreDialogs: () => void;
let fetcher: ReturnType<typeof vi.fn<(path: string, init?: RequestInit) => Promise<Response>>>;
const transferred = vi.fn();
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((node) => node.textContent === label) as HTMLButtonElement | undefined;
async function render(workspace: TransferWorkspace = studio) {
  await act(async () =>
    root.render(
      createElement(
        ToastProvider,
        null,
        createElement(WorkspaceTransferSection, { account: { userId: owner }, workspace, onTransferred: transferred }),
      ),
    ),
  );
}
async function choose(value: string) {
  const select = document.querySelector("select")!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(() => {
  restoreDialogs = installDialogMethods();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  transferred.mockReset();
  session.updateWorkspaces.mockReset();
  fetcher = vi.fn(async (_path: string, init?: RequestInit) =>
    init?.method === "POST"
      ? Response.json({ workspaceId: W, ownerId: member, freeAllowanceEnded: true, workspaces: after })
      : Response.json({ members: [{ userId: member, email: "cy@example.test", name: "Cy Member" }] }),
  );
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

describe("Transfer ownership", () => {
  it("shows nothing to a member", async () => {
    await render({ ...studio, role: "member" });
    expect(host.textContent).toBe("");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("asks an owner alone in the workspace to invite someone first", async () => {
    await render({ ...studio, memberCount: 1 });
    expect(host.textContent).toContain("Invite someone to this workspace first");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("lets the owner choose a member, explains what changes, and transfers once confirmed", async () => {
    await render();
    const [path, init] = fetcher.mock.calls[0]!;
    expect(path).toBe(`/api/workspaces/${W}/transfer`);
    expect(new Headers(init!.headers).get("X-Embel-Account")).toBe(owner);
    expect(button("Transfer ownership")!.disabled).toBe(true);
    await choose(member);
    await act(async () => button("Transfer ownership")!.click());
    const dialog = document.querySelector("dialog")!;
    expect(dialog.querySelector("h2")?.textContent).toBe("Make Cy Member the owner?");
    expect(dialog.textContent).toContain("You stay a member");
    expect(dialog.textContent).toContain("Free plan’s monthly credits");
    expect(dialog.textContent).toContain("payment details on file");
    const confirm = [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Transfer ownership")!;
    await act(async () => confirm.click());
    const post = fetcher.mock.calls.find(([, request]) => request?.method === "POST")!;
    expect(post[0]).toBe(`/api/workspaces/${W}/transfer`);
    expect(JSON.parse(String(post[1]!.body))).toEqual({ newOwnerId: member });
    expect(transferred).toHaveBeenCalledWith({
      workspaceId: W,
      ownerId: member,
      freeAllowanceEnded: true,
      workspaces: after,
    });
    // The session now shows the person as a member of the workspace.
    expect(session.updateWorkspaces).toHaveBeenCalledWith(after);
    expect(document.querySelector("dialog")).toBeNull();
    expect(document.body.textContent).toContain("Cy Member is now the owner of Studio.");
  });

  it("reads the person's workspaces itself when the transfer could not list them, without moving the tab", async () => {
    fetcher.mockImplementation(async (path, init) =>
      init?.method === "POST"
        ? Response.json({ workspaceId: W, ownerId: member, freeAllowanceEnded: false, workspaces: null })
        : path === "/api/workspaces"
          ? Response.json({ workspaceId: W, workspaces: after })
          : Response.json({ members: [{ userId: member, email: "cy@example.test", name: "Cy Member" }] }),
    );
    await render();
    await choose(member);
    await act(async () => button("Transfer ownership")!.click());
    const dialog = document.querySelector("dialog")!;
    const confirm = [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Transfer ownership")!;
    await act(async () => confirm.click());
    expect(fetcher.mock.calls.some(([path]) => path === "/api/workspaces")).toBe(true);
    expect(session.updateWorkspaces).toHaveBeenCalledExactlyOnceWith(after);
  });

  it("keeps the dialog open with a clear reason when the transfer is refused", async () => {
    fetcher.mockImplementation(async (_path, init) =>
      init?.method === "POST"
        ? Response.json({ error: { code: "transfer_owner_limit", message: "…" } }, { status: 409 })
        : Response.json({ members: [{ userId: member, email: "cy@example.test", name: null }] }),
    );
    await render();
    await choose(member);
    await act(async () => button("Transfer ownership")!.click());
    const dialog = document.querySelector("dialog")!;
    expect(dialog.querySelector("h2")?.textContent).toBe("Make cy@example.test the owner?");
    const confirm = [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Transfer ownership")!;
    await act(async () => confirm.click());
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("already owns 5 workspaces");
    expect(transferred).not.toHaveBeenCalled();
  });

  it("reads the members again when someone joins", async () => {
    await render();
    const reads = () => fetcher.mock.calls.filter(([, init]) => init?.method !== "POST").length;
    expect(reads()).toBe(1);
    await render({ ...studio, memberCount: 3 });
    expect(reads()).toBe(2);
  });

  it("offers to try again when the members cannot be loaded", async () => {
    fetcher.mockImplementationOnce(async () => new Response("down", { status: 503 }));
    await render();
    expect(host.textContent).toContain("couldn’t be loaded");
    await act(async () => button("Try again")!.click());
    expect(document.querySelector("select")).not.toBeNull();
  });
});
