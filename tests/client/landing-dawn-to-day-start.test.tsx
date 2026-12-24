// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sentence, StartButton } from "@/components/landing/dawn-to-day/sentence";
import { StartProvider } from "@/components/landing/dawn-to-day/start";
import { clearLocalDrafts } from "@/components/workspace/local-drafts";
import { readPromptRecoveryState } from "@/components/workspace/prompt-recovery";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

let host: HTMLDivElement, root: Root;
const blank = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const options = (label: string) => [...host.querySelectorAll<HTMLElement>(`ul[aria-label="${label}"] [role="option"]`)];
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];
const press = (target: Element, key: string) =>
  act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const handedOver = () => readPromptRecoveryState()?.draft?.description;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  push.mockClear();
  window.sessionStorage.clear();
  window.localStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () =>
    root.render(
      <StartProvider>
        <Sentence />
        <StartButton />
      </StartProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearLocalDrafts();
  vi.unstubAllGlobals();
});

describe("starting from the landing page", () => {
  it("takes the finished sentence to Home", async () => {
    await type(blank("What you're starting"), "a night bakery");
    await act(async () => options("How it should feel")[1]!.click());
    await act(async () => buttons()[0]!.click());
    expect(push).toHaveBeenCalledExactlyOnceWith("/");
    expect(handedOver()).toBe("I'm starting a night bakery for people who buy local. It should feel calm and precise.");
  });

  it("opens an empty Home further down the page, unless the sentence was changed", async () => {
    await act(async () => buttons()[1]!.click());
    expect(push).toHaveBeenLastCalledWith("/");
    expect(handedOver()).toBeUndefined();

    await type(blank("Who it's for"), "night owls");
    await act(async () => buttons()[1]!.click());
    expect(handedOver()).toBe("I'm starting a flower farm for night owls. It should feel warm and plain-spoken.");
  });

  it("can be filled in with the arrow keys alone", async () => {
    const what = blank("What you're starting");
    await press(what, "ArrowDown");
    expect(what.getAttribute("aria-expanded")).toBe("true");
    await press(what, "ArrowDown");
    expect(document.getElementById(what.getAttribute("aria-activedescendant")!)!.textContent).toBe("a coffee roaster");
    await press(what, "Enter");
    expect(what.value).toBe("a coffee roaster");
    expect(what.getAttribute("aria-expanded")).toBe("false");
    await press(what, "ArrowUp");
    await press(what, "Escape");
    expect(what.getAttribute("aria-expanded")).toBe("false");
    expect(what.value).toBe("a coffee roaster");
  });
});
