// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Workspace, type WorkspaceMode } from "@/components/workspace/workspace-layout";
import { forgetReplyPreferences, REPLY_FLOAT } from "@/components/workspace/floating-reply";
import { useJourneyPanelOpen } from "@/components/workspace/shell-signals";
import {
  stepReplyAction,
  useReplyRegistry,
  useWorkspaceReply,
  WorkspaceReplyBox,
  WorkspaceReplyRegistry,
  type WorkspaceReplyAction,
} from "@/components/workspace/workspace-reply";

let host: HTMLDivElement, root: Root, wide: boolean;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  wide = true;
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: wide, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  window.localStorage.clear();
  forgetReplyPreferences();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** What the app shell's sidebar reads: whether the conversation's panel is open. */
function PanelProbe() {
  return <span data-panel-open={String(useJourneyPanelOpen())} />;
}
const panelOpen = () => host.querySelector("[data-panel-open]")!.getAttribute("data-panel-open");

function Reply() {
  const [value, setValue] = useState("");
  return <WorkspaceReplyBox value={value} onChange={setValue} action={null} />;
}
async function render({
  mode = "panel",
  work = <p>Names</p>,
  question,
  panelKey = "names",
  status,
}: {
  mode?: WorkspaceMode;
  work?: React.ReactNode;
  question?: React.ReactNode;
  panelKey?: string;
  status?: string;
} = {}) {
  await act(async () =>
    root.render(
      <>
        <PanelProbe />
        <Workspace
          log={<p>Hello</p>}
          reply={<Reply />}
          question={question}
          work={work}
          workLabel="Voice work"
          workTitle="Names"
          mode={mode}
          panelKey={panelKey}
          status={status}
        />
      </>,
    ),
  );
}
const button = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.getAttribute("aria-label") === name || item.textContent?.trim() === name,
  );
const layout = () => host.querySelector<HTMLElement>(".conversation-layout")!;
const panel = () => host.querySelector<HTMLElement>('section[aria-label="Voice work"]')!;
const dock = () => host.querySelector<HTMLElement>("[data-conversation-dock]")!;
async function press(target: Element, key: string, shiftKey = false) {
  await act(async () => target.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true })));
}
async function type(text: string) {
  const textarea = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** A conversation 1000 px wide and 800 px tall whose reply box is 120 px tall. */
function measure() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const size = this.classList.contains("conversation-layout")
      ? { width: 1000, height: 800 }
      : this.hasAttribute("data-conversation-dock")
        ? { width: 520, height: 120 }
        : { width: 0, height: 0 };
    return { x: 0, y: 0, top: 0, left: 0, right: size.width, bottom: size.height, ...size, toJSON: () => ({}) };
  });
}

