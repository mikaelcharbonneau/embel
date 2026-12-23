"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Icon, type IconName } from "./icon";

/** Whether hiding the menu will run a closing transition (not where motion is unsupported, as in tests). */
const willTransition = (menu: HTMLElement) => Number.parseFloat(window.getComputedStyle(menu).transitionDuration) > 0;

export type MenuItem =
  | { kind: "action"; label: string; icon?: IconName; onSelect: () => void; danger?: boolean; disabled?: boolean }
  | {
      kind: "link";
      label: string;
      icon?: IconName;
      href: string;
      onClick?: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
    }
  /** `detail` is a second, quieter line under the label. */
  | { kind: "choice"; label: string; detail?: string; checked: boolean; onSelect: () => void }
  | { kind: "separator" }
  | { kind: "label"; label: string };

/**
 * A floating list of actions or choices under its trigger. Opens on press, moves with the arrow keys, Home and End;
 * closes on Escape (focus returns to the trigger), on a press outside and when focus leaves. The press that closes
 * it is not passed to what is underneath. The destructive row goes last, after a separator.
 */
export function Menu({
  trigger,
  items,
  summary,
  label,
  align = "end",
  className,
  closeOn,
  flip = false,
}: {
  /** Renders the trigger; spread the props onto a button. */
  trigger: (props: {
    "aria-haspopup": "menu";
    "aria-expanded": boolean;
    "aria-controls": string;
    onClick: () => void;
    ref: RefObject<HTMLButtonElement | null>;
  }) => ReactNode;
  items: MenuItem[];
  /** A block at the top that is not a row, such as the plan and balance in the account menu. */
  summary?: ReactNode;
  /** The menu's accessible name when the trigger's own name is not enough ("Actions for Kestrel Analytics"). */
  label?: string;
  align?: "start" | "end";
  className?: string;
  /** The menu closes whenever this value changes (pass the current page, so moving pages closes it). */
  closeOn?: unknown;
  /** Keeps the menu in the window: above the trigger when there is too little room below it and more above, and
   * moved left when it would cross the right edge. For a menu that starts at its trigger (`align="start"`). */
  flip?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // The rows stay while a closed menu fades out, or it would empty and shrink as it goes. `leaving` is set only
  // when a closing transition will really run (none does where motion is unsupported, as in tests) and ends with
  // it; opening again clears it, so the same rows turn round from where they are.
  const [leaving, setLeaving] = useState(false);
  const [closedFor, setClosedFor] = useState(closeOn);
  if (closedFor !== closeOn) {
    setClosedFor(closeOn);
    setOpen(false);
    setLeaving(false);
  }
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = () => {
    const menu = menuRef.current;
    if (menu && open) setLeaving(willTransition(menu));
    setOpen(false);
  };
  const shown = open || leaving;
  const rows = () => [
    ...(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? []),
  ];

  const closeMenu = (refocus: boolean) => {
    close();
    if (refocus) triggerRef.current?.focus();
  };

  // Decided before the menu is painted. The offset sizes ignore the opening scale, so they are the full ones.
  useLayoutEffect(() => {
    const menu = menuRef.current,
      anchor = triggerRef.current?.getBoundingClientRect();
    if (!flip || !open || !menu || !anchor) return;
    const below = window.innerHeight - anchor.bottom;
    menu.dataset.side = below < menu.offsetHeight + 16 && anchor.top > below ? "top" : "bottom";
    const over = anchor.left + menu.offsetWidth + 16 - document.documentElement.clientWidth;
    menu.style.left = over > 0 ? `${-Math.min(over, Math.max(0, anchor.left - 16))}px` : "";
  }, [flip, open]);

  useEffect(() => {
    if (!open) return;
    rows()[0]?.focus();
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      // The click that follows this press must not reach what is underneath either.
      const swallow = (click: MouseEvent) => {
        document.removeEventListener("click", swallow, true);
        if (click.target !== target) return;
        click.preventDefault();
        click.stopPropagation();
      };
      document.addEventListener("click", swallow, true);
      window.setTimeout(() => document.removeEventListener("click", swallow, true), 1000);
      window.setTimeout(() => document.removeEventListener("click", swallow, true), 600);
      setLeaving(menuRef.current ? willTransition(menuRef.current) : false);
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = rows();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      event.preventDefault();
      list[(to + list.length) % list.length]?.focus();
    };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(list.length - 1);
    else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === "Tab") close();
  };

  const choose = (select: () => void) => {
    closeMenu(true);
    select();
  };

  return (
    <span className={[`e-anchor`, align === "start" && "e-anchor--start", className].filter(Boolean).join(" ")}>
      {trigger({
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": id,
        onClick: () => {
          if (open) close();
          else {
            setLeaving(false);
            setOpen(true);
          }
        },
        ref: triggerRef,
      })}
      <div
        ref={menuRef}
        id={id}
        role="menu"
        aria-label={label}
        className="e-menu"
        hidden={!open}
        // A closing menu is out of the way of the keyboard and of assistive technology at once.
        inert={!open}
        // The fade out has ended. A cancelled transition is not an end: closing a menu that is still opening
        // cancels the opening one at that same moment.
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && event.propertyName === "opacity" && !open) setLeaving(false);
        }}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null;
          if (next && !menuRef.current?.contains(next) && !triggerRef.current?.contains(next)) close();
        }}
      >
        {summary && shown ? (
          <>
            <div className="e-menu__summary">{summary}</div>
            <div className="e-menu__separator" role="separator" />
          </>
        ) : null}
        {shown &&
          items.map((item, index) => {
            if (item.kind === "separator") return <div key={index} className="e-menu__separator" role="separator" />;
            if (item.kind === "label")
              return (
                <div key={index} className="e-menu__label" role="presentation">
                  {item.label}
                </div>
              );
            if (item.kind === "link")
              return (
                <Link
                  key={index}
                  href={item.href}
                  role="menuitem"
                  tabIndex={-1}
                  className="e-menu__item"
                  onClick={(event) => {
                    item.onClick?.(event);
                    close();
                  }}
                >
                  {item.icon ? <Icon name={item.icon} size="sm" /> : null}
                  <span className="e-menu__text">{item.label}</span>
                </Link>
              );
            if (item.kind === "choice")
              return (
                <button
                  key={index}
                  type="button"
                  role="menuitemradio"
                  aria-checked={item.checked}
                  tabIndex={-1}
                  className={item.detail ? "e-menu__item menu-choice--detailed" : "e-menu__item"}
                  // A choice is somebody's own text (a workspace name): when the row cuts it, the tooltip has it all.
                  title={item.label}
                  onClick={() => choose(item.onSelect)}
                >
                  <span className="e-menu__text">
                    {item.label}
                    {item.detail && <span className="menu-choice__detail">{item.detail}</span>}
                  </span>
                  <Icon name="check" size="sm" className="e-menu__check" />
                </button>
              );
            return (
              <button
                key={index}
                type="button"
                role="menuitem"
                tabIndex={-1}
                aria-disabled={item.disabled || undefined}
                className={item.danger ? "e-menu__item e-menu__item--danger" : "e-menu__item"}
                onClick={() => {
                  if (!item.disabled) choose(item.onSelect);
                }}
              >
                {item.icon ? <Icon name={item.icon} size="sm" /> : null}
                <span className="e-menu__text">{item.label}</span>
              </button>
            );
          })}
      </div>
    </span>
  );
}
