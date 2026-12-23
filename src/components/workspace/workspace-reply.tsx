"use client";

import { AttachmentPicker } from "@/features/home-inputs/attachment-picker";
import { AttachmentChips } from "@/features/home-inputs/home-input-controls";
import { HomeVoiceControl } from "@/features/home-inputs/home-voice-control";
import type { ChatAttachments } from "@/features/home-inputs/use-chat-attachments";
import { useBrowserVoice } from "@/features/home-inputs/use-browser-voice";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { notifyCreditsChanged } from "@/components/billing/use-billing-summary";
import { IconButton } from "@/components/ui/button";
import type { StepReply } from "@/features/logo-creation/model/step-reply";

/**
 * What the reply box offers for the step on screen (design decision 2: Send is the one way forward). A step puts its
 * chosen options or results in the reply box as chips; Send with nothing typed then starts its work or moves to the
 * next step. While Embel works, Stop takes Send's place.
 */
export type WorkspaceReplyChip = string | { label: string; onRemove?: () => void; removeHeld?: boolean };
export type WorkspaceReplyAction = {
  /** Chosen options or results, shown as chips in the reply box, in the order shown ("Logo: Concept 1"). A chip
   * with `onRemove` carries a remove button (a logo type taken back before the concepts are drawn); `removeHeld`
   * keeps that button in place but switched off while the choice can't be changed for a moment. */
  chips?: readonly WorkspaceReplyChip[];
  /** The text area's placeholder for this step. */
  placeholder?: string;
  /** Send's accessible name and tooltip when nothing is typed: the work it starts or the step it opens
   * ("Draw six concepts", "Continue to Creative direction"). */
  label?: string;
  /** Called when Send is pressed with nothing typed. Without it, Send needs typed text. */
  onSend?: () => void;
  /** Typed text for this step ("describe a change"). Without it, typed text is a message to Embel. When it resolves
   * true, the text was taken and the reply box clears it (unless it was changed meanwhile). */
  onSendText?: (text: string) => void | Promise<boolean>;
  /** Typed text belongs to this step but can't be sent yet (the chosen logo is still saving): the reply box keeps it,
   * Send stays off for it and it never goes to Embel as a message. The text is shown beside it when not empty. */
  textHeld?: string;
  /** Send's accessible name while text is typed ("Use this slogan"); "Send prompt" when absent. */
  textLabel?: string;
  /** Why Send cannot start the work (no credits): Send is aria-disabled and described by this. */
  blockedReason?: string;
  /** Embel is working: Stop replaces Send. `status` says what on ("Drawing six concepts…"), for the floating reply
   * box, which shows it while the conversation is hidden. */
  working?: { label: string; onStop?: () => void; stopping?: boolean; status?: string };
};

function chipAt(action: WorkspaceReplyAction | null, index: number) {
  const chip = action?.chips?.[index];
  return typeof chip === "object" ? chip : null;
}
const chipLabel = (chip: WorkspaceReplyChip) => (typeof chip === "string" ? chip : chip.label);

/** The Logo and Creative direction steps render with `reply="external"` and report their reply box (`StepReply`);
 * this turns it into what the reply box shows. */
export function stepReplyAction(reply: StepReply): WorkspaceReplyAction {
  const usable = reply.canSend && !reply.outOfCredits;
  // A typed change goes to the step whenever the step can take it, whether or not Send could also continue now.
  const textNow = reply.acceptsText && !reply.outOfCredits && !reply.working;
  return {
    chips: reply.chips.map((chip) => ({ label: chip.label, onRemove: chip.onRemove, removeHeld: chip.removeHeld })),
    placeholder: reply.placeholder,
    label: reply.sendLabel,
    onSend: usable ? () => reply.send("") : undefined,
    onSendText: textNow ? (text) => reply.send(text) : undefined,
    textHeld: reply.holdsText && !textNow ? (reply.textStatus ?? "") : undefined,
    // At 0 credits the step says so once, in the chat, with when credits return and See plans (D-014). Send stays
    // off; the reply box adds no second message.
    blockedReason: undefined,
    working: reply.working
      ? {
          label: reply.stopLabel ?? "Stop",
          onStop: reply.stop,
          stopping: Boolean(reply.stopping),
          status: reply.workingLabel,
        }
      : undefined,
  };
}

type Registration = {
  owner: symbol;
  action: WorkspaceReplyAction;
  key: string;
  /** Fallbacks apply only when no step and no conversation action is registered. */
  fallback: boolean;
};
type Unregister = { owner: symbol; key: null };
const ReplyRegistryContext = createContext<((registration: Registration | Unregister) => void) | null>(null);

