// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRef } from "react";
import { leave, useLeave, type LeaveMotion } from "@/components/ui/leave";
import { Menu } from "@/components/ui/menu";

// docs/motion.md: closing is immediate, and what closed leaves with a short motion that takes no part in the page.
// jsdom has no layout and no animations, so both are stood in for here; the real thing was interrupted in a browser.

/** Gives an element a size and a stand-in for `animate` whose end the test decides. */
function laidOut(element: HTMLElement) {
  Object.defineProperty(element, "offsetWidth", { value: 400 });
  Object.defineProperty(element, "offsetHeight", { value: 200 });
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const animate = vi.fn(() => ({ finished }));
  Object.defineProperty(HTMLElement.prototype, "animate", { value: animate, configurable: true });
  return { animate, finish };
}

describe("the leaving copy of a removed element", () => {
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
    document.body.replaceChildren();
  });

  function panel() {
    const element = document.createElement("div");
    element.id = "panel";
    element.innerHTML = '<h2 id="title">Rename project</h2><input name="choice" type="radio" checked />';
    document.body.append(element);
    return element;
  }

  it("does nothing where the element stays in the page (React's development double run)", async () => {
    const element = panel();
    laidOut(element);
    leave(element, { to: "scale" });
    await Promise.resolve();
    expect(document.querySelector("[data-leaving]")).toBeNull();
  });

  it("leaves a copy that takes no part in the page, then removes it", async () => {
    const element = panel();
    const { animate, finish } = laidOut(element);
    leave(element, { to: "scale" });
    element.remove();
    await Promise.resolve();

    const copy = document.querySelector<HTMLElement>("[data-leaving]")!;
    expect(copy).not.toBeNull();
    expect(copy.inert).toBe(true);
    expect(copy.getAttribute("aria-hidden")).toBe("true");
    expect(copy.style.pointerEvents).toBe("none");
    // No second "title" or "panel" in the page, and no second radio group member.
    expect(copy.id).toBe("");
    expect(copy.querySelector("[id], [name]")).toBeNull();
    // It starts from where the element was (its opacity and transform when it closed) and ends unseen.
    const [frames] = animate.mock.calls[0] as unknown as [Keyframe[]];
    expect(frames[1]).toMatchObject({ opacity: 0 });

    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector("[data-leaving]")).toBeNull();
  });

  it("works for a dialog that stays in the page once it is closed", async () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    dialog.innerHTML = "<h2>Edit current brief</h2>";
    document.body.append(dialog);
    laidOut(dialog);
    leave(dialog, { to: "scale", scrim: true }, () => !dialog.open);
    dialog.removeAttribute("open");
    await Promise.resolve();
    expect(dialog.isConnected).toBe(true);
    // The copy, and nothing dimmed where the page has no scrim colour to copy.
    expect(document.querySelectorAll("dialog[data-leaving]")).toHaveLength(1);
  });

  it("puts the copy inside the open dialog the element was opened from, where it can be seen", async () => {
    const studio = document.createElement("dialog");
    studio.setAttribute("open", "");
    const wrapper = document.createElement("div");
    const confirm = document.createElement("dialog");
    confirm.setAttribute("open", "");
    wrapper.append(confirm);
    studio.append(wrapper);
    document.body.append(studio);
    laidOut(confirm);
    leave(confirm, { to: "scale" });
    confirm.remove();
    await Promise.resolve();
    expect(studio.querySelector(":scope > [data-leaving]")).not.toBeNull();
  });

  it("keeps the copy beside the element when asked, in its own layer", async () => {
    const region = document.createElement("div");
    const scrim = document.createElement("div");
    region.append(scrim);
    document.body.append(region);
    laidOut(scrim);
    leave(scrim, { to: "fade", inPlace: true, keepLayer: true });
    scrim.remove();
    await Promise.resolve();
    const copy = region.querySelector<HTMLElement>(":scope > [data-leaving]")!;
    expect(copy).not.toBeNull();
    expect(copy.style.zIndex).toBe("");
  });

  it("is skipped where the browser cannot animate", async () => {
    const element = panel();
    Object.defineProperty(element, "offsetWidth", { value: 400 });
    Object.defineProperty(element, "offsetHeight", { value: 200 });
    leave(element, { to: "sink" });
    element.remove();
    await Promise.resolve();
    expect(document.querySelector("[data-leaving]")).toBeNull();
  });
});

describe("useLeave", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
    document.body.replaceChildren();
  });

  function Box({ motion }: { motion: LeaveMotion | (() => LeaveMotion | null) }) {
    const ref = useRef<HTMLDivElement>(null);
    useLeave(ref, motion);
    return <div ref={ref} data-box="" />;
  }

  it("leaves a copy when the component is removed, and none when the motion is null", async () => {
    await act(async () => root.render(<Box motion={{ to: "sink" }} />));
    laidOut(host.querySelector<HTMLElement>("[data-box]")!);
    await act(async () => root.render(null));
    expect(document.querySelectorAll("[data-leaving]")).toHaveLength(1);
    document.querySelector("[data-leaving]")!.remove();

    await act(async () => root.render(<Box motion={() => null} />));
    laidOut(host.querySelector<HTMLElement>("[data-box]")!);
    await act(async () => root.render(null));
    expect(document.querySelector("[data-leaving]")).toBeNull();
  });
});

describe("a closing menu", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const render = () =>
    act(() =>
      root.render(
        <Menu
          trigger={(props) => (
            <button type="button" {...props}>
              Options
            </button>
          )}
          items={[{ kind: "action", label: "Rename", onSelect: () => {} }]}
        />,
      ),
    );
  const trigger = () => host.querySelector("button")!;
  const menu = () => host.querySelector<HTMLElement>('[role="menu"]')!;
  const rows = () => menu().querySelectorAll('[role="menuitem"]').length;

  it("closes at once and keeps its rows only while a fade is really running", () => {
    render();
    act(() => trigger().click());
    expect(rows()).toBe(1);

    // No transition (motion unsupported): the rows go with the menu.
    act(() => trigger().click());
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(menu().hidden).toBe(true);
    expect(menu().hasAttribute("inert")).toBe(true);
    expect(rows()).toBe(0);

    // With a transition, the state still changes on the press; the rows stay until the fade has ended.
    act(() => trigger().click());
    menu().style.transitionDuration = "0.15s";
    act(() => trigger().click());
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(menu().hidden).toBe(true);
    expect(rows()).toBe(1);
    act(() => {
      const ended = new Event("transitionend", { bubbles: true });
      Object.defineProperty(ended, "propertyName", { value: "opacity" });
      menu().dispatchEvent(ended);
    });
    expect(rows()).toBe(0);
  });

  it("turns round with the same rows when opened again while it fades", () => {
    render();
    act(() => trigger().click());
    menu().style.transitionDuration = "0.15s";
    act(() => trigger().click());
    act(() => trigger().click());
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(menu().hidden).toBe(false);
    expect(rows()).toBe(1);
  });
});
