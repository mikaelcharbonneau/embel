"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { InlineMessage } from "@/components/ui/message";
import { useToast } from "@/components/ui/toast";
import { canBuildStyle, STYLE_BOARD_MAX_IMAGES, STYLE_BOARD_MIN_IMAGES_TO_BUILD } from "@/domain/custom-styles";
import { saveStyleForVisit } from "./saved-styles";
import { searchUnsplashStock, type StockSource } from "./stock-source";
import { sampleBuiltStyle, writeStylePrompt } from "./sample-style";
import { StudioBoard } from "./studio-board";
import { imageSize, StudioSources, type SourceTab } from "./studio-sources";
import { StudioPreview, StudioRules } from "./studio-steps";
import { initialStudioState, rulesEdited, studioReducer, type BuiltStyle, type SourceImage } from "./studio-state";
import styles from "./studio.module.css";

const UPLOAD_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
/** How long the stand-in for Build style takes, so the busy state is visible. */
const SAMPLE_BUILD_MS = 900;

const newId = () => crypto.randomUUID();

/**
 * Create a custom style: a near full-window overlay with the image sources on the left and the board, rules or
 * preview on a gridded canvas. Stock searches Unsplash; Build style is still a stand-in, and nothing is saved beyond this tab.
 */
export function CustomStyleStudio({
  onClose,
  searchStock = searchUnsplashStock,
}: {
  onClose: () => void;
  searchStock?: StockSource;
}) {
  const [state, dispatch] = useReducer(studioReducer, initialStudioState);
  const [tab, setTab] = useState<SourceTab>("stock");
  const [collapsed, setCollapsed] = useState(false);
  const [uploads, setUploads] = useState<SourceImage[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"leave" | "rebuild" | null>(null);
  const [builtRules, setBuiltRules] = useState<BuiltStyle["rules"]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const objectUrls = useRef<string[]>([]);
  const buildTimer = useRef<number | null>(null);
  const toast = useToast();
  const prompt = writeStylePrompt(state.name, state.rules);
  const canBuild = canBuildStyle(state.board);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    const urls = objectUrls.current;
    return () => {
      if (buildTimer.current) window.clearTimeout(buildTimer.current);
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  function requestClose() {
    if (state.board.length > 0) setConfirm("leave");
    else onClose();
  }

  function add(image: SourceImage, at?: { x: number; y: number }) {
    if (state.board.length >= STYLE_BOARD_MAX_IMAGES && !state.board.some((item) => item.key === image.key)) {
      setNotice(`The board holds up to ${STYLE_BOARD_MAX_IMAGES} images. Remove one to add another.`);
      return;
    }
    dispatch({ type: "add", image, id: newId(), at });
  }

  async function addFiles(files: File[], at?: { x: number; y: number }) {
    const room = STYLE_BOARD_MAX_IMAGES - state.board.length;
    const usable = files.filter((file) => UPLOAD_TYPES.has(file.type) && file.size <= UPLOAD_MAX_BYTES);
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
    const left = files.length - added.length;
    setNotice(
      left > 0
        ? `${left} ${left === 1 ? "file wasn’t" : "files weren’t"} added. Use PNG, JPEG or WebP up to 20 MB; the board holds ${STYLE_BOARD_MAX_IMAGES} images.`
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
    const cover = state.board.find((image) => !image.src.startsWith("blob:"))?.src ?? null;
    saveStyleForVisit({
      id: newId(),
      name: state.name,
      palette: state.palette,
      imageCount: state.board.length,
      cover,
    });
    toast("Style saved. It’s on your Styles page.");
    onClose();
  }

  return (
    <dialog
      ref={dialog}
      className={styles.studio}
      aria-label="Create a custom style"
      onCancel={(event) => {
        event.preventDefault();
        if (!confirm) requestClose();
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
          onFiles={(files) => void addFiles(files)}
          onEditBoard={() => dispatch({ type: "step", step: "board" })}
        />
        <div className={styles.canvas}>
          <div className={styles.actions}>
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
                <Button size="sm" onClick={save}>
                  Save style
                </Button>
                <Button variant="primary" size="sm" onClick={() => dispatch({ type: "step", step: "preview" })}>
                  Preview samples
                </Button>
              </>
            )}
            {state.step === "preview" && (
              <Button variant="primary" size="sm" onClick={save}>
                Save style
              </Button>
            )}
            <IconButton icon="x" label="Close" variant="outlined" size="sm" onClick={requestClose} />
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
              onDropFiles={(files, at) => void addFiles(files, at)}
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
          title="Leave without saving?"
          description="This moodboard isn’t kept yet, so its images and notes will be gone."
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
