"use client";

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from "react";
import { IconButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { STYLE_BOARD_MAX_IMAGES } from "@/domain/custom-styles";
import { GripGlyph, MessageGlyph } from "./studio-glyphs";
import { DRAG_TYPE, UnsplashCredit } from "./studio-sources";
import {
  clampToBoard,
  COMPOSER_DEFAULT_WIDTH,
  COMPOSER_MIN_HEIGHT,
  COMPOSER_MIN_WIDTH,
  type BoardImage,
  type ComposerFrame,
  type SourceImage,
} from "./studio-state";
import { useDictation } from "./use-dictation";
import styles from "./studio.module.css";

type Size = { width: number; height: number };
const KEEP_VISIBLE = 40;
const MINIMIZED = { w: 96, h: 38 };

/** The free-form board, its images and the floating composer. Board pixels are screen pixels: no zoom. */
export function StudioBoard({
  board,
  selectedId,
  draft,
  composer,
  onSelect,
  onFront,
  onMove,
  onRemove,
  onDropImage,
  onDropFiles,
  onDraft,
  onSend,
  onComposer,
}: {
  board: readonly BoardImage[];
  selectedId: string | null;
  draft: string;
  composer: ComposerFrame | null;
  onSelect: (id: string | null) => void;
  onFront: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onRemove: (id: string) => void;
  onDropImage: (image: SourceImage, at: { x: number; y: number }) => void;
  onDropFiles: (files: File[], at: { x: number; y: number }) => void;
  onDraft: (text: string) => void;
  onSend: () => void;
  onComposer: (frame: ComposerFrame) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const drag = useRef<{ id: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const heightOf = (image: BoardImage) => Math.round((image.w * image.height) / image.width);
  const keepVisible = (image: BoardImage, x: number, y: number) => ({
    x: Math.max(KEEP_VISIBLE - image.w, Math.min(size.width - KEEP_VISIBLE, x)),
    y: Math.max(KEEP_VISIBLE - heightOf(image), Math.min(size.height - KEEP_VISIBLE, y)),
  });

  function pointFrom(event: { clientX: number; clientY: number }) {
    const rect = surface.current?.getBoundingClientRect();
    return rect ? { x: event.clientX - rect.left, y: event.clientY - rect.top } : { x: 0, y: 0 };
  }

  function itemDown(event: PointerEvent<HTMLButtonElement>, image: BoardImage) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: image.id, sx: event.clientX, sy: event.clientY, ox: image.x, oy: image.y, moved: false };
    onFront(image.id);
  }
  function itemMove(event: PointerEvent<HTMLButtonElement>, image: BoardImage) {
    const current = drag.current;
    if (!current || current.id !== image.id) return;
    const dx = event.clientX - current.sx,
      dy = event.clientY - current.sy;
    if (!current.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    current.moved = true;
    const next = keepVisible(image, current.ox + dx, current.oy + dy);
    onMove(image.id, next.x, next.y);
  }
  function itemKey(event: KeyboardEvent<HTMLButtonElement>, image: BoardImage) {
    const step = event.shiftKey ? 32 : 8;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      const next = keepVisible(image, image.x + move[0], image.y + move[1]);
      onSelect(image.id);
      onMove(image.id, next.x, next.y);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onRemove(image.id);
      surface.current?.focus();
    }
  }

  function dragOver(event: DragEvent) {
    const types = [...event.dataTransfer.types];
    if (!types.includes(DRAG_TYPE) && !types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDropping(true);
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    setDropping(false);
    const at = pointFrom(event);
    const data = event.dataTransfer.getData(DRAG_TYPE);
    if (data) {
      try {
        onDropImage(JSON.parse(data) as SourceImage, at);
      } catch {
        // Not one of ours: ignore.
      }
      return;
    }
    if (event.dataTransfer.files.length) onDropFiles([...event.dataTransfer.files], at);
  }

  return (
    <div className={styles.boardArea}>
      <div
        ref={surface}
        className={styles.board}
        role="region"
        aria-label="Moodboard"
        aria-describedby="style-board-help"
        tabIndex={-1}
        data-dropping={dropping || undefined}
        onDragOver={dragOver}
        onDragLeave={() => setDropping(false)}
        onDrop={drop}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onSelect(null);
        }}
      >
        <p id="style-board-help" className="e-sr">
          Select an image to tell Embel what you like about it. Arrow keys move the selected image; Delete removes it.
          The board holds up to {STYLE_BOARD_MAX_IMAGES} images.
        </p>
        {board.length === 0 && (
          <div className={styles.boardEmpty}>
            <span className={styles.boardEmptyTitle}>Start your moodboard</span>
            <span>Add images from the left: stock, your Library or your own.</span>
          </div>
        )}
        {board.map((image) => {
          const selected = image.id === selectedId;
          return (
            <div
              key={image.id}
              className={styles.item}
              data-selected={selected || undefined}
              style={{ left: image.x, top: image.y, width: image.w, height: heightOf(image), zIndex: image.z }}
            >
              <button
                type="button"
                className={styles.itemHit}
                aria-label={`${image.label}${image.note ? ", has a note" : ""}`}
                aria-pressed={selected}
                style={{ background: image.colour ?? undefined }}
                onPointerDown={(event) => itemDown(event, image)}
                onPointerMove={(event) => itemMove(event, image)}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
                onClick={() => onSelect(image.id)}
                onKeyDown={(event) => itemKey(event, image)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- local files and Unsplash addresses (hotlinked, never optimised) */}
                <img src={image.src} alt="" draggable={false} />
              </button>
              {image.note && (
                <span className={styles.noteMark} title={image.note} aria-hidden="true">
                  <MessageGlyph size={14} />
                </span>
              )}
              {selected && image.credit && <UnsplashCredit credit={image.credit} className={styles.itemCredit} />}
              {selected && (
                <span className={styles.itemRemove}>
                  <IconButton
                    icon="x"
                    label="Remove from the board"
                    size="sm"
                    variant="on-artwork"
                    tooltip={false}
                    onClick={() => onRemove(image.id)}
                  />
                </span>
              )}
            </div>
          );
        })}
        {size.width > 0 && (
          <Composer
            board={size}
            frame={composer}
            selected={board.find((image) => image.id === selectedId) ?? null}
            draft={draft}
            onDraft={onDraft}
            onSend={onSend}
            onDeselect={() => onSelect(null)}
            onFrame={onComposer}
          />
        )}
      </div>
    </div>
  );
}

