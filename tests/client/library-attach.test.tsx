// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { VerifiedAccount } from "@/components/workspace/account-session";
import { PROPOSED_HOME_ATTACHMENT_POLICY, type AttachmentPolicy, type DraftAttachment } from "@/domain/attachments";
import { AttachmentPicker } from "@/features/home-inputs/attachment-picker";
import { libraryFileName, libraryImageFile } from "@/features/home-inputs/library-file";

// Attaching pictures from the Library (docs/home-prompt-inputs.md): a second button beside the plus, for a
// signed-in person, whose chosen pictures join the box as ordinary files within the same limits.

const account: VerifiedAccount = {
  status: "ready",
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  generation: 1,
};
const session = { value: null as VerifiedAccount | null };
const dialog = vi.hoisted(() => ({ props: null as null | { room: number; onPick(files: File[]): Promise<void> } }));
vi.mock("@/features/home-inputs/library-attach-dialog", () => ({
  LibraryAttachDialog: (props: { room: number; onPick(files: File[]): Promise<void> }) => {
    dialog.props = props;
    return null;
  },
}));

const policy: AttachmentPolicy = { ...PROPOSED_HOME_ATTACHMENT_POLICY, allowedMimeTypes: ["image/png", "image/jpeg"] };
const held = (name: string): DraftAttachment => ({
  localId: crypto.randomUUID(),
  name,
  mimeType: "image/png",
  byteLength: 10,
  state: "local",
  ownedRef: null,
});
let root: Root | null = null,
  host: HTMLDivElement;
async function mount(files: DraftAttachment[], onAdd = vi.fn(async () => undefined), available = true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <AttachmentPicker
        files={files}
        policy={available ? policy : null}
        availability={available ? { status: "available" } : { status: "unavailable", reason: "Not now." }}
        busy={false}
        onAdd={onAdd}
        account={session.value}
      />,
    ),
  );
  return onAdd;
}
const libraryButton = () => host.querySelector<HTMLButtonElement>("button.home-library-button");
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  session.value = null;
  dialog.props = null;
  vi.unstubAllGlobals();
});

it("shows no Library button signed out or when files can't be added", async () => {
  await mount([]);
  expect(libraryButton()).toBeNull();
  await act(async () => root!.unmount());
  session.value = account;
  await mount([], undefined, false);
  expect(libraryButton()).toBeNull();
});

it("one press opens the Library; chosen pictures are added as files, within the room left", async () => {
  session.value = account;
  const onAdd = await mount([held("a.png"), held("b.png"), held("c.png")]);
  expect(libraryButton()!.getAttribute("aria-label")).toBe("Add from your Library");
  expect(dialog.props).toBeNull();
  await act(async () => libraryButton()!.click());
  expect(dialog.props!.room).toBe(2);
  const picture = (name: string) => new File(["png"], name, { type: "image/png" });
  await act(async () => dialog.props!.onPick([picture("1.png"), picture("2.png"), picture("3.png")]));
  expect(onAdd).toHaveBeenCalledOnce();
  expect((onAdd.mock.calls[0] as unknown as [File[]])[0].map((file) => file.name)).toEqual(["1.png", "2.png"]);
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("3.png: you can add up to 5 files");
});

it("is off when the box is full", async () => {
  session.value = account;
  await mount([1, 2, 3, 4, 5].map((n) => held(`${n}.png`)));
  expect(libraryButton()!.disabled).toBe(true);
});

it("names a Library picture after its brand and kind", () => {
  expect(libraryFileName("Kestrel: Analytics", "Logo concept 3", "image/png")).toBe(
    "Kestrel Analytics Logo concept 3.png",
  );
  expect(libraryFileName("  ", "", "image/jpeg")).toBe("Library image.jpg");
});

it("passes a fitting PNG on untouched, redraws WebP as PNG and an oversized picture as JPEG", async () => {
  const name = (type: string) => libraryFileName("Kestrel", "Logo", type);
  const limits = { allowedMimeTypes: policy.allowedMimeTypes, maxFileBytes: 8 };
  const draw = vi.fn(async (_blob: Blob, type: string) => new Blob(["drawn"], { type }));
  const png = await libraryImageFile(new Blob(["png"], { type: "image/png" }), name, limits, draw);
  expect([png!.name, png!.type, png!.size]).toEqual(["Kestrel Logo.png", "image/png", 3]);
  expect(draw).not.toHaveBeenCalled();
  const webp = await libraryImageFile(new Blob(["webp"], { type: "image/webp" }), name, limits, draw);
  expect([webp!.name, webp!.type]).toEqual(["Kestrel Logo.png", "image/png"]);
  const big = await libraryImageFile(new Blob(["0123456789"], { type: "image/png" }), name, limits, draw);
  expect([big!.name, big!.type]).toEqual(["Kestrel Logo.jpg", "image/jpeg"]);
  const never = vi.fn(async () => new Blob(["0123456789"]));
  expect(await libraryImageFile(new Blob(["0123456789"], { type: "image/png" }), name, limits, never)).toBeNull();
});
