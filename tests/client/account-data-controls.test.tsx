// @vitest-environment jsdom
import { sessionStandIn } from "./session-stand-in";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDialogMethods } from "../helpers/dialog-methods";

const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const fixture = vi.hoisted(() => ({
  email: "Person@Example.invalid" as string | null,
  signOut: vi.fn(async () => ({ ok: true })),
  replace: vi.fn(),
}));
vi.mock("@/components/workspace/account-session", () => ({
  useAccountSession: () =>
    sessionStandIn({
      session: { status: "ready", userId: owner, workspaceId: owner, generation: 1 },
      signOut: fixture.signOut,
    }),
}));
vi.mock("@/components/workspace/account-profile-provider", () => ({
  useAccountProfile: () => ({ workspace: { saved: { ownerId: owner, email: fixture.email } } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: fixture.replace }) }));
import { AccountDataControls } from "@/components/workspace/account-data-controls";

let root: Root,
  host: HTMLDivElement,
  restoreDialogs: () => void,
  fetcher: ReturnType<typeof vi.fn<(path: string, init?: RequestInit) => Promise<Response>>>;
/** The deletion requests (the dialog first checks, with a GET, what would block the deletion). */
const deletions = () => fetcher.mock.calls.filter(([, init]) => init?.method === "POST");
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((node) => node.textContent === label) as HTMLButtonElement;
const input = () => document.querySelector<HTMLInputElement>('dialog input[type="email"]')!;
async function type(value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function open() {
  await act(async () => root.render(createElement(AccountDataControls)));
  await act(async () => button("Delete account").click());
}

beforeEach(() => {
  restoreDialogs = installDialogMethods();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.email = "Person@Example.invalid";
  fixture.signOut.mockClear();
  fixture.replace.mockClear();
  fetcher = vi.fn(async (_path: string, init?: RequestInit) =>
    init?.method === "POST" ? Response.json({ deleted: true }) : Response.json({ workspaces: [] }),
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

describe("Delete account confirmation", () => {
  it("names what is lost, starts on Cancel and turns the danger button on only when the email matches", async () => {
    await open();
    const dialog = document.querySelector("dialog")!;
    expect(dialog.querySelector("h2")?.textContent).toBe("Delete your account?");
    expect(dialog.textContent).toContain("This can’t be undone.");
    expect(input().placeholder).toBe("Person@Example.invalid");
    expect(document.activeElement).toBe(button("Cancel"));
    const confirm = [...dialog.querySelectorAll("button")].find((node) => node.textContent === "Delete account")!;
    expect(confirm.className).toContain("e-button--danger-filled");
    expect(confirm.disabled).toBe(true);
    await type("someone@example.invalid");
    expect(confirm.disabled).toBe(true);
    // The server compares trimmed, case-insensitive; so does the button.
    await type("  person@example.INVALID ");
    expect(confirm.disabled).toBe(false);
    expect(deletions()).toEqual([]);
  });

  it("sends the same deletion request, then signs out and leaves Settings", async () => {
    await open();
    await type(" person@example.invalid ");
    const confirm = [...document.querySelectorAll("dialog button")].find(
      (node) => node.textContent === "Delete account",
    ) as HTMLButtonElement;
    await act(async () => confirm.click());
    expect(deletions()).toHaveLength(1);
    const [path, init] = deletions()[0]!;
    expect(path).toBe("/api/account/deletion");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", mode: "same-origin", cache: "no-store" });
    expect(new Headers(init!.headers).get("X-Embel-Account")).toBe(owner);
    expect(JSON.parse(String(init!.body))).toEqual({ confirmEmail: "person@example.invalid" });
    expect(fixture.signOut).toHaveBeenCalledWith(true);
    expect(fixture.replace).toHaveBeenCalledWith("/");
    expect(document.querySelector("dialog h2")?.textContent).toBe("Account deleted");
  });

  it("keeps the dialog open with the failure inside it", async () => {
    fetcher.mockImplementation(async (_path, init) =>
      init?.method === "POST"
        ? Response.json({ error: { code: "reauthentication_required" } }, { status: 403 })
        : Response.json({ workspaces: [] }),
    );
    await open();
    await type("person@example.invalid");
    const confirm = [...document.querySelectorAll("dialog button")].find(
      (node) => node.textContent === "Delete account",
    ) as HTMLButtonElement;
    await act(async () => confirm.click());
    const alert = document.querySelector('dialog [role="alert"]')!;
    expect(alert.textContent).toBe(
      "For your security, sign in again before deleting your account. Then come back to Settings.",
    );
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(fixture.signOut).not.toHaveBeenCalled();
  });

  it("lets the server compare when the account email is not known here", async () => {
    fixture.email = null;
    await open();
    expect(input().placeholder).toBe("");
    await type("anything@example.invalid");
    const confirm = [...document.querySelectorAll("dialog button")].find(
      (node) => node.textContent === "Delete account",
    ) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
  });

  it("says which workspaces others use before anything can be typed, and what to do with them", async () => {
    const shared = "11111111-1111-4111-8111-111111111111";
    fetcher.mockImplementation(async () =>
      Response.json({ workspaces: [{ id: shared, name: "Studio", memberCount: 3 }] }),
    );
    await open();
    const dialog = document.querySelector("dialog")!;
    expect(dialog.querySelector("h2")?.textContent).toBe("Before you delete your account");
    expect(dialog.textContent).toContain("Studio");
    expect(dialog.textContent).toContain("3 people");
    expect(dialog.textContent).toContain("transfer ownership to another member, or remove its other members");
    expect(input()).toBeNull();
    expect(deletions()).toEqual([]);
    const [path, init] = fetcher.mock.calls[0]!;
    expect(path).toBe("/api/account/deletion");
    expect(new Headers(init!.headers).get("X-Embel-Account")).toBe(owner);
  });

  it("shows the same answer when the server refuses the deletion for a workspace others joined meanwhile", async () => {
    fetcher.mockImplementation(async (_path, init) =>
      init?.method === "POST"
        ? Response.json(
            {
              error: {
                code: "workspace_has_members",
                message: "…",
                workspaces: [{ id: "22222222-2222-4222-8222-222222222222", name: "Agency", memberCount: 2 }],
              },
            },
            { status: 409 },
          )
        : Response.json({ workspaces: [] }),
    );
    await open();
    await type("person@example.invalid");
    const confirm = [...document.querySelectorAll("dialog button")].find(
      (node) => node.textContent === "Delete account",
    ) as HTMLButtonElement;
    await act(async () => confirm.click());
    expect(document.querySelector("dialog h2")?.textContent).toBe("Before you delete your account");
    expect(document.querySelector("dialog")!.textContent).toContain("Agency");
    expect(fixture.signOut).not.toHaveBeenCalled();
  });

  it("still lets the person try when the check cannot be made: the server checks again", async () => {
    fetcher.mockImplementation(async (_path, init) =>
      init?.method === "POST" ? Response.json({ deleted: true }) : new Response("down", { status: 503 }),
    );
    await open();
    await type("person@example.invalid");
    const confirm = [...document.querySelectorAll("dialog button")].find(
      (node) => node.textContent === "Delete account",
    ) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
  });
});
