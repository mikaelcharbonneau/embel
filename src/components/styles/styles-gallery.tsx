import { Icon } from "@/components/ui/icon";
import styles from "./styles-gallery.module.css";

/**
 * The Styles page: a gallery of visual styles to browse, and a card to create one. Interface only for now: the one
 * style shown is a placeholder, and nothing here reads or saves anything yet.
 */
export function StylesGallery() {
  return (
    <div className={`e-container e-page ${styles.page}`}>
      <header className="e-page-header">
        <h1 className="text-title-lg">Styles</h1>
      </header>
      <ul className={`e-grid-cards ${styles.grid}`} aria-label="Styles">
        <li>
          <article className={`e-card ${styles.card}`} aria-labelledby="style-placeholder-title">
            <div className={`e-card__media ${styles.media}`} aria-hidden="true">
              <span className={styles.specimen}>Aa</span>
              <span className={styles.swatches}>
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
          {/* Not wired yet: the button does nothing until creating a style exists. */}
          <button type="button" className={`e-card e-card--interactive ${styles.card} ${styles.create}`}>
            <span className={styles.plus} aria-hidden="true">
              <Icon name="plus" />
            </span>
            <span className="e-card__title">Create a custom style</span>
            <span className={`e-card__next ${styles.line}`}>Describe the look you want for your brand.</span>
          </button>
        </li>
      </ul>
    </div>
  );
}
