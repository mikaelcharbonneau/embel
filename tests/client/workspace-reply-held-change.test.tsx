// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { stepReplyAction, WorkspaceReplyBox } from "@/components/workspace/workspace-reply";
import type { StepReply } from "@/features/logo-creation/model/step-reply";

// Once a logo is chosen, text typed in the reply box is a change to it. It goes to the Logo step whenever the step
// can take it, and otherwise waits in the box: it never reaches Embel as a message, which would leave the logo as it
// was (December 8: a change typed while the choice was saving became a chat message).
const reply = (over: Partial<StepReply>): StepReply => ({
  step: "logo",
  chips: [{ id: "logo", label: "Logo: Concept 1" }],
  placeholder: "Describe a change, or press Send to continue…",
  sendLabel: "Continue to Creative direction",
  canSend: true,
  acceptsText: true,
  holdsText: true,
  outOfCredits: false,
  working: false,
  send: vi.fn(),
  ...over,
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(step: StepReply, conversation = vi.fn()) {
  await act(async () =>
    root.render(
      createElement(WorkspaceReplyBox, {
        value: "Make the wing bolder",
        onChange: vi.fn(),
        onSendText: conversation,
        action: stepReplyAction(step),
      }),
    ),
  );
  return {
    send: host.querySelector<HTMLButtonElement>('button[type="submit"]')!,
    form: host.querySelector("form")!,
    notice: () => host.querySelector(".workspace-reply__notice")?.textContent ?? "",
  };
}

it("sends a typed change to the step even while Send can't continue", async () => {
  const step = reply({ canSend: false });
  expect(stepReplyAction(step).onSend).toBeUndefined();
  const conversation = vi.fn();
  const { send, form } = await render(step, conversation);
  expect(send.disabled).toBe(false);
  await act(async () => form.requestSubmit());
  expect(step.send).toHaveBeenCalledWith("Make the wing bolder");
  expect(conversation).not.toHaveBeenCalled();
});

it("keeps a change the step can't take yet, says why and never sends it to Embel", async () => {
  const step = reply({ canSend: false, acceptsText: false, textStatus: "Saving your choice…" });
  expect(stepReplyAction(step)).toMatchObject({ onSendText: undefined, textHeld: "Saving your choice…" });
  const conversation = vi.fn();
  const { send, form, notice } = await render(step, conversation);
  expect(send.disabled).toBe(true);
  expect(notice()).toBe("Saving your choice…");
  await act(async () => form.requestSubmit());
  expect(step.send).not.toHaveBeenCalled();
  expect(conversation).not.toHaveBeenCalled();
});

it("holds the change without a second note when the chat already says why (no credits)", async () => {
  const step = reply({ canSend: false, outOfCredits: true, textStatus: "" });
  expect(stepReplyAction(step)).toMatchObject({ onSendText: undefined, textHeld: "" });
  const conversation = vi.fn();
  const { send, form, notice } = await render(step, conversation);
  expect(send.disabled).toBe(true);
  expect(notice()).toBe("");
  await act(async () => form.requestSubmit());
  expect(conversation).not.toHaveBeenCalled();
});

it("leaves typed text to the conversation where the step takes none (before a logo is chosen)", async () => {
  const step = reply({ canSend: false, acceptsText: false, holdsText: false });
  expect(stepReplyAction(step).textHeld).toBeUndefined();
  const conversation = vi.fn();
  const { send, form } = await render(step, conversation);
  expect(send.disabled).toBe(false);
  await act(async () => form.requestSubmit());
  expect(conversation).toHaveBeenCalledWith("Make the wing bolder");
  expect(step.send).not.toHaveBeenCalled();
});
