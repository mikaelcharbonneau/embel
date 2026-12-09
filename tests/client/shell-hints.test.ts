import { describe, expect, it } from "vitest";
import { ACCOUNT_HINT_KEY, shellHintScript } from "@/components/workspace/shell-hints";
import {
  PANEL_HINT_KEY,
  brandAddress,
  expectedPanelPage,
  journeyPanelPage,
} from "@/components/workspace/shell-signals";

// The script that lays the shell out before the page runs (docs/layout-stability.md), and the rule it shares with
// the running page: which addresses show a brand's conversation.
const ID = "f08e7d88-e2f0-4336-96d1-29ffa24fca2d";
const BASE = `/brands/account/${ID}`;

function run(address: string, stored: Record<string, string>) {
  const [pathname, search = ""] = address.split("?");
  const attributes = {
    html: new Map<string, string>(),
    shell: new Map<string, string>(),
    sidebar: new Map<string, string>(),
  };
  const element = (name: keyof typeof attributes, parent?: unknown) => ({
    parentElement: parent ?? null,
    setAttribute: (key: string, value: string) => void attributes[name].set(key, value),
  });
  const shell = element("shell");
  const window = { localStorage: { getItem: (key: string) => stored[key] ?? null } };
  const document = {
    documentElement: element("html"),
    currentScript: { parentElement: element("sidebar", shell) },
  };
  const location = { pathname: pathname!, search: search ? `?${search}` : "" };
  new Function("window", "document", "location", shellHintScript)(window, document, location);
  return {
    account: attributes.html.has("data-account"),
    collapsed:
      attributes.sidebar.get("data-collapsed") === "true" && attributes.shell.get("data-sidebar") === "collapsed",
  };
}

describe("the shell's first-paint hints", () => {
  const open = [ID];
  const finished = [ID, `kit:${ID}`];
  const stored = (list: string[]) => ({ [PANEL_HINT_KEY]: JSON.stringify(list) });
  const addresses = [
    `${BASE}?view=strategy`,
    `${BASE}/inspiration`,
    `${BASE}/logo`,
    `${BASE}/logo/directions/`,
    `${BASE.toUpperCase().replace("/BRANDS/ACCOUNT", "/brands/account")}/logo`,
    BASE,
    `${BASE}?view=other`,
    `${BASE}/logo/deliverables`,
    "/brands",
    "/",
  ];

  it("starts a remembered conversation with the narrow sidebar, and only a conversation", () => {
    for (const list of [open, finished])
      for (const address of addresses) {
        const [pathname, search = ""] = address.split("?");
        const conversation = journeyPanelPage(pathname!, search ? `?${search}` : "", list) === ID;
        expect(run(address, stored(list)).collapsed, address).toBe(conversation);
        expect(run(address, {}).collapsed, address).toBe(false);
        expect(run(address, stored([`kit:${ID}`])).collapsed, address).toBe(false);
      }
    // The brand's own address leads to its conversation until the brand is finished, and to its brand kit after.
    expect(addresses.filter((address) => run(address, stored(open)).collapsed)).toHaveLength(7);
    expect(addresses.filter((address) => run(address, stored(finished)).collapsed)).toHaveLength(5);
  });

  it("keeps the narrow sidebar while a step address forwards to the brand's own address", () => {
    const at = (pathname: string, search = "") => ({ pathname, search });
    // The app already renders the new address while the browser still shows the old one.
    expect(expectedPanelPage(BASE, at(`${BASE}/logo`), finished)).toBe(ID);
    expect(expectedPanelPage(BASE, at(BASE, "?view=strategy"), finished)).toBe(ID);
    expect(expectedPanelPage(BASE, at("/brands"), finished)).toBeNull();
    expect(expectedPanelPage(BASE, at("/brands"), open)).toBe(ID);
    expect(expectedPanelPage(`${BASE}/logo/deliverables`, at(BASE, "?view=strategy"), open)).toBeNull();
    expect(expectedPanelPage("/brands", at(BASE, "?view=strategy"), open)).toBeNull();
  });

  it("remembers where a brand's own address leads", () => {
    expect(brandAddress(BASE, "")).toEqual({ brand: ID, shows: "entry" });
    expect(brandAddress(BASE, "?view=strategy")).toEqual({ brand: ID, shows: "conversation" });
    expect(brandAddress(`${BASE}/logo/deliverables`, "")).toEqual({ brand: ID, shows: "kit" });
    expect(brandAddress("/brands", "")).toBeNull();
  });

  it("keeps the person's own collapsed sidebar on every page", () => {
    for (const address of addresses) expect(run(address, { "embel.sidebar": "collapsed" }).collapsed).toBe(true);
    expect(run("/", { "embel.sidebar": "expanded" }).collapsed).toBe(false);
  });

  it("marks a browser that was signed in last time", () => {
    expect(run("/", { [ACCOUNT_HINT_KEY]: "1" }).account).toBe(true);
    expect(run("/", {}).account).toBe(false);
  });

  it("leaves the page as the server rendered it when storage is unreadable or holds something else", () => {
    expect(run(`${BASE}/logo`, { [PANEL_HINT_KEY]: "{not json" })).toEqual({ account: false, collapsed: false });
    expect(run(`${BASE}/logo`, { [PANEL_HINT_KEY]: JSON.stringify({ [ID]: true }) }).collapsed).toBe(false);
  });
});