/** What decides whether the reply box must re-render: the visible state, not the handlers. */
function actionKey(action: WorkspaceReplyAction | null) {
  if (!action) return "null";
  return JSON.stringify([
    (action.chips ?? []).map((chip) =>
      typeof chip === "string" ? chip : [chip.label, Boolean(chip.onRemove), Boolean(chip.removeHeld)],
    ),
    action.placeholder ?? null,
    action.label ?? null,
    Boolean(action.onSend),
    Boolean(action.onSendText),
    action.textHeld ?? null,
    action.textLabel ?? null,
    action.blockedReason ?? null,
    action.working
      ? [
          action.working.label,
          Boolean(action.working.onStop),
          Boolean(action.working.stopping),
          action.working.status ?? null,
        ]
      : null,
  ]);
}

/**
 * Registers what the reply box does for this step while the calling component is mounted. Steps shown beside the
 * conversation (names, logo concepts, creative directions) call it with their chips, Send and Stop. The
 * latest registration with an action wins; unmounting or passing null removes it. Handlers are always called in
 * their latest version. `fallback` marks a default that any other registration replaces.
 */
export function useWorkspaceReply(action: WorkspaceReplyAction | null, options: { fallback?: boolean } = {}) {
  const register = useContext(ReplyRegistryContext);
  const [owner] = useState(() => Symbol("reply"));
  const latest = useRef(action);
  useEffect(() => {
    latest.current = action;
  });
  const key = actionKey(action);
  const fallback = Boolean(options.fallback);
  useEffect(() => {
    if (key === "null") {
      register?.({ owner, key: null });
      return;
    }
    // The registered action reads the latest handlers when it is used, never during rendering.
    const shape = latest.current!;
    const registered: WorkspaceReplyAction = {
      chips: shape.chips?.map((chip, index) =>
        typeof chip === "string" || !chip.onRemove
          ? chip
          : {
              label: chip.label,
              removeHeld: chip.removeHeld,
              onRemove: () => chipAt(latest.current, index)?.onRemove?.(),
            },
      ),
      placeholder: shape.placeholder,
      label: shape.label,
      textLabel: shape.textLabel,
      blockedReason: shape.blockedReason,
      onSend: shape.onSend ? () => latest.current?.onSend?.() : undefined,
      onSendText: shape.onSendText ? (text) => latest.current?.onSendText?.(text) : undefined,
      textHeld: shape.textHeld,
      working: shape.working && {
        label: shape.working.label,
        stopping: shape.working.stopping,
        status: shape.working.status,
        onStop: shape.working.onStop ? () => latest.current?.working?.onStop?.() : undefined,
      },
    };
    register?.({ owner, action: registered, key, fallback });
  }, [register, owner, key, fallback]);
  useEffect(() => () => register?.({ owner, key: null }), [register, owner]);
}

/** Holds the actions registered by the steps under it, for the reply box. */
export function useReplyRegistry() {
  const [registrations, setRegistrations] = useState<readonly Registration[]>([]);
  const register = useCallback((next: Registration | Unregister) => {
    setRegistrations((previous) => {
      const index = previous.findIndex((item) => item.owner === next.owner);
      if (next.key === null) return index < 0 ? previous : previous.filter((item) => item.owner !== next.owner);
      if (index >= 0 && previous[index]!.key === next.key) return previous;
      return index >= 0 ? previous.map((item, at) => (at === index ? next : item)) : [...previous, next];
    });
  }, []);
  const step = registrations.filter((item) => !item.fallback).at(-1);
  const fallback = registrations.filter((item) => item.fallback).at(-1);
  return { action: step?.action ?? null, fallback: fallback?.action ?? null, register };
}
/** Provide `register` from useReplyRegistry to the steps the conversation shows. */
export const WorkspaceReplyRegistry = ReplyRegistryContext;

/**
 * The conversation's reply box: chips for what is chosen, the text area, a dictation button and one send button. Send
 * is the one primary icon button; it is disabled only when there is nothing to send. While Embel works it becomes Stop
 * in the same place. The conversation layout draws the surface around it (with the question attached above it), so
 * the box itself has no border there.
 */
