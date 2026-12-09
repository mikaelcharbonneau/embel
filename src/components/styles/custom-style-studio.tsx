"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { dialogLeave, useLeave } from "@/components/ui/leave";
import { InlineMessage } from "@/components/ui/message";
import { useToast } from "@/components/ui/toast";
import { useAccountSession } from "@/components/workspace/account-session";
import { AccountRequestError } from "@/components/workspace/account-api";
import { STYLE_UPLOAD_MAX_BYTES, STYLE_UPLOAD_TYPES } from "@/domain/custom-style-saving";
import {
  canBuildStyle,
  STYLE_BOARD_MAX_IMAGES,
  STYLE_BOARD_MIN_IMAGES_TO_BUILD,
  type CustomStyleDetail,
} from "@/domain/custom-styles";
import { sampleBuiltStyle, writeStylePrompt } from "./sample-style";
import { getStyle } from "./style-api";
import { useStyleSync, type RejectedImage, type SyncStatus } from "./style-sync";
import { rememberStockSearches, searchUnsplashStock, type StockSource } from "./stock-source";
import { StudioBoard } from "./studio-board";
import { imageSize, StudioSources, type SourceTab } from "./studio-sources";
import { StudioPreview, StudioRules } from "./studio-steps";
import {
  initialStudioState,
  rulesEdited,
  studioReducer,
  studioStateFromDetail,
  type BuiltStyle,
  type SourceImage,
} from "./studio-state";
import styles from "./studio.module.css";

const UPLOAD_TYPES = new Set<string>(STYLE_UPLOAD_TYPES);
const UPLOAD_MAX_MB = Math.round(STYLE_UPLOAD_MAX_BYTES / 1024 / 1024);
/** How long the stand-in for Build style takes, so the busy state is visible. */
const SAMPLE_BUILD_MS = 900;

const newId = () => crypto.randomUUID();

/**
 * Create a custom style, or open one again (`styleId`): a near full-window overlay with the image sources on the left
 * and the board, rules or preview on a gridded canvas. Signed in, everything saves to the workspace as you go
 * (docs/custom-styles.md); Build style is still a stand-in until the AI reading is built.
 */
export function CustomStyleStudio({
  onClose,
  styleId,
  searchStock = searchUnsplashStock,
}: {
  onClose: () => void;
  styleId?: string;
  searchStock?: StockSource;
}) {
  const { session } = useAccountSession();
  const search = useMemo(() => rememberStockSearches(searchStock), [searchStock]);
  const [loaded, setLoaded] = useState<{ id: string; detail: CustomStyleDetail } | "failed" | "missing" | null>(null);
  const account = session.status === "ready" ? session : null;

  useEffect(() => {
    if (!styleId || !account) return;
    const controller = new AbortController();
    getStyle(styleId, controller.signal).then(
      (detail) => setLoaded({ id: styleId, detail }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded(error instanceof AccountRequestError && error.status === 404 ? "missing" : "failed");
      },
    );
    return () => controller.abort();
  }, [styleId, account]);

  if (!styleId) return <StudioEditor onClose={onClose} searchStock={search} initial={null} />;
  if (loaded && typeof loaded === "object" && loaded.id === styleId)
    return <StudioEditor key={styleId} onClose={onClose} searchStock={search} initial={loaded.detail} />;
  const message =
    session.status === "checking"
      ? "Loading your style…"
      : !account
        ? "Sign in to open your styles."
        : loaded === "missing"
          ? "This style isn’t available. It may have been deleted, or it belongs to another workspace."
          : loaded === "failed"
            ? "This style couldn’t be loaded. Check your connection and try again."
            : "Loading your style…";
  return <StudioShell message={message} onClose={onClose} />;
}