function Composer({
  board,
  frame,
  selected,
  draft,
  onDraft,
  onSend,
  onDeselect,
  onFrame,
}: {
  board: Size;
  frame: ComposerFrame | null;
  selected: BoardImage | null;
  draft: string;
  onDraft: (text: string) => void;
  onSend: () => void;
  onDeselect: () => void;
  onFrame: (frame: ComposerFrame) => void;
}) {
  const width = Math.min(COMPOSER_DEFAULT_WIDTH, Math.max(COMPOSER_MIN_WIDTH, board.width - 32));
  const placed: ComposerFrame = frame ?? {
    x: (board.width - width) / 2,
    y: board.height - COMPOSER_MIN_HEIGHT - 24,
    w: width,
    h: COMPOSER_MIN_HEIGHT,
    minimized: false,
  };
  const box = placed.minimized ? MINIMIZED : { w: Math.min(placed.w, board.width), h: placed.h };
  const at = clampToBoard({ x: placed.x, y: placed.y, ...box }, board);
  const current = { ...placed, ...at, w: placed.minimized ? placed.w : box.w };
  const gesture = useRef<{ kind: "move" | "resize"; sx: number; sy: number; start: ComposerFrame } | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const dictation = useDictation((text) => {
    if (!text) return;
    onDraft(draft.trim() ? `${draft.trimEnd()} ${text}` : text);
  });

  function begin(event: PointerEvent<HTMLElement>, kind: "move" | "resize") {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { kind, sx: event.clientX, sy: event.clientY, start: current };
  }
  function follow(event: PointerEvent<HTMLElement>) {
    const active = gesture.current;
    if (!active) return;
    const dx = event.clientX - active.sx,
      dy = event.clientY - active.sy;
    const start = active.start;
    if (active.kind === "move") {
      const size = start.minimized ? MINIMIZED : { w: start.w, h: start.h };
      onFrame({ ...start, ...clampToBoard({ x: start.x + dx, y: start.y + dy, ...size }, board) });
      return;
    }
    // Resizing from the bottom-left corner: the right edge stays put.
    const right = start.x + start.w;
    const x = Math.max(0, Math.min(right - COMPOSER_MIN_WIDTH, Math.round(start.x + dx)));
    const h = Math.max(COMPOSER_MIN_HEIGHT, Math.min(board.height - start.y, Math.round(start.h + dy)));
    onFrame({ ...start, x, w: right - x, h });
  }
  function end() {
    gesture.current = null;
  }
  function send() {
    if (!draft.trim()) return;
    dictation.stop();
    setAnnouncement(selected ? `Note added to ${selected.label}.` : "Note added to the moodboard.");
    onSend();
  }

  if (current.minimized)
    return (
      <div className={styles.composerMin} style={{ left: current.x, top: current.y }}>
        <span
          className={styles.grip}
          title="Drag to move"
          aria-hidden="true"
          onPointerDown={(event) => begin(event, "move")}
          onPointerMove={follow}
          onPointerUp={end}
          onPointerCancel={end}
        >
          <GripGlyph />
        </span>
        <button
          type="button"
          className={styles.composerOpen}
          aria-label="Open the composer"
          title="Open the composer"
          onClick={() => {
            const restored = { ...current, minimized: false };
            onFrame({ ...restored, ...clampToBoard({ ...restored }, board) });
          }}
        >
          <MessageGlyph />
          {draft.trim() && <span className={styles.muted}>Draft</span>}
        </button>
      </div>
    );

  return (
    <form
      className={`e-composer e-composer--floating ${styles.composer}`}
      aria-label="Tell Embel about your moodboard"
      style={{ left: current.x, top: current.y, width: current.w, height: current.h }}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) textarea.current?.focus();
      }}
    >
      <div className={styles.composerHead}>
        <span
          className={styles.grip}
          title="Drag to move"
          aria-hidden="true"
          onPointerDown={(event) => begin(event, "move")}
          onPointerMove={follow}
          onPointerUp={end}
          onPointerCancel={end}
        >
          <GripGlyph />
        </span>
        {selected && (
          <span className={styles.context}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the selected board image */}
            <img src={selected.thumb} alt={selected.label} style={{ background: selected.colour ?? undefined }} />
            <button type="button" aria-label="Remove this image from the message" title="Remove" onClick={onDeselect}>
              <Icon name="x" size="sm" />
            </button>
          </span>
        )}
        <span className={styles.spacer} />
        <button
          type="button"
          className={styles.composerButton}
          data-muted=""
          aria-label="Minimize"
          title="Minimize"
          onClick={() => {
            dictation.stop();
            onFrame({ ...current, minimized: true });
          }}
        >
          <Icon name="minus" size="sm" />
        </button>
      </div>
      <div className={styles.composerRow}>
        <textarea
          ref={textarea}
          value={draft}
          rows={1}
          aria-label="Message"
          enterKeyHint="send"
          placeholder={selected ? "What do you like about this image?" : "What do you like about these images?"}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        {dictation.listening && <span className={styles.listening}>Listening…</span>}
        {dictation.supported && (
          <button
            type="button"
            className={styles.composerButton}
            aria-label={dictation.listening ? "Stop dictation" : "Dictate"}
            title={
              dictation.blocked
                ? "Allow the microphone in your browser to dictate"
                : dictation.listening
                  ? "Stop dictation"
                  : "Dictate"
            }
            aria-pressed={dictation.listening}
            onClick={dictation.toggle}
          >
            <Icon name="mic" size="sm" />
          </button>
        )}
        <button type="submit" className={styles.composerButton} aria-label="Send" title="Send" disabled={!draft.trim()}>
          <Icon name="arrow-up" size="sm" />
        </button>
      </div>
      <span
        className={styles.resize}
        title="Drag to resize"
        aria-hidden="true"
        onPointerDown={(event) => begin(event, "resize")}
        onPointerMove={follow}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <span className="e-sr" role="status">
        {dictation.blocked ? "The microphone is blocked. Allow it in your browser to dictate." : announcement}
      </span>
    </form>
  );
}
