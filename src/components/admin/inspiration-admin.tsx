"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
import { Button } from "@/components/ui/button";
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
  uploadAdminInspirationImage,
} from "./admin-client";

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
  const [dragged, setDragged] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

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
  const open = editing ? entries.find((entry) => entry.design.id === editing) : undefined;
  const noun = sections.find((item) => item.id === section)!;

  async function move(id: string, position: number) {
    setMoving(true);
    setError(null);
    try {
      setState((await updateAdminInspiration(id, { position })).catalog);
      toast("Order saved");
    } catch (cause) {
      setError(adminError(cause));
    } finally {
      setMoving(false);
    }
  }
  /** Dropping on a tile places the dragged entry just before it. */
  function dropBefore(targetId: string) {
    const id = dragged;
    setDragged(null);
    if (!id || id === targetId || moving) return;
    const position = inSection.filter((entry) => entry.design.id !== id).findIndex((e) => e.design.id === targetId);
    if (position >= 0) void move(id, position);
  }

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

  return (
    <section className="admin-inspiration" aria-label="Inspiration images">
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
              onClick={() => {
                setSection(item.id);
                setLimit(PAGE);
              }}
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
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(PAGE);
          }}
          onClear={() => setQuery("")}
        />
        <SelectField
          className="admin-bar__filter"
          label="Show"
          hideLabel
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value as Filter);
            setLimit(PAGE);
          }}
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
      <p className="admin-count" role="status">
        {matching.length === inSection.length
          ? `${inSection.length} ${noun.label.toLowerCase()}`
          : `${matching.length} of ${inSection.length} ${noun.label.toLowerCase()}`}
        {" · Drag an image onto another to place it before that one, or open it to set its position."}
      </p>
      {matching.length ? (
        <ul className="admin-grid" aria-busy={moving || undefined}>
          {matching.slice(0, limit).map((entry) => {
            const image = thumbnail(entry),
              position = inSection.indexOf(entry) + 1;
            return (
              <li
                key={entry.design.id}
                className="admin-tile"
                data-hidden={entry.hidden || undefined}
                data-dragged={dragged === entry.design.id || undefined}
                draggable={!moving}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", entry.design.id);
                  setDragged(entry.design.id);
                }}
                onDragEnd={() => setDragged(null)}
                onDragOver={(event) => {
                  if (dragged && dragged !== entry.design.id) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  dropBefore(entry.design.id);
                }}
              >
                <button
                  type="button"
                  className="admin-tile__open"
                  onClick={() => setEditing(entry.design.id)}
                  aria-label={`Edit ${entry.design.brand}, position ${position}${entry.hidden ? ", removed from the gallery" : ""}`}
                >
                  <span className="admin-tile__media" style={image.fill ? { background: image.fill } : undefined}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- catalog thumbnails are prepared files */}
                    <img src={image.thumbnail} alt="" loading="lazy" decoding="async" draggable={false} />
                  </span>
                  <span className="admin-tile__body">
                    <span className="admin-tile__name">{entry.design.brand}</span>
                    <span className="admin-tile__meta">
                      <span className="admin-tile__position">{position}</span>
                      {entry.hidden ? <Badge icon="eye-off">Removed</Badge> : null}
                      {entry.uploaded ? <Badge>Uploaded</Badge> : null}
                      {isEdited(entry) ? <Badge>Edited</Badge> : null}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          variant="results"
          icon="images"
          title={`No ${noun.label.toLowerCase()} match`}
          action={
            <Button
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Show everything
            </Button>
          }
        />
      )}
      {matching.length > limit ? (
        <div className="admin-more">
          <Button onClick={() => setLimit((value) => value + PAGE)}>Show more</Button>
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
    </section>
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
                {logos.length} images chosen. Each logo is named from its file name; you can rename them afterwards.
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