describe("Workspace", () => {
  it("asks a question in one centred column, with its options attached to the reply box outside the live log", async () => {
    await render({ mode: "question", work: undefined, question: <fieldset aria-label="Which audience?" /> });
    expect(layout().dataset.layout).toBe("column");
    const logs = host.querySelectorAll('[role="log"]');
    expect(logs).toHaveLength(1);
    expect(logs[0]!.getAttribute("aria-label")).toBe("Conversation");
    expect(logs[0]!.getAttribute("aria-relevant")).toBe("additions");
    expect(host.querySelectorAll("[aria-live]")).toHaveLength(1);
    const question = host.querySelector('fieldset[aria-label="Which audience?"]')!;
    expect(question.closest(".reply-dock")).not.toBeNull();
    expect(logs[0]!.contains(question)).toBe(false);
    expect(question.closest(".reply-question")!.nextElementSibling!.matches("[data-question-host]")).toBe(true);
    expect(button("Hide the conversation")).toBeUndefined();
    expect(panelOpen()).toBe("false");
    // Nothing is set on the document any more.
    expect(document.documentElement.dataset.workspace).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue("--workspace-chat-width")).toBe("");
  });

  it("opens results in a panel beside the conversation, closes it to a card and reopens it", async () => {
    await render();
    expect(layout().dataset.layout).toBe("split");
    expect(panel().hidden).toBe(false);
    expect(panel().querySelector(".conversation-panel__title")!.textContent).toBe("Names");
    expect(button("Hide the conversation")!.getAttribute("aria-expanded")).toBe("true");
    expect(panelOpen()).toBe("true");
    await act(async () => button("Close the panel")!.click());
    expect(panel().hidden).toBe(true);
    expect(layout().dataset.layout).toBe("column");
    expect(panelOpen()).toBe("false");
    const card = host.querySelector<HTMLButtonElement>(".conversation-panel-card")!;
    expect(card.textContent).toContain("Names");
    expect(card.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(card);
    await act(async () => card.click());
    expect(panel().hidden).toBe(false);
    expect(document.activeElement).toBe(panel());
    expect(panelOpen()).toBe("true");
    // A closed panel stays closed for its step; the next step's results open it again.
    await act(async () => button("Close the panel")!.click());
    await render({ panelKey: "names" });
    expect(panel().hidden).toBe(true);
    await render({ panelKey: "inspiration" });
    expect(panel().hidden).toBe(false);
  });

  it("hides the conversation and floats the same reply box, with its text, over the panel", async () => {
    measure();
    await render({ status: "Drawing six concepts…" });
    const textarea = host.querySelector("textarea")!;
    await type("Shorter names");
    expect(host.querySelector(".reply-dock__status")).toBeNull();
    await act(async () => button("Hide the conversation")!.click());
    expect(layout().dataset.layout).toBe("float");
    expect(host.querySelector("textarea")).toBe(textarea);
    expect(textarea.value).toBe("Shorter names");
    expect(button("Show the conversation")!.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector('[role="status"].reply-dock__status')!.textContent).toBe("Drawing six concepts…");
    // Bottom centre of the conversation, above its edge.
    expect(dock().style.left).toBe("240px");
    expect(dock().style.top).toBe("664px");
    expect(dock().style.width).toBe(`${REPLY_FLOAT.width}px`);
    expect(JSON.parse(window.localStorage.getItem("embel.workspace.reply")!)).toMatchObject({ collapsed: true });
    // The floating box's own button brings the conversation back and hands focus to the panel's button.
    const restore = [...dock().querySelectorAll("button")].find(
      (item) => item.getAttribute("aria-label") === "Show the conversation",
    )!;
    await act(async () => restore.click());
    expect(layout().dataset.layout).toBe("split");
    expect(host.querySelector("textarea")).toBe(textarea);
    expect(document.activeElement).toBe(button("Hide the conversation"));
  });

  it("moves and resizes the floating reply box with the arrow keys, inside the conversation, and remembers it", async () => {
    measure();
    await render();
    await act(async () => button("Hide the conversation")!.click());
    const grip = button("Move the reply box. Drag it, or use the arrow keys.")!;
    const corner = button("Resize the reply box. Drag it, or use the arrow keys.")!;
    await press(grip, "ArrowRight");
    expect(dock().style.left).toBe("256px");
    await press(grip, "ArrowUp", true);
    expect(dock().style.top).toBe("600px");
    for (let index = 0; index < 6; index += 1) await press(grip, "ArrowRight", true);
    // Never past the conversation's edge (1000 - 520 - 8).
    expect(dock().style.left).toBe("472px");
    for (let index = 0; index < 20; index += 1) await press(grip, "ArrowUp", true);
    expect(dock().style.top).toBe(`${REPLY_FLOAT.margin}px`);
    await press(corner, "ArrowLeft", true);
    expect(dock().style.width).toBe("456px");
    for (let index = 0; index < 10; index += 1) await press(corner, "ArrowLeft", true);
    expect(dock().style.width).toBe(`${REPLY_FLOAT.minWidth}px`);
    for (let index = 0; index < 10; index += 1) await press(corner, "ArrowDown", true);
    expect(dock().style.getPropertyValue("--reply-text-height")).toBe(`${REPLY_FLOAT.maxHeight}px`);
    await press(corner, "ArrowUp");
    expect(dock().style.getPropertyValue("--reply-text-height")).toBe(`${REPLY_FLOAT.maxHeight - 16}px`);
    expect(JSON.parse(window.localStorage.getItem("embel.workspace.reply")!)).toEqual({
      collapsed: true,
      x: 472,
      y: REPLY_FLOAT.margin,
      width: REPLY_FLOAT.minWidth,
      height: REPLY_FLOAT.maxHeight - 16,
    });
    // Remembered for the browser: a new conversation opens with the box where it was left.
    await act(async () => root.unmount());
    root = createRoot(host);
    forgetReplyPreferences();
    await render();
    expect(layout().dataset.layout).toBe("float");
    expect(dock().style.left).toBe("472px");
    expect(dock().style.width).toBe(`${REPLY_FLOAT.minWidth}px`);
  });

  it("carries the floating reply box with the pointer as an offset, and saves its place once, where the drag ends", async () => {
    measure();
    await render();
    await act(async () => button("Hide the conversation")!.click());
    const grip = button("Move the reply box. Drag it, or use the arrow keys.")!;
    const pointer = (type: string, clientX: number, clientY: number) =>
      new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true });
    const stored = () => window.localStorage.getItem("embel.workspace.reply");
    await act(async () => grip.dispatchEvent(pointer("pointerdown", 500, 700)));
    expect(dock().dataset.state).toBe("move");
    const before = stored();
    // On the way nothing is rendered again: the box keeps its place and carries the pointer's offset.
    grip.dispatchEvent(pointer("pointermove", 540, 640));
    expect(dock().style.left).toBe("240px");
    expect(dock().style.top).toBe("664px");
    expect(dock().style.transform).toContain("40px, -60px");
    // Past the conversation's edge it stops at the margin (1000 - 520 - 8 = 472, so 232 from where it was).
    grip.dispatchEvent(pointer("pointermove", 2000, 640));
    expect(dock().style.transform).toContain("232px, -60px");
    expect(stored()).toBe(before);
    await act(async () => grip.dispatchEvent(pointer("pointerup", 2000, 640)));
    expect(dock().style.transform).toBe("");
    expect(dock().style.left).toBe("472px");
    expect(dock().style.top).toBe("604px");
    expect(dock().dataset.state).toBeUndefined();
    expect(JSON.parse(stored()!)).toMatchObject({ x: 472, y: 604 });
    // Moves made after the drag ended do nothing.
    grip.dispatchEvent(pointer("pointermove", 100, 100));
    expect(dock().style.transform).toBe("");
  });

  it("keeps working when the browser refuses storage", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    await render();
    await act(async () => button("Hide the conversation")!.click());
    expect(layout().dataset.layout).toBe("float");
    await act(async () => button("Show the conversation")!.click());
    expect(layout().dataset.layout).toBe("split");
  });

  it("is one column below 1024 px: the results follow the messages, with no panel to close or reply box to float", async () => {
    wide = false;
    await render();
    expect(layout().dataset.layout).toBe("column");
    expect(panel().hidden).toBe(false);
    expect(panel().textContent).toBe("Names");
    expect(button("Hide the conversation")).toBeUndefined();
    expect(button("Close the panel")).toBeUndefined();
    expect(panelOpen()).toBe("false");
  });

  it("keeps an empty results host out of sight in question mode and tells the shell when it leaves", async () => {
    await act(async () =>
      root.render(
        <>
          <PanelProbe />
          <Workspace log={<p>Hello</p>} reply={<Reply />} work={<div />} mode="question" inlineWork={false} />
        </>,
      ),
    );
    expect(host.querySelector<HTMLElement>("[data-conversation-panel]")!.hidden).toBe(true);
    await render();
    expect(panelOpen()).toBe("true");
    await act(async () => root.render(<PanelProbe />));
    expect(panelOpen()).toBe("false");
  });
});

