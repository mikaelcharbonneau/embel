"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/ui/icon";
import { CustomStyleStudio } from "./custom-style-studio";
import { useSavedStyles } from "./saved-styles";
import styles from "./styles-gallery.module.css";

/**
 * The Styles page: a gallery of visual styles to browse, and a card to create one. `/styles/new` shows the same
 * page with the Create a custom style screen open over it. Styles saved there are kept for this visit only until
 * saving to the account is connected; the placeholder card stands in for Embel's own library.
 */
export function StylesGallery({ creating = false }: { creating?: boolean }) {
  const router = useRouter();
  const saved = useSavedStyles();
  return (
    <div className={`e-container e-page ${styles.page}`}>
      <header className="e-page-header">
        <h1 className="text-title-lg">Styles</h1>
      </header>
      <ul className={`e-grid-cards ${styles.grid}`} aria-label="Styles">
        {saved.map((style) => (
          <li key={style.id}>
            <article className={`e-card ${styles.card}`} aria-labelledby={`style-${style.id}-title`}>
              <div className={`e-card__media ${styles.media}`} aria-hidden="true">
                {style.cover ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a sample drawing or a stock photo address
                  <img className={styles.cover} src={style.cover} alt="" />
                ) : (
                  <span className={styles.specimen}>Aa</span>
                )}
                <span className={styles.swatches}>
                  {style.palette.slice(0, 5).map((colour) => (
                    <span key={colour.hex} style={{ background: colour.hex }} />
                  ))}
                </span>
              </div>
              <div className="e-card__body">
                <h2 id={`style-${style.id}-title`} className="e-card__title">
                  {style.name}
                </h2>
                <p className={`e-card__next ${styles.line}`}>
                  Custom style · {style.imageCount} {style.imageCount === 1 ? "image" : "images"}
                </p>
              </div>
            </article>
          </li>
        ))}
        <li>
          <article className={`e-card ${styles.card}`} aria-labelledby="style-placeholder-title">
            <div className={`e-card__media ${styles.media}`} aria-hidden="true">
              <span className={styles.specimen}>Aa</span>
              <span className={`${styles.swatches} ${styles.placeholderSwatches}`}>
                <span />
                <span />
                <span />
                <span />
              </span>
            </div>
            <div className="e-card__body">
              <h2 id="style-placeholder-title" className="e-card__title">
                Style name
              </h2>
              <p className={`e-card__next ${styles.line}`}>A short description of the style goes here.</p>
            </div>
          </article>
        </li>
        <li>
          <Link href="/styles/new" className={`e-card e-card--interactive ${styles.card} ${styles.create}`}>
            <span className={styles.plus} aria-hidden="true">
              <Icon name="plus" />
            </span>
            <span className="e-card__title">Create a custom style</span>
            <span className={`e-card__next ${styles.line}`}>Build a moodboard and turn it into rules.</span>
          </Link>
        </li>
      </ul>
      {creating && <CustomStyleStudio onClose={() => router.replace("/styles", { scroll: false })} />}
    </div>
  );
}
