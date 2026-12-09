"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  inspirationPartLabels,
  inspirationParts,
  INSPIRATION_TEXT_LIMITS,
  resolveInspirationCatalog,
  type InspirationCatalogState,
  type InspirationEntry,
  type InspirationPart,
  type InspirationSection,
} from "@/domain/inspiration";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Badge, EmptyState, LoadingRegion, Skeleton } from "@/components/ui/feedback";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { InlineMessage } from "@/components/ui/message";
import { useToast } from "@/components/ui/toast";
import {
  addAdminInspiration,
  adminError,
  AdminRequestError,
  readAdminInspiration,
  updateAdminInspiration,
  updateAdminInspirations,
  uploadAdminInspirationImage,
} from "./admin-client";
import { counted } from "@/components/ui/text";

const sections: { id: InspirationSection; label: string; one: string }[] = [
  { id: "brands", label: "Brands", one: "brand" },
  { id: "logos", label: "Logos", one: "logo" },
];
const filters = [
  ["all", "Everything"],
  ["shown", "In the gallery"],
  ["hidden", "Removed"],
  ["uploaded", "Uploaded"],
  ["edited", "Edited"],
] as const;
type Filter = (typeof filters)[number][0];
const PAGE = 120;
const isEdited = (entry: InspirationEntry) => Object.keys(entry.overrides).length > 0;
const parseTags = (value: string) => [
  ...new Set(
    value
      .split(",")
      .map((tag) => tag.trim().toLowerCase())
      .filter(Boolean),
  ),
];
const thumbnail = (entry: InspirationEntry) => entry.design.parts[0]!;

type Load = { status: "loading" } | { status: "failed"; message: string; denied: boolean } | { status: "ready" };
type Catalog = { catalog: InspirationCatalogState };
/** A press that may become a drag: a box that selects, or a move of the selected images. */
type Press = {
  id: string | null;
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  additive: boolean;
  base: Set<string>;
  mode: "pending" | "select" | "move";
};
type Box = { left: number; top: number; width: number; height: number };