function Step({ action }: { action: WorkspaceReplyAction | null }) {
  useWorkspaceReply(action);
  return null;
}
function Harness({ action, fallback }: { action: WorkspaceReplyAction | null; fallback?: WorkspaceReplyAction }) {
  const registry = useReplyRegistry();
  const [value, setValue] = useState("");
  return (
    <WorkspaceReplyRegistry.Provider value={registry.register}>
      <Step action={action} />
      {fallback && <Fallback action={fallback} />}
      <WorkspaceReplyBox
        value={value}
        onChange={setValue}
        onSendText={sendText}
        action={registry.action ?? registry.fallback}
      />
    </WorkspaceReplyRegistry.Provider>
  );
}
function Fallback({ action }: { action: WorkspaceReplyAction }) {
  useWorkspaceReply(action, { fallback: true });
  return null;
}
const sendText = vi.fn();

describe("reply box", () => {
  it("shows a step's chips and moves on with Send when nothing is typed", async () => {
    const onSend = vi.fn();
    await act(async () =>
      root.render(<Harness action={{ chips: ["Logo: Concept 1"], label: "Continue to Creative direction", onSend }} />),
    );
    expect([...host.querySelectorAll(".e-chip")].map((chip) => chip.textContent)).toEqual(["Logo: Concept 1"]);
    const send = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(send.getAttribute("aria-label")).toBe("Continue to Creative direction");
    expect(send.disabled).toBe(false);
    await act(async () => send.click());
    expect(onSend).toHaveBeenCalledOnce();
    expect(sendText).not.toHaveBeenCalled();
    // A named field that browsers and password managers don't try to fill.
    const field = host.querySelector("textarea")!;
    expect(field.name).toBe("message");
    expect(field.getAttribute("autocomplete")).toBe("off");
  });

  it("puts Stop in Send's place while Embel works, and Send stays unavailable with nothing to send", async () => {
    const onStop = vi.fn();
    await act(async () => root.render(<Harness action={{ working: { label: "Stop drawing", onStop } }} />));
    expect(host.querySelector('button[type="submit"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Stop drawing"]')!.click());
    expect(onStop).toHaveBeenCalledOnce();
    await act(async () => root.render(<Harness action={null} />));
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  });

  it("prefers a step's action over a fallback and returns to the fallback when the step leaves", async () => {
    const fallback = { label: "Continue to Assets", onSend: vi.fn() };
    await act(async () => root.render(<Harness action={{ label: "Draw six concepts" }} fallback={fallback} />));
    expect(host.querySelector('button[type="submit"]')!.getAttribute("aria-label")).toBe("Draw six concepts");
    await act(async () => root.render(<Harness action={null} fallback={fallback} />));
    expect(host.querySelector('button[type="submit"]')!.getAttribute("aria-label")).toBe("Continue to Assets");
  });

  it("sends typed text to the step's handler and clears it only once the step has taken it", async () => {
    let take: (taken: boolean) => void = () => undefined;
    const onSendText = vi.fn(() => new Promise<boolean>((resolve) => (take = resolve)));
    await act(async () =>
      root.render(<Harness action={{ label: "Continue to Slogan", onSend: vi.fn(), onSendText }} />),
    );
    const textarea = host.querySelector("textarea")!;
    const type = async (text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, text);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await type("Shorter names");
    const send = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(send.getAttribute("aria-label")).toBe("Send prompt");
    await act(async () => send.click());
    expect(onSendText).toHaveBeenCalledWith("Shorter names");
    expect(sendText).not.toHaveBeenCalled();
    await act(async () => take(false));
    expect(textarea.value).toBe("Shorter names");
    await act(async () => send.click());
    await act(async () => take(true));
    expect(textarea.value).toBe("");
  });

  it("maps the Logo and Creative direction steps' external reply onto the reply box", () => {
    const send = vi.fn(),
      stop = vi.fn();
    const base = {
      step: "logo" as const,
      chips: [{ id: "wordmark", label: "Wordmark", onRemove: vi.fn() }],
      placeholder: "Describe a change…",
      sendLabel: "Draw six concepts",
      canSend: true,
      acceptsText: false,
      outOfCredits: false,
      working: false,
      stopLabel: "Stop drawing",
      send,
      stop,
    };
    const action = stepReplyAction(base);
    expect(action.label).toBe("Draw six concepts");
    expect(action.onSendText).toBeUndefined();
    action.onSend!();
    expect(send).toHaveBeenCalledWith("");
    expect(stepReplyAction({ ...base, outOfCredits: true }).onSend).toBeUndefined();
    // At 0 credits Send is off and the step's own note in the chat is the only message (D-014).
    expect(stepReplyAction({ ...base, outOfCredits: true }).onSendText).toBeUndefined();
    expect(stepReplyAction({ ...base, outOfCredits: true }).blockedReason).toBeUndefined();
    expect(stepReplyAction({ ...base, working: true }).working).toMatchObject({ label: "Stop drawing" });
  });
});