/** The overlay while a style loads, or when it can't be opened. */
function StudioShell({ message, onClose }: { message: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLeave(dialog, dialogLeave());
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`e-enter-dialog ${styles.studio}`}
      aria-label="Custom style"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className={styles.canvas}>
        <div className={styles.actions}>
          <IconButton icon="x" label="Close" variant="outlined" size="sm" onClick={onClose} />
        </div>
        <div className={styles.boardEmpty}>
          <span role="status">{message}</span>
        </div>
      </div>
    </dialog>
  );
}

function StudioEditor({
  onClose,
  searchStock,
  initial,
}: {
  onClose: () => void;
  searchStock: StockSource;
  initial: CustomStyleDetail | null;
}) {
  const { session } = useAccountSession();
  const signedIn = session.status === "ready";
  const [state, dispatch] = useReducer(studioReducer, initial, (detail) =>
    detail ? studioStateFromDetail(detail) : initialStudioState,
  );
  const [styleId] = useState(() => initial?.style.id ?? newId());
  const [tab, setTab] = useState<SourceTab>("stock");
  const [collapsed, setCollapsed] = useState(false);
  const [uploads, setUploads] = useState<SourceImage[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"leave" | "rebuild" | null>(null);
  const [builtRules, setBuiltRules] = useState<BuiltStyle["rules"]>(() => initial?.style.rules ?? []);
  const [finishing, setFinishing] = useState<"save" | "close" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const objectUrls = useRef<string[]>([]);
  const files = useRef(new Map<string, File>());
  const buildTimer = useRef<number | null>(null);
  const toast = useToast();
  const prompt = writeStylePrompt(state.name, state.rules);
  const canBuild = canBuildStyle(state.board);

  const rejected = useCallback(({ image, reason }: RejectedImage) => {
    dispatch({ type: "drop", id: image.id });
    setNotice(
      reason === "full"
        ? `The board holds up to ${STYLE_BOARD_MAX_IMAGES} images. Remove one to add another.`
        : `“${image.label}” couldn’t be added. Try another picture.`,
    );
  }, []);
  const {
    status: syncStatus,
    flush,
    retry,
  } = useStyleSync({
    enabled: signedIn,
    styleId,
    state,
    initial,
    files,
    onRejected: rejected,
  });

  useLeave(dialog, dialogLeave());
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    const urls = objectUrls.current;
    return () => {
      if (buildTimer.current) window.clearTimeout(buildTimer.current);
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  // Save style marks the style saved; once the server has it, the overlay closes.
  useEffect(() => {
    if (finishing !== "save" || state.status !== "saved") return;
    let active = true;
    void flush().then((saved) => {
      if (!active) return;
      setFinishing(null);
      if (!saved) return;
      toast("Style saved. It’s on your Styles page.");
      onClose();
    });
    return () => {
      active = false;
    };
  }, [finishing, state.status, flush, toast, onClose]);

  async function requestClose() {
    if (finishing) return;
    if (!signedIn) {
      if (state.board.length > 0) setConfirm("leave");
      else onClose();
      return;
    }
    setFinishing("close");
    const saved = await flush();
    setFinishing(null);
    if (saved) onClose();
    else setConfirm("leave");
  }

  function add(image: SourceImage, at?: { x: number; y: number }) {
    if (state.board.length >= STYLE_BOARD_MAX_IMAGES && !state.board.some((item) => item.key === image.key)) {
      setNotice(`The board holds up to ${STYLE_BOARD_MAX_IMAGES} images. Remove one to add another.`);
      return;
    }
    dispatch({ type: "add", image, id: newId(), at });
  }

  async function addFiles(chosen: File[], at?: { x: number; y: number }) {
    const room = STYLE_BOARD_MAX_IMAGES - state.board.length;
    const usable = chosen.filter((file) => UPLOAD_TYPES.has(file.type) && file.size <= STYLE_UPLOAD_MAX_BYTES);
    const kept = usable.slice(0, Math.max(0, room));
    const added: SourceImage[] = [];
    for (const [index, file] of kept.entries()) {
      const src = URL.createObjectURL(file);
      objectUrls.current.push(src);
      try {
        const size = await imageSize(src);
        const image: SourceImage = {
          key: `upload:${newId()}`,
          origin: "upload",
          src,
          thumb: src,
          ...size,
          label: file.name,
          detail: "Uploaded",
          colour: null,
          credit: null,
          stock: null,
        };
        files.current.set(image.key, file);
        added.push(image);
        dispatch({
          type: "add",
          image,
          id: newId(),
          at: at ? { x: at.x + index * 24, y: at.y + index * 24 } : undefined,
        });
      } catch {
        // Unreadable: counted as left out below.
      }
    }
    setUploads((previous) => [...added, ...previous]);
    const left = chosen.length - added.length;
    setNotice(
      left > 0
        ? `${left} ${left === 1 ? "file wasn’t" : "files weren’t"} added. Use PNG, JPEG or WebP up to ${UPLOAD_MAX_MB} MB; the board holds ${STYLE_BOARD_MAX_IMAGES} images.`
        : null,
    );
  }

  function build() {
    if (!canBuild || state.building) return;
    dispatch({ type: "build-start" });
    const board = state.board;
    buildTimer.current = window.setTimeout(() => {
      const style = sampleBuiltStyle(board, newId);
      setBuiltRules(style.rules);
      dispatch({ type: "build-done", style });
    }, SAMPLE_BUILD_MS);
  }

  function rebuild() {
    const style = sampleBuiltStyle(state.board, newId);
    setBuiltRules(style.rules);
    dispatch({ type: "rebuild", style });
  }

  function save() {
    if (!signedIn || finishing) return;
    setFinishing("save");
    dispatch({ type: "status", status: "saved" });
  }

  const saveButton = (variant: "primary" | "secondary") => (
    <Button
      variant={variant}
      size="sm"
      loading={finishing === "save"}
      disabled={!signedIn}
      title={signedIn ? undefined : "Sign in to save styles"}
      onClick={save}
    >
      Save style
    </Button>
  );

  return (
    <dialog
      ref={dialog}
      className={`e-enter-dialog ${styles.studio}`}
      aria-label={initial ? `Edit ${initial.style.name}` : "Create a custom style"}
      onCancel={(event) => {
        event.preventDefault();
        if (!confirm) void requestClose();
      }}
    >
      <div className={styles.layout}>
        <StudioSources
          step={state.step}
          collapsed={collapsed}
          onCollapse={() => setCollapsed(true)}
          onExpand={() => setCollapsed(false)}
          tab={tab}
          onTab={setTab}
          board={state.board}
          uploads={uploads}
          searchStock={searchStock}
          onAdd={(image) => add(image)}
          onFiles={(chosen) => void addFiles(chosen)}
          onEditBoard={() => dispatch({ type: "step", step: "board" })}
        />
        <div className={styles.canvas}>
          <div className={styles.actions}>
            <SaveState status={syncStatus} session={session.status} onRetry={retry} />
            {state.step === "board" && (
              <span className={styles.buildHost}>
                <Button
                  variant="primary"
                  size="sm"
                  loading={state.building}
                  disabled={!canBuild}
                  aria-describedby="style-build-hint"
                  onClick={build}
                >
                  Build style
                </Button>
                <span id="style-build-hint" className={canBuild && !state.building ? "e-sr" : styles.buildHint}>
                  {state.building
                    ? "Reading each image, then combining them"
                    : canBuild
                      ? "Builds the rules from your moodboard"
                      : `Add at least ${STYLE_BOARD_MIN_IMAGES_TO_BUILD} images to build a style`}
                </span>
              </span>
            )}
            {state.step === "rules" && (
              <>
                {saveButton("secondary")}
                <Button variant="primary" size="sm" onClick={() => dispatch({ type: "step", step: "preview" })}>
                  Preview samples
                </Button>
              </>
            )}
            {state.step === "preview" && saveButton("primary")}
            <IconButton
              icon="x"
              label="Close"
              variant="outlined"
              size="sm"
              disabled={finishing === "close"}
              onClick={() => void requestClose()}
            />
          </div>
          {notice && (
            <div className={styles.notice}>
              <InlineMessage tone="warning" onDismiss={() => setNotice(null)}>
                {notice}
              </InlineMessage>
            </div>
          )}
          {state.step === "board" && (
            <StudioBoard
              board={state.board}
              selectedId={state.selectedId}
              draft={state.draft}
              composer={state.composer}
              onSelect={(id) => dispatch({ type: "select", id })}
              onFront={(id) => dispatch({ type: "front", id })}
              onMove={(id, x, y) => dispatch({ type: "move", id, x, y })}
              onRemove={(id) => dispatch({ type: "remove", id })}
              onDropImage={(image, at) => add(image, at)}
              onDropFiles={(chosen, at) => void addFiles(chosen, at)}
              onDraft={(text) => dispatch({ type: "draft", text })}
              onSend={() => dispatch({ type: "send" })}
              onComposer={(frame) => dispatch({ type: "composer", frame })}
            />
          )}
          {state.step === "rules" && (
            <StudioRules
              name={state.name}
              palette={state.palette}
              rules={state.rules}
              prompt={prompt}
              onCycle={(id) => dispatch({ type: "rule-cycle", id })}
              onEdit={(id, text) => dispatch({ type: "rule-edit", id, text })}
              onRemove={(id) => dispatch({ type: "rule-remove", id })}
              onAdd={(heading) => dispatch({ type: "rule-add", heading, id: newId() })}
              onRebuild={() => (rulesEdited(state.rules, builtRules) ? setConfirm("rebuild") : rebuild())}
            />
          )}
          {state.step === "preview" && (
            <StudioPreview
              name={state.name}
              palette={state.palette}
              seed={state.sampleSeed}
              onRegenerate={() => dispatch({ type: "regenerate" })}
              onBack={() => dispatch({ type: "step", step: "rules" })}
            />
          )}
        </div>
      </div>
      {confirm === "leave" && (
        <Dialog
          title={signedIn ? "Leave without saving your latest changes?" : "Leave without saving?"}
          description={
            signedIn
              ? "Your latest changes couldn’t be saved. What was saved before stays on your Styles page."
              : "Sign in to keep moodboards. This one’s images and notes will be gone."
          }
          size="sm"
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button data-dialog-focus="" onClick={() => setConfirm(null)}>
                Keep editing
              </Button>
              <Button variant="danger" onClick={onClose}>
                Leave
              </Button>
            </>
          }
        />
      )}
      {confirm === "rebuild" && (
        <Dialog
          title="Rebuild the rules?"
          description="Rebuilding replaces your edits to the rules with a fresh reading of the moodboard."
          size="sm"
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button data-dialog-focus="" onClick={() => setConfirm(null)}>
                Keep my edits
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setConfirm(null);
                  rebuild();
                }}
              >
                Rebuild
              </Button>
            </>
          }
        />
      )}
    </dialog>
  );
}

/** Beside the actions: nothing while saved, "Saving…" while a save runs, and a way forward when one fails. */
function SaveState({ status, session, onRetry }: { status: SyncStatus; session: string; onRetry: () => void }) {
  if (session === "checking") return <span className={styles.saveState} role="status" />;
  if (session !== "ready")
    return (
      <span className={styles.saveState} role="status">
        Sign in to save styles
      </span>
    );
  if (status === "saving")
    return (
      <span className={styles.saveState} role="status">
        Saving…
      </span>
    );
  if (status === "failed")
    return (
      <span className={styles.saveState} role="alert">
        Couldn’t save your latest changes.{" "}
        <button type="button" className="e-link" onClick={onRetry}>
          Try again
        </button>
      </span>
    );
  if (status === "conflict")
    return (
      <span className={styles.saveState} role="alert">
        This style changed in another window. Close it and open it again.
      </span>
    );
  if (status === "signed_out")
    return (
      <span className={styles.saveState} role="alert">
        You’re signed out. Sign in again to keep saving.
      </span>
    );
  return <span className={styles.saveState} role="status" />;
}