/** Admin · Inspiration: add, remove, describe and order the images of the Inspiration gallery. */
export function InspirationAdmin() {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [state, setState] = useState<InspirationCatalogState>({ edits: [], added: [] });
  const [section, setSection] = useState<InspirationSection>("brands");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<"edit" | "remove" | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const grid = useRef<HTMLUListElement>(null),
    press = useRef<Press | null>(null),
    lastToggled = useRef<string | null>(null),
    // A drag ends with a click on the image under the pointer; that click must not toggle it.
    dragged = useRef(false);

  const read = useCallback((signal?: AbortSignal) => {
    setLoad({ status: "loading" });
    readAdminInspiration(signal)
      .then((value) => {
        setState(value.catalog);
        setLoad({ status: "ready" });
      })
      .catch((cause: unknown) => {
        if (signal?.aborted) return;
        setLoad({
          status: "failed",
          message: adminError(cause),
          denied: cause instanceof AdminRequestError && (cause.status === 404 || cause.status === 401),
        });
      });
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) read(controller.signal);
    });
    return () => controller.abort();
  }, [read]);

  const entries = useMemo(() => resolveInspirationCatalog(state).entries, [state]);
  const inSection = useMemo(() => entries.filter((entry) => entry.section === section), [entries, section]);
  const matching = useMemo(() => {
    const terms = query.trim().toLocaleLowerCase("en").split(/\s+/u).filter(Boolean);
    return inSection.filter((entry) => {
      if (filter === "shown" && entry.hidden) return false;
      if (filter === "hidden" && !entry.hidden) return false;
      if (filter === "uploaded" && !entry.uploaded) return false;
      if (filter === "edited" && !isEdited(entry)) return false;
      const text = [entry.design.brand, entry.design.description, ...entry.design.tags]
        .join(" ")
        .toLocaleLowerCase("en");
      return terms.every((term) => text.includes(term));
    });
  }, [inSection, filter, query]);
  // Only images of the open list stay selected.
  const selected = useMemo(() => inSection.filter((entry) => chosen.has(entry.design.id)), [inSection, chosen]);
  const open = editing ? entries.find((entry) => entry.design.id === editing) : undefined;
  const noun = sections.find((item) => item.id === section)!;
  const many = (count: number) => (count === 1 ? `1 ${noun.one}` : `${count} ${noun.label.toLowerCase()}`);

  /** Runs one change and shows its result. After a failure the catalog is read again, because a
   * change to several images may have been applied to some of them. */
  const undoWith = useRef<((action: () => Promise<Catalog>, message: string) => Promise<boolean>) | null>(null);
  const apply = useCallback(
    async (action: () => Promise<Catalog>, message: string, undo?: () => Promise<Catalog>) => {
      setWorking(true);
      setError(null);
      try {
        setState((await action()).catalog);
        toast(
          message,
          undo
            ? {
                label: "Undo",
                onSelect: () => void undoWith.current?.(undo, "Back in the gallery"),
              }
            : undefined,
        );
        return true;
      } catch (cause) {
        setError(adminError(cause));
        void readAdminInspiration()
          .then((value) => setState(value.catalog))
          .catch(() => undefined);
        return false;
      } finally {
        setWorking(false);
      }
    },
    [toast],
  );
  useEffect(() => {
    undoWith.current = apply;
  }, [apply]);
  const setHidden = (entry: InspirationEntry, hidden: boolean) =>
    void apply(
      () => updateAdminInspiration(entry.design.id, { hidden }),
      hidden ? `${entry.design.brand} removed from the gallery` : `${entry.design.brand} is back in the gallery`,
      hidden ? () => updateAdminInspiration(entry.design.id, { hidden: false }) : undefined,
    );
  const clear = useCallback(() => {
    setChosen(new Set());
    lastToggled.current = null;
  }, []);
  /** A click selects or deselects one image; with Shift, every image from the last one clicked to this one. */
  function toggle(id: string, range: boolean) {
    if (dragged.current) return;
    const from = range && lastToggled.current ? matching.findIndex((e) => e.design.id === lastToggled.current) : -1,
      to = matching.findIndex((entry) => entry.design.id === id);
    setChosen((current) => {
      const next = new Set(current);
      if (from >= 0 && to >= 0)
        for (const entry of matching.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(entry.design.id);
      else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastToggled.current = id;
  }
  const change = (next: { section?: InspirationSection; filter?: Filter; query?: string }) => {
    if (next.section !== undefined) {
      setSection(next.section);
      clear();
    }
    if (next.filter !== undefined) setFilter(next.filter);
    if (next.query !== undefined) setQuery(next.query);
    setLimit(PAGE);
  };

  // Dragging with a mouse: from a selected image it moves the selection; from anywhere else it
  // draws a box that selects the images it touches. Touch scrolls the page and selects by tapping.
  const selectedIds = useMemo(() => new Set(selected.map((entry) => entry.design.id)), [selected]);
  const drag = useRef({ selectedIds, inSection, apply, many });
  useEffect(() => {
    drag.current = { selectedIds, inSection, apply, many };
  });
  useEffect(() => {
    const tileAt = (x: number, y: number) =>
      document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-entry]")?.dataset.entry ?? null;
    const update = () => {
      const current = press.current,
        list = grid.current;
      if (!current || !list) return;
      if (current.mode === "move") {
        const target = tileAt(current.clientX, current.clientY);
        setDropTarget(target && !drag.current.selectedIds.has(target) ? target : null);
        return;
      }
      if (current.mode !== "select") return;
      const x = current.clientX + window.scrollX,
        y = current.clientY + window.scrollY;
      const page = {
        left: Math.min(current.x, x),
        top: Math.min(current.y, y),
        right: Math.max(current.x, x),
        bottom: Math.max(current.y, y),
      };
      const frame = list.getBoundingClientRect();
      setBox({
        left: page.left - (frame.left + window.scrollX),
        top: page.top - (frame.top + window.scrollY),
        width: page.right - page.left,
        height: page.bottom - page.top,
      });
      const next = new Set(current.additive ? current.base : []);
      for (const tile of list.querySelectorAll<HTMLElement>("[data-entry]")) {
        const rect = tile.getBoundingClientRect(),
          left = rect.left + window.scrollX,
          top = rect.top + window.scrollY;
        if (left < page.right && left + rect.width > page.left && top < page.bottom && top + rect.height > page.top)
          next.add(tile.dataset.entry!);
      }
      setChosen(next);
    };
    let frame = 0;
    const scroll = () => {
      const current = press.current;
      if (!current || current.mode === "pending") return;
      // Near the top or bottom edge the page scrolls, so a drag can reach images off screen.
      const edge = 48,
        step = current.clientY < edge ? -14 : current.clientY > window.innerHeight - edge ? 14 : 0;
      if (step) {
        window.scrollBy(0, step);
        update();
      }
      frame = requestAnimationFrame(scroll);
    };
    const move = (event: PointerEvent) => {
      const current = press.current;
      if (!current) return;
      current.clientX = event.clientX;
      current.clientY = event.clientY;
      if (current.mode === "pending") {
        if (Math.hypot(event.clientX + window.scrollX - current.x, event.clientY + window.scrollY - current.y) < 6)
          return;
        current.mode = current.id && drag.current.selectedIds.has(current.id) ? "move" : "select";
        dragged.current = true;
        document.body.dataset.adminDrag = current.mode;
        frame = requestAnimationFrame(scroll);
      }
      event.preventDefault();
      update();
    };
    const end = (event: PointerEvent) => {
      const current = press.current;
      press.current = null;
      cancelAnimationFrame(frame);
      delete document.body.dataset.adminDrag;
      setBox(null);
      setDropTarget(null);
      if (!current || current.mode !== "move" || event.type !== "pointerup") return;
      const { selectedIds: ids, inSection: list, apply: run, many: count } = drag.current;
      const target = tileAt(event.clientX, event.clientY);
      if (!target || ids.has(target)) return;
      const position = list.filter((entry) => !ids.has(entry.design.id)).findIndex((e) => e.design.id === target);
      if (position >= 0)
        void run(() => updateAdminInspirations({ ids: [...ids], position }), `${count(ids.size)} moved`);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && press.current) end(new PointerEvent("pointercancel"));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", key);
    return () => {
      cancelAnimationFrame(frame);
      delete document.body.dataset.adminDrag;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", key);
    };
  }, []);
  function startPress(event: ReactPointerEvent<HTMLElement>) {
    dragged.current = false;
    const target = event.target as HTMLElement;
    if (event.pointerType !== "mouse" || event.button !== 0 || working || target.closest(".admin-tile__actions"))
      return;
    press.current = {
      id: target.closest<HTMLElement>("[data-entry]")?.dataset.entry ?? null,
      x: event.clientX + window.scrollX,
      y: event.clientY + window.scrollY,
      clientX: event.clientX,
      clientY: event.clientY,
      additive: event.shiftKey || event.metaKey || event.ctrlKey,
      base: new Set(chosen),
      mode: "pending",
    };
  }
  // Escape clears the selection when no dialog is open.
  const count = selected.length,
    dialogOpen = Boolean(open || adding || bulk);
  useEffect(() => {
    if (!count || dialogOpen) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !press.current) clear();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [count, dialogOpen, clear]);

  if (load.status === "loading")
    return (
      <LoadingRegion label="Loading the Inspiration catalog">
        <div className="admin-grid">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} shape="block" className="admin-tile-skeleton" />
          ))}
        </div>
      </LoadingRegion>
    );
  if (load.status === "failed")
    return load.denied ? (
      <EmptyState danger icon="lock" title="This page is not available to this account" />
    ) : (
      <EmptyState
        danger
        icon="circle-alert"
        title="The catalog could not be loaded"
        text={load.message}
        action={
          <Button variant="primary" onClick={() => read()}>
            Try again
          </Button>
        }
      />
    );

  const shownSelected = selected.filter((entry) => !entry.hidden),
    hiddenSelected = selected.filter((entry) => entry.hidden),
    ids = (list: InspirationEntry[]) => list.map((entry) => entry.design.id);
  return (
    <section className="admin-inspiration" aria-label="Inspiration images" data-selecting={count > 0 || undefined}>
      <p className="admin-lead">
        These are the images people browse in the Inspiration step. Changes show in the gallery the next time it is
        opened.
      </p>
      <div className="admin-bar">
        <div className="e-segmented" role="group" aria-label="Kind of image">
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              className="e-segmented__item"
              aria-pressed={section === item.id}
              onClick={() => change({ section: item.id })}
            >
              {item.label} · {entries.filter((entry) => entry.section === item.id).length}
            </button>
          ))}
        </div>
        <TextField
          className="admin-bar__search"
          label={`Search ${noun.label.toLowerCase()}`}
          hideLabel
          type="search"
          placeholder={`Search ${noun.label.toLowerCase()}`}
          value={query}
          onChange={(event) => change({ query: event.target.value })}
          onClear={() => change({ query: "" })}
        />
        <SelectField
          className="admin-bar__filter"
          label="Show"
          hideLabel
          value={filter}
          onChange={(event) => change({ filter: event.target.value as Filter })}
        >
          {filters.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
          Add {noun.one}
        </Button>
      </div>
      {error ? (
        <InlineMessage tone="danger" onDismiss={() => setError(null)}>
          {error}
        </InlineMessage>
      ) : null}
      <div className="admin-count">
        <p role="status">
          {matching.length === inSection.length
            ? `${inSection.length} ${noun.label.toLowerCase()}`
            : `${matching.length} of ${inSection.length} ${noun.label.toLowerCase()}`}
          {" · Click images to select them, or drag across several. Drag selected images to move them."}
        </p>
        {matching.length ? (
          <Button
            variant="quiet"
            size="sm"
            onClick={() => setChosen(new Set([...chosen, ...ids(matching)]))}
            disabled={matching.every((entry) => chosen.has(entry.design.id))}
          >
            Select all {matching.length}
          </Button>
        ) : null}
      </div>
      {matching.length ? (
        <div className="admin-grid-frame" onPointerDown={startPress}>
          <ul ref={grid} className="admin-grid" aria-busy={working || undefined}>
            {matching.slice(0, limit).map((entry) => {
              const image = thumbnail(entry),
                position = inSection.indexOf(entry) + 1,
                isSelected = chosen.has(entry.design.id),
                name = entry.design.brand;
              return (
                <li
                  key={entry.design.id}
                  className="admin-tile"
                  data-entry={entry.design.id}
                  data-hidden={entry.hidden || undefined}
                  data-selected={isSelected || undefined}
                  data-drop={dropTarget === entry.design.id || undefined}
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={isSelected}
                    className="admin-tile__open"
                    onClick={(event) => toggle(entry.design.id, event.shiftKey)}
                    onDoubleClick={() => setEditing(entry.design.id)}
                    aria-label={`${name}, position ${position}${entry.hidden ? ", removed from the gallery" : ""}`}
                  >
                    <span className="admin-tile__media" style={image.fill ? { background: image.fill } : undefined}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- catalog thumbnails are prepared files */}
                      <img src={image.thumbnail} alt="" loading="lazy" decoding="async" draggable={false} />
                    </span>
                    <span className="admin-tile__body">
                      <span className="admin-tile__name">{name}</span>
                      <span className="admin-tile__meta">
                        <span className="admin-tile__position">{position}</span>
                        {entry.hidden ? <Badge icon="eye-off">Removed</Badge> : null}
                        {entry.uploaded ? <Badge>Uploaded</Badge> : null}
                        {isEdited(entry) ? <Badge>Edited</Badge> : null}
                      </span>
                    </span>
                  </button>
                  <span className="admin-tile__check" aria-hidden="true">
                    <Icon name="check" size="sm" />
                  </span>
                  <span className="admin-tile__actions">
                    <IconButton
                      icon="pencil"
                      label={`Edit ${name}`}
                      size="sm"
                      variant="on-artwork"
                      onClick={() => setEditing(entry.design.id)}
                    />
                    <IconButton
                      icon={entry.hidden ? "rotate-ccw" : "x"}
                      label={entry.hidden ? `Put ${name} back in the gallery` : `Remove ${name} from the gallery`}
                      size="sm"
                      variant="on-artwork"
                      disabled={working}
                      onClick={() => setHidden(entry, !entry.hidden)}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
          {box ? <span className="admin-box" style={box} aria-hidden="true" /> : null}
        </div>
      ) : (
        <EmptyState
          variant="results"
          icon="images"
          title={`No ${noun.label.toLowerCase()} match`}
          action={<Button onClick={() => change({ query: "", filter: "all" })}>Show everything</Button>}
        />
      )}
      {matching.length > limit ? (
        <div className="admin-more">
          <Button onClick={() => setLimit((value) => value + PAGE)}>Show more</Button>
        </div>
      ) : null}
      {count ? (
        <div className="admin-selection" role="region" aria-label="Selected images">
          <span className="admin-selection__count" role="status">
            {count} selected
          </span>
          <Button
            size="sm"
            icon="pencil"
            disabled={working}
            onClick={() => (count === 1 ? setEditing(selected[0]!.design.id) : setBulk("edit"))}
          >
            Edit
          </Button>
          {shownSelected.length ? (
            <Button
              size="sm"
              variant="danger"
              icon="x"
              disabled={working}
              onClick={() => (count === 1 ? setHidden(selected[0]!, true) : setBulk("remove"))}
            >
              Remove
            </Button>
          ) : null}
          {hiddenSelected.length ? (
            <Button
              size="sm"
              icon="rotate-ccw"
              disabled={working}
              onClick={() =>
                void apply(
                  () => updateAdminInspirations({ ids: ids(hiddenSelected), hidden: false }),
                  `${many(hiddenSelected.length)} back in the gallery`,
                )
              }
            >
              Put back
            </Button>
          ) : null}
          <IconButton icon="x" label="Clear selection" size="sm" onClick={clear} />
        </div>
      ) : null}
      {open ? (
        <EditEntry
          key={open.design.id}
          entry={open}
          position={inSection.indexOf(open) + 1}
          total={inSection.length}
          onSaved={(catalog, message) => {
            setState(catalog);
            toast(message);
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {adding ? (
        <AddEntry
          section={section}
          onAdded={(catalog, message) => {
            setState(catalog);
            toast(message);
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {bulk === "remove" ? (
        <Dialog
          title={`Remove ${many(shownSelected.length)} from the gallery?`}
          size="sm"
          busy={working}
          onClose={() => setBulk(null)}
          footer={
            <>
              <Button data-dialog-focus onClick={() => setBulk(null)} disabled={working}>
                {shownSelected.length === 1 ? "Keep it" : "Keep them"}
              </Button>
              <Button
                variant="danger-filled"
                loading={working}
                onClick={() => {
                  const removed = ids(shownSelected);
                  void apply(
                    () => updateAdminInspirations({ ids: removed, hidden: true }),
                    `${many(removed.length)} removed from the gallery`,
                    () => updateAdminInspirations({ ids: removed, hidden: false }),
                  ).then((done) => {
                    if (done) clear();
                    setBulk(null);
                  });
                }}
              >
                Remove {shownSelected.length}
              </Button>
            </>
          }
        >
          <p>
            {shownSelected.length === 1
              ? "People will no longer see it, and the likes saved on it are cleared. You can put it back later; the likes do not come back."
              : "People will no longer see them, and the likes saved on them are cleared. You can put them back later; the likes do not come back."}
          </p>
        </Dialog>
      ) : null}
      {bulk === "edit" ? (
        <BulkEdit
          entries={selected}
          label={many(count)}
          onClose={() => setBulk(null)}
          onSave={async (input) => {
            const done = await apply(
              () => updateAdminInspirations({ ids: ids(selected), ...input }),
              `${many(count)} updated`,
            );
            if (done) setBulk(null);
            return done;
          }}
        />
      ) : null}
    </section>
  );
}

/** One change for every selected image: more tags, or a new place for all of them together. */
function BulkEdit({
  entries,
  label,
  onSave,
  onClose,
}: {
  entries: InspirationEntry[];
  label: string;
  onSave: (input: { addTags?: string[]; position?: number }) => Promise<boolean>;
  onClose: () => void;
}) {
  const [tags, setTags] = useState("");
  const [place, setPlace] = useState<"keep" | "first" | "last">("keep");
  const [busy, setBusy] = useState(false);
  const added = parseTags(tags);
  const tooMany = entries.find((entry) => new Set([...entry.design.tags, ...added]).size > 8);
  const valid = (added.length > 0 || place !== "keep") && !tooMany && added.every((tag) => tag.length <= 40);
  return (
    <Dialog
      title={`Edit ${label}`}
      description="To change a name or description, edit one image at a time."
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!valid}
            onClick={() => {
              setBusy(true);
              void onSave({
                ...(added.length ? { addTags: added } : {}),
                ...(place === "keep" ? {} : { position: place === "first" ? 0 : 100_000 }),
              }).finally(() => setBusy(false));
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="admin-form">
        <TextField
          label="Add tags"
          optional
          hint="Words people can search for, separated by commas. Added to each image's own tags."
          value={tags}
          error={tooMany ? `${tooMany.design.brand} would have more than 8 tags.` : undefined}
          onChange={(event) => setTags(event.target.value)}
        />
        <SelectField
          label="Position"
          hint="Moved together, the images keep their order."
          value={place}
          onChange={(event) => setPlace(event.target.value as typeof place)}
        >
          <option value="keep">Keep where they are</option>
          <option value="first">Move to the start</option>
          <option value="last">Move to the end</option>
        </SelectField>
      </div>
    </Dialog>
  );
}

function EditEntry({
  entry,
  position,
  total,
  onSaved,
  onClose,
}: {
  entry: InspirationEntry;
  position: number;
  total: number;
  onSaved: (catalog: InspirationCatalogState, message: string) => void;
  onClose: () => void;
}) {
  const { design, base } = entry,
    brand = entry.section === "brands";
  const [name, setName] = useState(design.brand);
  const [description, setDescription] = useState(design.description);
  const [tags, setTags] = useState(design.tags.join(", "));
  const [parts, setParts] = useState(() =>
    Object.fromEntries(design.parts.map((part) => [part.part, part.description])),
  );
  const [place, setPlace] = useState(String(position));
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const target = Number(place);
  const validPlace = Number.isInteger(target) && target >= 1 && target <= total;
  const valid =
    name.trim() && (!brand || (description.trim() && design.parts.every((part) => parts[part.part]?.trim())));
  async function run(action: () => Promise<{ catalog: InspirationCatalogState }>, message: string, close = true) {
    setBusy(true);
    setError(null);
    try {
      onSaved((await action()).catalog, message);
      if (close) onClose();
      else setConfirming(false);
    } catch (cause) {
      setError(adminError(cause));
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    run(
      () =>
        updateAdminInspiration(design.id, {
          overrides: {
            brand: name.trim(),
            tags: parseTags(tags),
            ...(brand
              ? {
                  description: description.trim(),
                  parts: Object.fromEntries(design.parts.map((part) => [part.part, parts[part.part]!.trim()])),
                }
              : {}),
          },
          ...(validPlace && target !== position ? { position: target - 1 } : {}),
        }),
      "Saved",
    );
  return (
    <Dialog
      title={design.brand}
      description={entry.hidden ? "Removed from the gallery. People do not see it." : undefined}
      size="lg"
      busy={busy}
      onClose={onClose}
      footer={
        confirming ? (
          <>
            <Button data-dialog-focus onClick={() => setConfirming(false)} disabled={busy}>
              Keep it
            </Button>
            <Button
              variant="danger-filled"
              loading={busy}
              onClick={() =>
                void run(() => updateAdminInspiration(design.id, { hidden: true }), "Removed from the gallery", false)
              }
            >
              Remove from the gallery
            </Button>
          </>
        ) : (
          <>
            {entry.hidden ? (
              <Button
                icon="eye"
                disabled={busy}
                onClick={() =>
                  void run(() => updateAdminInspiration(design.id, { hidden: false }), "Back in the gallery", false)
                }
              >
                Put back in the gallery
              </Button>
            ) : (
              <Button variant="danger" icon="eye-off" disabled={busy} onClick={() => setConfirming(true)}>
                Remove
              </Button>
            )}
            <Button variant="primary" loading={busy} disabled={!valid || !validPlace} onClick={() => void save()}>
              Save
            </Button>
          </>
        )
      }
    >
      <div className="admin-form">
        {confirming ? (
          <InlineMessage tone="warning" title={`Remove ${design.brand} from the gallery?`}>
            People will no longer see it, and the likes saved on it are cleared. You can put it back later; the likes do
            not come back.
          </InlineMessage>
        ) : null}
        {error ? <InlineMessage tone="danger">{error}</InlineMessage> : null}
        <TextField
          label="Name"
          value={name}
          maxLength={INSPIRATION_TEXT_LIMITS.brand}
          onChange={(event) => setName(event.target.value)}
        />
        {brand ? (
          <TextAreaField
            label="Description"
            hint="How the whole brand looks. Shown in the gallery and used when someone likes the whole brand."
            rows={3}
            value={description}
            maxLength={INSPIRATION_TEXT_LIMITS.description}
            onChange={(event) => setDescription(event.target.value)}
          />
        ) : null}
        <TextField
          label="Tags"
          optional
          hint="Words people can search for, separated by commas."
          value={tags}
          onChange={(event) => setTags(event.target.value)}
        />
        <TextField
          label={`Position (1 to ${total})`}
          type="number"
          min={1}
          max={total}
          inputMode="numeric"
          value={place}
          error={validPlace ? undefined : `Enter a whole number from 1 to ${total}.`}
          onChange={(event) => setPlace(event.target.value)}
        />
        <div className="admin-parts">
          {design.parts.map((part) => (
            <div key={part.part} className="admin-part">
              <span className="admin-part__media" style={part.fill ? { background: part.fill } : undefined}>
                {/* eslint-disable-next-line @next/next/no-img-element -- catalog thumbnails are prepared files */}
                <img src={part.thumbnail} alt={`${design.brand} ${inspirationPartLabels[part.part].toLowerCase()}`} />
              </span>
              {brand ? (
                <TextAreaField
                  label={`${inspirationPartLabels[part.part]} description`}
                  rows={3}
                  value={parts[part.part] ?? ""}
                  maxLength={INSPIRATION_TEXT_LIMITS.part}
                  onChange={(event) => setParts((value) => ({ ...value, [part.part]: event.target.value }))}
                />
              ) : null}
            </div>
          ))}
        </div>
        {isEdited(entry) ? (
          <p className="e-muted admin-note">
            Edited. The original name is “{base.brand}”. Clearing a change back to the original removes it.
          </p>
        ) : null}
        {entry.uploaded && brand ? (
          <p className="e-muted admin-note">
            Uploaded brands can be browsed and liked. They do not have a logo style note, so liking their logo does not
            yet steer logo concepts.
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

type Slot = { file: File | null; description: string };
const emptySlots = () =>
  Object.fromEntries(inspirationParts.map((part) => [part, { file: null, description: "" }])) as Record<
    InspirationPart,
    Slot
  >;
/** "nfl-plus.webp" becomes "Nfl Plus": a starting name the admin can correct afterwards. */
const nameFromFile = (file: File) =>
  file.name
    .replace(/\.[a-z0-9]+$/iu, "")
    .replace(/[-_]+/gu, " ")
    .trim()
    .replace(/\b\p{L}/gu, (letter) => letter.toUpperCase())
    .slice(0, INSPIRATION_TEXT_LIMITS.brand) || "Untitled";

function AddEntry({
  section,
  onAdded,
  onClose,
}: {
  section: InspirationSection;
  onAdded: (catalog: InspirationCatalogState, message: string) => void;
  onClose: () => void;
}) {
  const brand = section === "brands";
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [slots, setSlots] = useState(emptySlots);
  const [logos, setLogos] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const chosen = inspirationParts.filter((part) => slots[part].file);
  const valid = brand
    ? Boolean(
        name.trim() && description.trim() && slots.logo.file && chosen.every((part) => slots[part].description.trim()),
      )
    : logos.length > 0;
  async function addBrand() {
    const parts = [];
    for (const [index, part] of chosen.entries()) {
      setProgress(`Uploading image ${index + 1} of ${chosen.length}…`);
      parts.push({
        part,
        description: slots[part].description.trim(),
        image: await uploadAdminInspirationImage(slots[part].file!, "brands"),
      });
    }
    setProgress("Adding the brand…");
    const result = await addAdminInspiration({
      kind: "brand",
      brand: name.trim(),
      description: description.trim(),
      tags: parseTags(tags),
      parts,
    });
    onAdded(result.catalog, `${name.trim()} added`);
  }
  async function addLogos() {
    let added = 0;
    try {
      for (const [index, file] of logos.entries()) {
        setProgress(`Adding logo ${index + 1} of ${logos.length}…`);
        const image = await uploadAdminInspirationImage(file, "logos");
        const result = await addAdminInspiration({
          kind: "logo",
          brand: (logos.length === 1 && name.trim()) || nameFromFile(file),
          tags: parseTags(tags),
          parts: [{ part: "logo", image }],
        });
        added += 1;
        onAdded(result.catalog, added === 1 ? "Logo added" : `${added} logos added`);
      }
    } catch (cause) {
      // Logos already added stay added: say how far it got, and keep only the rest to retry.
      setLogos((files) => files.slice(added));
      throw new AdminRequestError(
        cause instanceof AdminRequestError ? cause.status : 0,
        `${added ? `${added} of ${logos.length} logos were added. ` : ""}${adminError(cause)}`,
      );
    }
  }
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await (brand ? addBrand() : addLogos());
      onClose();
    } catch (cause) {
      setError(adminError(cause));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }
  const accept = "image/png,image/jpeg,image/webp";
  return (
    <Dialog
      title={brand ? "Add a brand" : "Add logos"}
      description={
        brand
          ? "A brand has a logo and up to four more images. It goes first in Brands; you can move it afterwards."
          : "Each image becomes one logo in the Logos tab. They go first in the logo library; you can move them afterwards."
      }
      size="lg"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          {progress ? (
            <span className="e-muted admin-progress" role="status">
              {progress}
            </span>
          ) : null}
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!valid} onClick={() => void submit()}>
            {brand ? "Add brand" : logos.length > 1 ? `Add ${logos.length} logos` : "Add logo"}
          </Button>
        </>
      }
    >
      <div className="admin-form">
        {error ? <InlineMessage tone="danger">{error}</InlineMessage> : null}
        <InlineMessage live={false}>
          Only add images Embel has permission to show. PNG, JPEG or WebP; large images are resized.
        </InlineMessage>
        {brand ? (
          <>
            <TextField
              label="Name"
              value={name}
              maxLength={INSPIRATION_TEXT_LIMITS.brand}
              onChange={(event) => setName(event.target.value)}
            />
            <TextAreaField
              label="Description"
              hint="How the whole brand looks: its colors, type and feel, in one or two sentences."
              rows={3}
              value={description}
              maxLength={INSPIRATION_TEXT_LIMITS.description}
              onChange={(event) => setDescription(event.target.value)}
            />
            <TextField
              label="Tags"
              optional
              hint="Words people can search for, separated by commas."
              value={tags}
              onChange={(event) => setTags(event.target.value)}
            />
            {inspirationParts.map((part) => (
              <fieldset key={part} className="admin-slot">
                <legend className="e-field__label">
                  {inspirationPartLabels[part]} image
                  {part === "logo" ? null : <span className="e-field__optional"> Optional</span>}
                </legend>
                <FileInput
                  label={`${inspirationPartLabels[part]} image file`}
                  accept={accept}
                  disabled={busy}
                  onFiles={(files) =>
                    setSlots((value) => ({ ...value, [part]: { ...value[part], file: files[0] ?? null } }))
                  }
                />
                {slots[part].file ? (
                  <TextAreaField
                    label={`${inspirationPartLabels[part]} description`}
                    hint="What this image shows."
                    rows={2}
                    value={slots[part].description}
                    maxLength={INSPIRATION_TEXT_LIMITS.part}
                    onChange={(event) =>
                      setSlots((value) => ({ ...value, [part]: { ...value[part], description: event.target.value } }))
                    }
                  />
                ) : null}
              </fieldset>
            ))}
          </>
        ) : (
          <>
            <FileInput label="Logo images" accept={accept} multiple disabled={busy} onFiles={setLogos} />
            {logos.length === 1 ? (
              <TextField
                label="Name"
                optional
                hint={`Leave empty to use “${nameFromFile(logos[0]!)}” from the file name.`}
                value={name}
                maxLength={INSPIRATION_TEXT_LIMITS.brand}
                onChange={(event) => setName(event.target.value)}
              />
            ) : logos.length > 1 ? (
              <p className="e-muted admin-note">
                {counted(logos.length, "image", "images")} chosen. Each logo is named from its file name; you can rename
                them afterwards.
              </p>
            ) : null}
            <TextField
              label="Tags"
              optional
              hint="Words people can search for, separated by commas. Applied to every logo added here."
              value={tags}
              onChange={(event) => setTags(event.target.value)}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}

function FileInput({
  label,
  accept,
  multiple = false,
  disabled,
  onFiles,
}: {
  label: string;
  accept: string;
  multiple?: boolean;
  disabled: boolean;
  onFiles: (files: File[]) => void;
}) {
  return (
    <label className="admin-file">
      <span className="e-sr">{label}</span>
      <Icon name="upload" size="sm" muted />
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => onFiles([...(event.target.files ?? [])])}
      />
    </label>
  );
}
