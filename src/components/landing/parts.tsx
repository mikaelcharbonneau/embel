import type { CSSProperties, MouseEventHandler, ReactNode } from "react";
import { face, looks, type LookId } from "./looks";
import s from "./landing.module.css";

/** The parts every section shares. They are Embel's own and stay the same whatever a section wears. */

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

export function Arrow() {
  return (
    <svg className={s.arrow} viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <path d="M3 10h13M10.5 4.5 16 10l-5.5 5.5" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

/** The page's one main action. The link is a normal page load: the sign-up page lives in the app, not on this page. */
export function StartFree({
  onClick,
  small,
  className,
}: {
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  small?: boolean;
  className?: string;
}) {
  const href = "/sign-up";
  return (
    <a className={cx(s.start, small && s.startSmall, className)} href={href} onClick={onClick}>
      <span>Start free</span>
      <span className={s.startCircle}>
        <Arrow />
      </span>
    </a>
  );
}

/** A headline in two tones: the main thought, then the rest of it. */
export function Headline({
  level = 2,
  id,
  strong,
  soft,
  className,
}: {
  level?: 1 | 2;
  id?: string;
  strong: ReactNode;
  soft?: ReactNode;
  className?: string;
}) {
  const Tag = level === 1 ? "h1" : "h2";
  return (
    <Tag className={cx(s.headline, className)} id={id}>
      <span>{strong}</span>
      {soft && <span className={s.soft}> {soft}</span>}
    </Tag>
  );
}

/** Heading left, explanation right. The label of what the section wears hangs over the explanation. */
export function SectionHead({
  id,
  strong,
  soft,
  label,
  children,
}: {
  id: string;
  strong: string;
  soft?: string;
  label?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className={s.head}>
      <Headline id={id} strong={strong} soft={soft} />
      <div className={s.headAside}>
        {label}
        {children && <p>{children}</p>}
      </div>
    </header>
  );
}

/** The sewn-in label: whose brand this is, its colors and its letters. */
export function Label({ look: id, className }: { look: LookId; className?: string }) {
  const look = looks[id];
  return (
    <p className={cx(s.label, className)} translate="no">
      <strong>{look.brandName}</strong>
      <span>{look.name}</span>
      <span className={s.labelRow}>
        <i style={{ background: look.primary }} />
        <i style={{ background: look.accent }} />
        <span style={{ fontFamily: face(look.heading) }}>{look.heading}</span>
      </span>
      <span className={s.labelMade}>Made with Embel</span>
    </p>
  );
}

/** A real logo as a cut-out: its shape comes from the file, its color from the page. */
export type LogoName = keyof typeof logoSizes;
export const logoSizes = {
  "kestrel-before": [900, 200],
  "kestrel-after": [900, 266],
  "tidewild-chili": [872, 765],
  "tidewild-chosen": [900, 548],
  "orchard-apple": [761, 786],
  "orchard-chosen": [900, 563],
  "orchard-1": [900, 711],
  "orchard-2": [891, 776],
  "orchard-3": [900, 893],
  "orchard-4": [900, 857],
} as const;
export function Logo({
  name,
  alt,
  className,
  style,
}: {
  name: LogoName;
  /** Empty for a logo that only decorates. */
  alt: string;
  className?: string;
  style?: CSSProperties;
}) {
  const [width, height] = logoSizes[name];
  return (
    <span
      className={cx(s.logo, className)}
      role={alt ? "img" : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
      style={
        { "--logo": `url(/landing/logo-${name}.webp)`, aspectRatio: `${width} / ${height}`, ...style } as CSSProperties
      }
    />
  );
}

/** A picture prepared by design-assets/tools/landing-images.mjs: AVIF and WebP at two widths. */
export function Picture({
  name,
  widths,
  width,
  height,
  sizes,
  alt,
  eager,
  className,
}: {
  name: string;
  widths: readonly [number, number];
  width: number;
  height: number;
  sizes: string;
  alt: string;
  eager?: boolean;
  className?: string;
}) {
  const [small, large] = widths;
  const set = (format: string) =>
    `/landing/${name}-${small}.${format} ${small}w, /landing/${name}-${large}.${format} ${large}w`;
  return (
    <picture>
      <source type="image/avif" srcSet={set("avif")} sizes={sizes} />
      <img
        className={className}
        src={`/landing/${name}-${large}.webp`}
        srcSet={set("webp")}
        sizes={sizes}
        width={width}
        height={height}
        alt={alt}
        loading={eager ? undefined : "lazy"}
        fetchPriority={eager ? "high" : undefined}
        decoding="async"
      />
    </picture>
  );
}

/** One of the nine boards, whole. */
export function Board({
  look: id,
  sizes,
  eager,
  decorative,
  className,
}: {
  look: LookId;
  sizes: string;
  eager?: boolean;
  decorative?: boolean;
  className?: string;
}) {
  const look = looks[id];
  return (
    <Picture
      name={`board-${id}`}
      widths={[560, 1024]}
      width={1024}
      height={1024}
      sizes={sizes}
      eager={eager}
      className={className}
      alt={decorative ? "" : `${look.name}, a creative direction for ${look.brandName}, made with Embel. ${look.board}`}
    />
  );
}