export function WorkspaceReplyBox({
  value,
  onChange,
  onSendText,
  action,
  label = "Message Embel",
  placeholder = "Reply in your own words, or ask a question…",
  readOnly = false,
  textDisabled = false,
  notice,
  attach,
  model,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Typed text, when the step has no handler of its own. */
  onSendText?: (text: string) => void;
  action: WorkspaceReplyAction | null;
  label?: string;
  placeholder?: string;
  /** The text can't be changed while a message is being saved. */
  readOnly?: boolean;
  /** Typed text can't be sent right now (the reply box still moves the step forward). */
  textDisabled?: boolean;
  /** A short line in the reply box: a save that is under way or did not go through. */
  notice?: ReactNode;
  /** Files can be added to the brand from here. On Send they are added and read first; then the typed
   * text, if any, goes out as usual. Files alone never move a step forward. */
  attach?: ChatAttachments;
  /** Which AI model answers, where a reply goes to Embel (not to a step that draws images). */
  model?: ReactNode;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const chips = action?.chips ?? [];
  const typed = value.trim();
  const working = action?.working;
  // Text the step holds never falls back to the conversation's handler: it would reach Embel as a message.
  const textHeld = action?.textHeld;
  const sendText = textHeld === undefined ? (action?.onSendText ?? onSendText) : undefined;
  const canSendText = Boolean(typed && sendText && !textDisabled);
  const canSendEmpty = Boolean(!typed && action?.onSend);
  const blocked = Boolean(!typed && action?.blockedReason);
  const attached = attach?.files.length ?? 0;
  const held = Boolean(attach?.busy);
  const sendLabel =
    typed && !attached && action?.textLabel
      ? action.textLabel
      : typed || attached
        ? "Send prompt"
        : (action?.label ?? "Send prompt");
  const voice = useBrowserVoice();
  // When Embel stops working, the work may have spent credits: the sidebar's count reads the balance again.
  const isWorking = Boolean(working);
  const wasWorking = useRef(isWorking);
  useEffect(() => {
    if (wasWorking.current && !isWorking) notifyCreditsChanged();
    wasWorking.current = isWorking;
  }, [isWorking]);
  const current = useRef({ value, onChange });
  useEffect(() => {
    current.current = { value, onChange };
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working || held) return;
    const sendTyped = () => {
      const sent = value;
      void Promise.resolve(sendText?.(sent)).then((taken) => {
        if (taken === true && current.current.value === sent) current.current.onChange("");
      });
    };
    if (attach && attached) {
      // The files join the brand and are read before the message that refers to them is sent.
      void attach.flush().then((added) => {
        if (added && canSendText) sendTyped();
      });
    } else if (canSendText) sendTyped();
    else if (canSendEmpty && !blocked) action?.onSend?.();
  }

  return (
    <form ref={form} className="e-composer workspace-reply" aria-label="Reply" onSubmit={submit} noValidate>
      {chips.length > 0 && (
        <ul className="e-cluster workspace-reply__chips" aria-label="In your reply">
          {chips.map((chip, index) => (
            <li key={`${chipLabel(chip)}-${index}`}>
              <span className="e-chip e-chip--static">
                {chipLabel(chip)}
                {typeof chip === "object" && chip.onRemove && (
                  <IconButton
                    icon="x"
                    label={`Remove ${chipLabel(chip)}`}
                    size="sm"
                    tooltip={false}
                    className="workspace-reply__remove"
                    disabled={chip.removeHeld}
                    onClick={chip.onRemove}
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {attach && <AttachmentChips files={attach.files} busy={held} onRemove={attach.remove} />}
      <label className="e-sr" htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        name="message"
        autoComplete="off"
        // Enter sends here, so a phone keyboard's return key says "send".
        enterKeyHint="send"
        value={value}
        readOnly={readOnly || held}
        maxLength={12000}
        rows={2}
        placeholder={action?.placeholder ?? placeholder}
        onChange={(event) => {
          if (!readOnly && !held) onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            form.current?.requestSubmit();
          }
        }}
      />
      <div className="e-composer__actions">
        <span className="e-grow workspace-reply__notice" id={`${id}-notice`}>
          {attach?.status ? (
            <span role="status">{attach.status}</span>
          ) : blocked ? (
            action?.blockedReason
          ) : typed && textHeld ? (
            <span role="status">{textHeld}</span>
          ) : (
            notice
          )}
        </span>
        {/* Dictation: one press and the spoken words join the reply; it never sends. Off while a message is
            being saved or Embel works. */}
        <span className="home-input-controls">
          {attach && (
            <AttachmentPicker
              files={attach.files}
              policy={attach.policy}
              availability={attach.availability}
              busy={held || readOnly || Boolean(working)}
              onAdd={attach.add}
              account={attach.account}
              size="sm"
            />
          )}
          {model}
          {attach?.error && (
            <p className="home-input-note form-error" role="alert">
              {attach.error}
            </p>
          )}
          <HomeVoiceControl
            value={value}
            onChange={onChange}
            language={voice.language}
            sessionFence="workspace-reply"
            adapter={voice.adapter}
            disabled={readOnly || held || Boolean(working)}
            size="sm"
          />
        </span>
        {working ? (
          <IconButton
            key="stop"
            size="sm"
            icon="square"
            label={working.stopping ? "Stopping…" : working.label}
            variant="primary"
            aria-disabled={!working.onStop || working.stopping || undefined}
            onClick={() => {
              if (working.onStop && !working.stopping) working.onStop();
            }}
          />
        ) : (
          <IconButton
            key="send"
            size="sm"
            type="submit"
            icon="arrow-up"
            label={sendLabel}
            variant="primary"
            disabled={held || (!canSendText && !canSendEmpty && !attached)}
            aria-disabled={(blocked && !attached) || undefined}
            aria-describedby={blocked ? `${id}-notice` : undefined}
          />
        )}
      </div>
    </form>
  );
}
