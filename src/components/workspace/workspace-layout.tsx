"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { IconButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  arrowStep,
  fitReplyHeight,
  fitReplyWidth,
  placeReply,
  unmeasured,
  updateReplyPreferences,
  useReplyPreferences,
  type ReplyFloatBounds,
} from "./floating-reply";
import { leaveJourneyPanel, setJourneyPanelOpen } from "./shell-signals";
import { useKeyboardScrollableQuestions } from "./scroll-region-access";
import { useConversationFollow } from "./conversation-scroll";
import { ShimmerText } from "./chat-motion";
import { playArrival, useArrived } from "@/components/ui/arrivals";

const WIDE_QUERY = "(min-width: 1024px)";

function subscribeWide(onChange: () => void) {
  const query = typeof window.matchMedia === "function" ? window.matchMedia(WIDE_QUERY) : null;
  if (typeof query?.addEventListener !== "function") return () => undefined;
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
/** True at 1024 px and up, where results open in a panel beside the conversation. */
export function useWideWorkspace() {
  return useSyncExternalStore(
    subscribeWide,
    () => Boolean(window.matchMedia?.(WIDE_QUERY).matches),
    () => false,
  );
}

/** Lets the project shell hand its notices (a newer saved version, a review to do) to the conversation, which shows
 * them above its messages (over the panel while the conversation is hidden). The shell shows them in place while no
 * conversation is mounted. */
export const WorkspaceNoticeContext = createContext<{ notices: ReactNode; host: (hosted: boolean) => void } | null>(
  null,
);

export type WorkspaceMode = "question" | "panel";

/**
 * The brand conversation. It fills the space it is given (the app shell's content column) and scrolls inside it;
 * nothing in it is fixed to the window.
 *
 * - `mode="question"`: one centred column. The messages scroll; the reply dock is pinned at the bottom. The current
 *   question's options are attached to the reply box (`question`, or whatever a step renders into the element
 *   `questionHost` receives), outside the live log.
 * - `mode="panel"`: at 1024 px and up the conversation is a side chat on the left and `work` (names, inspiration,
 *   logo concepts, creative directions) opens in a panel on the right. The panel can be closed (a card in the
 *   conversation reopens it; a new `panelKey` reopens it too), and the conversation can be hidden, which leaves the
 *   same reply box floating over the panel: it can be moved and resized, by pointer or arrow keys, stays inside this
 *   layout, and its place and size are remembered per browser.
 * - Below 1024 px there is one column whatever the mode: the messages, then the results, then the reply dock.
 */
export function Workspace({
  log,
  reply,
  question,
  questionHost,
  work,
  workLabel = "Work",
  workTitle,
  workFooter,
  mode = "question",
  inlineWork = true,
  panelKey,
  pending = false,
  status,
  label = "Brand conversation",
}: {
  /** The conversation's messages, oldest first. */
  log: ReactNode;
  /** The reply box. */
  reply: ReactNode;
  /** The current question's options, attached above the reply box as one surface (`reply-question__*` blocks). */
  question?: ReactNode;
  /** Receives an element attached above the reply box, for a step that renders its question with a portal (the
   * naming questions, the logo types). It is out of sight while empty. */
  questionHost?: Ref<HTMLDivElement>;
  /** What the step shows beside the conversation: its results. */
  work?: ReactNode;
  /** The panel's accessible name. */
  workLabel?: string;
  /** The panel header's title ("Names", "Logo concepts"); `workLabel` when absent. */
  workTitle?: string;
  /** Actions pinned under the panel's results. */
  workFooter?: ReactNode;
  mode?: WorkspaceMode;
  /** In question mode, whether `work` shows under the messages (a step's notices, the slogan preview) or stays
   * mounted out of sight (a results host that is still empty). */
  inlineWork?: boolean;
  /** Names the step whose results the panel shows. A panel the person closed stays closed until this changes. */
  panelKey?: string;
  /** The conversation does not know yet what it will show (its saved work is still being read): `mode` is what
   * this browser remembers of the brand, and the sidebar is told nothing until it is known. */
  pending?: boolean;
  /** What Embel is working on, shown in the floating reply box while the conversation is hidden. */
  status?: string | null;
  label?: string;
}) {
  const wide = useWideWorkspace();
  const preferences = useReplyPreferences();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const collapseButton = useRef<HTMLButtonElement>(null);
  const reopenCard = useRef<HTMLButtonElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const follow = useConversationFollow(logRef);
  const focusAfter = useRef<"collapse-button" | "reopen-card" | "panel" | null>(null);
  const [bounds, setBounds] = useState<ReplyFloatBounds>(unmeasured);
  const [dragging, setDragging] = useState<"move" | "size" | null>(null);
  const notices = useContext(WorkspaceNoticeContext);
  const hostNotices = notices?.host;

  const hasWork = work !== undefined && work !== null && work !== false;
  const hasReply = reply !== undefined && reply !== null && reply !== false;
  // The person closed the panel for this step. Only the wide layout has a panel to close.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const key = panelKey ?? "";
  const closed = closedFor === key;
  const panelMode = hasWork && mode === "panel" && wide;
  const panelShown = panelMode && !closed;
  const floating = panelShown && hasReply && preferences.collapsed;
  useKeyboardScrollableQuestions(dock, hasReply);
  const layout = floating ? "float" : panelShown ? "split" : "column";
  const workHidden = hasWork && ((panelMode && closed) || (mode === "question" && !inlineWork));

  // The options of Embel's next question follow its reply in; a question that was already there when the brand
  // was opened is simply there (`status` is what Embel is working on, so it marks the wait).
  const questionArrived = useArrived(Boolean(question), Boolean(status));
  // A step's results opening beside the conversation, or the next step's replacing them, fade in. Not while the
  // brand is still being read, not when the window is widened, and not when the person reopens a panel they closed.
  const panelElement = useRef<HTMLElement>(null);
  const panelBefore = useRef<{ step: string | null; settled: boolean } | null>(null);
  useLayoutEffect(() => {
    const step = hasWork && mode === "panel" ? key : null;
    const before = panelBefore.current;
    panelBefore.current = { step, settled: !pending && wide };
    if (step === null || !before?.settled || before.step === step || !panelShown) return;
    if (panelElement.current) playArrival(panelElement.current);
  }, [hasWork, mode, key, pending, wide, panelShown]);

  // The sidebar narrows while the panel is open beside the conversation.
  // While the step has not said what it shows, the layout only follows what was remembered and reports nothing.
  useEffect(() => {
    if (!pending) setJourneyPanelOpen(panelShown);
  }, [panelShown, pending]);
  useEffect(() => leaveJourneyPanel, []);
  useEffect(() => {
    hostNotices?.(true);
    return () => hostNotices?.(false);
  }, [hostNotices]);

  // The layout's own size (the attached question is capped from its height) and, while it floats, the reply box's
  // and the panel footer's, so the box is kept inside. Measured again whenever any of them resizes.
  useLayoutEffect(() => {
    const measure = () => {
      const area = root.current?.getBoundingClientRect();
      const box = floating ? dock.current?.getBoundingClientRect() : undefined;
      const next = {
        width: Math.round(area?.width ?? 0),
        height: Math.round(area?.height ?? 0),
        boxHeight: Math.round(box?.height ?? 0),
        footer: floating ? Math.round(footer.current?.getBoundingClientRect().height ?? 0) : 0,
      };
      setBounds((previous) =>
        previous.width === next.width &&
        previous.height === next.height &&
        previous.boxHeight === next.boxHeight &&
        previous.footer === next.footer
          ? previous
          : next,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const node of [root.current, floating && dock.current, floating && footer.current])
      if (node) observer.observe(node);
    return () => observer.disconnect();
  }, [floating]);

  useEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = null;
    if (target === "collapse-button") collapseButton.current?.focus();
    if (target === "reopen-card") reopenCard.current?.focus();
    if (target === "panel") root.current?.querySelector<HTMLElement>("[data-conversation-panel]")?.focus();
  }, [floating, closed]);

  const placed = placeReply(preferences, bounds);
  const setCollapsed = (collapsed: boolean) => {
    // The floating box's own button disappears with it; focus returns to the button in the panel's header.
    if (!collapsed) focusAfter.current = "collapse-button";
    updateReplyPreferences((previous) => ({ ...previous, collapsed }));
  };
  const closePanel = () => {
    focusAfter.current = "reopen-card";
    setClosedFor(key);
  };
  const reopenPanel = () => {
    focusAfter.current = "panel";
    setClosedFor(null);
  };

  /** Moves or resizes from where the box is drawn now, so a remembered place outside the layout is forgotten. */
  function change(
    kind: "move" | "size",
    from: { x: number; y: number; width: number; height: number },
    remember: boolean,
  ) {
    updateReplyPreferences(
      (previous) => {
        if (kind === "size")
          return { ...previous, width: fitReplyWidth(from.width, bounds), height: fitReplyHeight(from.height) };
        const next = placeReply({ ...previous, x: from.x, y: from.y }, bounds);
        return { ...previous, x: next.x, y: next.y };
      },
      { remember },
    );
  }
  function startDrag(kind: "move" | "size", event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);
    handle.focus({ preventScroll: true });
    setDragging(kind);
    const origin = { ...placed, height: preferences.height, clientX: event.clientX, clientY: event.clientY };
    const at = (moveEvent: globalThis.PointerEvent) => {
      const dx = moveEvent.clientX - origin.clientX,
        dy = moveEvent.clientY - origin.clientY;
      return kind === "move"
        ? { ...origin, x: origin.x + dx, y: origin.y + dy }
        : { ...origin, width: origin.width + dx, height: origin.height + dy };
    };
    // While it is moved the box is the pointer: its offset is written straight to the element as a transform, so
    // nothing is laid out or rendered again on the way, and its place is saved once, where the drag ends. Resizing
    // changes the layout whatever is done, so it goes through the preferences on every move.
    const box = kind === "move" ? dock.current : null;
    let end = { x: origin.x, y: origin.y };
    const move = (moveEvent: globalThis.PointerEvent) => {
      const to = at(moveEvent);
      if (!box) {
        change(kind, to, false);
        return;
      }
      // Kept inside the conversation, as the saved place will be.
      const next = placeReply({ ...preferences, x: to.x, y: to.y }, bounds);
      end = { x: next.x, y: next.y };
      box.style.transform = `translate3d(${end.x - origin.x}px, ${end.y - origin.y}px, 0)`;
    };
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
      // The new place is drawn before the offset is taken away, so the box does not jump back for a frame.
      // Either way the place is remembered once, where the drag ended.
      flushSync(() => {
        setDragging(null);
        if (box) change("move", { ...origin, ...end }, true);
        else updateReplyPreferences((previous) => previous);
      });
      if (box) box.style.transform = "";
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }
  function nudge(kind: "move" | "size", event: KeyboardEvent<HTMLButtonElement>) {
    const step = arrowStep(event.key, event.shiftKey);
    if (!step) return;
    event.preventDefault();
    change(
      kind,
      kind === "move"
        ? { ...placed, x: placed.x + step.dx, y: placed.y + step.dy, height: preferences.height }
        : { ...placed, width: placed.width + step.dx, height: preferences.height + step.dy },
      true,
    );
  }

  const title = workTitle ?? workLabel;
  const style = (bounds.height ? { "--conversation-height": `${bounds.height}px` } : undefined) as
    CSSProperties | undefined;
  const dockStyle = floating
    ? ({
        left: placed.x,
        top: placed.y,
        width: placed.width,
        "--reply-text-height": `${preferences.height}px`,
      } as CSSProperties)
    : undefined;
  return (
    <div
      ref={root}
      className="conversation-layout conversation-workspace"
      style={style}
      data-layout={layout}
      data-mode={mode}
      aria-label={label}
      role="region"
    >
      <div className="conversation-layout__scroll">
        <div className="conversation-layout__column">
          <div className="conversation-layout__chat">
            <div className="conversation-layout__stack">
              {!floating && notices?.notices ? (
                <div className="conversation-layout__notices">{notices.notices}</div>
              ) : null}
              {/* The log announces new messages only. A status inside it (thinking, progress) is its own live
                  region, so its changes are announced once, by that region, and never a second time by the log.
                  Question options sit in the reply dock, outside it, so they are never announced as messages. */}
              <div
                ref={logRef}
                className="conversation-layout__log"
                role="log"
                aria-label="Conversation"
                aria-live="polite"
                aria-relevant="additions"
                tabIndex={0}
              >
                <div className="conversation-layout__thread">{log}</div>
              </div>
              {panelMode && closed && (
                <button
                  ref={reopenCard}
                  type="button"
                  className="conversation-panel-card"
                  aria-expanded={false}
                  aria-controls={panelId}
                  onClick={reopenPanel}
                >
                  <span className="conversation-panel-card__text">
                    <span className="conversation-panel-card__title">{title}</span>
                    <span className="conversation-panel-card__hint">Show the panel</span>
                  </span>
                  <Icon name="columns-2" />
                </button>
              )}
            </div>
          </div>
          {hasWork && (
            <section
              ref={panelElement}
              id={panelId}
              className="conversation-panel e-focus-inset"
              aria-label={workLabel}
              // Focusable from code only: reopening a finished step moves focus here once its button is gone.
              tabIndex={-1}
              hidden={workHidden}
              data-conversation-panel=""
            >
              {panelShown && (
                <header className="conversation-panel__head">
                  <IconButton
                    ref={collapseButton}
                    icon={floating ? "panel-left-open" : "panel-left-close"}
                    label={floating ? "Show the conversation" : "Hide the conversation"}
                    aria-expanded={!floating}
                    disabled={!hasReply}
                    onClick={() => setCollapsed(!preferences.collapsed)}
                  />
                  <p className="conversation-panel__title">{title}</p>
                  <IconButton icon="x" label="Close the panel" onClick={closePanel} />
                </header>
              )}
              <div className="conversation-panel__body conversation-work">
                {floating && notices?.notices ? (
                  <div className="conversation-layout__notices">{notices.notices}</div>
                ) : null}
                {work}
              </div>
              {workFooter ? (
                <div ref={footer} className="conversation-panel__foot">
                  {workFooter}
                </div>
              ) : null}
            </section>
          )}
        </div>
      </div>
      {hasReply && (
        <div
          ref={dock}
          className="conversation-dock"
          style={dockStyle}
          data-state={dragging ?? undefined}
          data-conversation-dock=""
          // Focusable from code only: a reopened step with no panel moves focus to its question here.
          tabIndex={-1}
        >
          {follow.away && !floating && (
            <button type="button" className="conversation-jump" onClick={follow.jump}>
              <Icon name="arrow-down" size="sm" />
              Jump to latest
            </button>
          )}
          <div className="reply-dock">
            {floating && (
              <div className="reply-dock__bar">
                <button
                  type="button"
                  className="reply-dock__grip"
                  aria-label="Move the reply box. Drag it, or use the arrow keys."
                  onPointerDown={(event) => startDrag("move", event)}
                  onKeyDown={(event) => nudge("move", event)}
                >
                  <span aria-hidden="true" />
                </button>
                <IconButton
                  icon="panel-left-open"
                  size="sm"
                  label="Show the conversation"
                  onClick={() => setCollapsed(false)}
                />
              </div>
            )}
            {floating && status ? (
              <div className="e-thinking reply-dock__status" role="status">
                <ShimmerText>{status}</ShimmerText>
              </div>
            ) : null}
            {question ? (
              <div className="reply-question" data-arrived={questionArrived || undefined}>
                {question}
              </div>
            ) : null}
            <div ref={questionHost} className="reply-question" data-question-host="" />
            {reply}
            {floating && (
              <button
                type="button"
                className="reply-dock__resize"
                aria-label="Resize the reply box. Drag it, or use the arrow keys."
                onPointerDown={(event) => startDrag("size", event)}
                onKeyDown={(event) => nudge("size", event)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
