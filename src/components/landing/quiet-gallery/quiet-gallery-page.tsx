import type { CSSProperties, ReactNode } from "react";
import Image, { getImageProps, type StaticImageData } from "next/image";
import Link from "next/link";
import { EmbelMark } from "@/components/ui/icon";
import { Arrow } from "./arrow";
import { ChatFigure } from "./chat-figure";
import { ChatReply } from "./chat-reply";
import { IdeaField, IdeaProvider, SignInLink } from "./idea";
import styles from "./quiet-gallery.module.css";
import {
  appScreens,
  blank,
  cup,
  directionPictures,
  examplePictures,
  heroPictures,
  PICTURE_QUALITY,
  planPictures,
  quettleBoard,
  stepPictures,
} from "./pictures";
import { ProductTabs } from "./product-tabs";
import {
  begin,
  closing,
  comparison,
  examples,
  faq,
  features,
  footerLinks,
  hero,
  how,
  moments,
  pricing,
  sections,
  TEA_IDEA,
} from "./words";

/** The one place the layout changes, here for the pictures and in quiet-gallery.module.css for the rest. */
const NARROW = "(max-width: 799.98px)";

/** The landing page built from the owner's own picks (docs/landing-quiet-gallery.md). */
export function QuietGalleryPage({ font }: { font: string }) {
  return (
    <IdeaProvider>
      <div className={`${styles.landing} ${font}`}>
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <Header />
        <main id="main-content" tabIndex={-1}>
          <Hero />
          <Examples />
          <How />
          <Features />
          <Comparison />
          <Pricing />
          <Faq />
          <Closing />
        </main>
        <Footer />
      </div>
    </IdeaProvider>
  );
}

function Header() {
  return (
    <header className={styles.header}>
      <a href="#top" className={styles.brand}>
        <EmbelMark />
        Embel
      </a>
      <nav aria-label="On this page">
        <ul className={styles.sentence}>
          {sections.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`}>{section.label}</a>
            </li>
          ))}
        </ul>
      </nav>
      <div className={styles.ways}>
        <SignInLink />
        <Action href="#idea">{begin}</Action>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.opening}>
        <h1 id="hero-title">{hero.title}</h1>
        <p>{hero.text}</p>
        <IdeaField id="idea" />
      </div>
      <ProductTabs
        label={hero.tabs}
        first="identity"
        moments={moments.map(({ id, label, picture }) => ({
          id,
          label,
          screen: (
            <TwoCrops
              {...appScreens[id]}
              alt={picture}
              wideSizes="74vw"
              tallSizes="74vw"
              // The other three load after what is on screen, so they are there when a tab is chosen.
              priority={id === "identity" ? "high" : "low"}
            />
          ),
        }))}
      >
        <TwoCrops {...heroPictures} alt={hero.picture} wideSizes="100vw" tallSizes="100vw" priority="high" />
      </ProductTabs>
    </section>
  );
}

function Examples() {
  return (
    <Section id="examples" title={examples.title} text={examples.text}>
      <div className={styles.gallery}>
        {(Object.keys(examples.items) as (keyof typeof examples.items)[]).map((key) => {
          const { idea, name, picture } = examples.items[key];
          return (
            <figure key={key} data-piece={key}>
              <Photo src={examplePictures[key]} alt={picture} sizes="(max-width: 799.98px) 100vw, 55vw" />
              <figcaption>
                <q>{idea}</q> <span>{name}</span>
              </figcaption>
            </figure>
          );
        })}
      </div>
    </Section>
  );
}

function How() {
  return (
    <Section id="how-it-works" title={how.title} text={how.text}>
      <ol className={styles.steps}>
        {how.steps.map((step, index) => (
          <li key={step.title}>
            <span className={styles.number} aria-hidden="true">
              {index + 1}
            </span>
            <div className={styles.stepWords}>
              <h3>{step.title}</h3>
              {step.said && (
                <p>
                  <q>{step.said}</q>
                </p>
              )}
              <p className={styles.quiet}>{step.text}</p>
            </div>
            <Photo src={stepPictures[index]!} alt={step.picture} sizes="(max-width: 799.98px) 100vw, 60vw" />
          </li>
        ))}
      </ol>
    </Section>
  );
}

function Features() {
  const { research, names, model, directions } = features;
  return (
    <Section id="features" title={features.title} text={features.text}>
      <div className={styles.features}>
        <Feature piece="research" title={research.title} text={research.text}>
          <div className={styles.panel}>
            <p>{research.question}</p>
            <ul className={styles.lines}>
              {research.options.map((option, index) => (
                <li key={option} data-chosen={index === 0 || undefined}>
                  <strong>{option}</strong>
                  {index === 0 && <span>{research.chosen}</span>}
                </li>
              ))}
            </ul>
          </div>
        </Feature>
        <Feature piece="names" title={names.title} text={names.text}>
          <div className={styles.panel}>
            <p className={styles.large}>{names.name}</p>
            <ul className={styles.lines}>
              {names.checks.map((check) => (
                <li key={check}>
                  <span>{check}</span>
                  <span>{names.check}</span>
                </li>
              ))}
            </ul>
          </div>
        </Feature>
        <Feature piece="model" title={model.title} text={model.text}>
          <div className={styles.panel}>
            <p>{model.label}</p>
            <ul className={styles.lines}>
              {model.options.map((option, index) => (
                <li key={option.name} data-chosen={index === 0 || undefined}>
                  <strong>{option.name}</strong>
                  <span>{option.provider}</span>
                </li>
              ))}
            </ul>
          </div>
        </Feature>
        <Feature piece="directions" title={directions.title} text={directions.text}>
          <div className={styles.directions} role="img" aria-label={directions.picture}>
            {directionPictures.map((board, index) => (
              <Photo
                key={index}
                src={board}
                alt=""
                sizes={index ? "(max-width: 799.98px) 28vw, 17vw" : "(max-width: 799.98px) 58vw, 34vw"}
              />
            ))}
          </div>
        </Feature>
      </div>
    </Section>
  );
}

function Comparison() {
  const { chat, embel } = comparison;
  return (
    <Section id="comparison" title={comparison.title} text={comparison.text}>
      <div className={styles.comparison}>
        <p className={styles.request}>
          <q>{TEA_IDEA}</q>
        </p>
        <ChatFigure title={chat.title} text={chat.text} more={chat.more}>
          <ChatReply />
        </ChatFigure>
        <figure>
          <Photo src={quettleBoard} alt={embel.picture} sizes="(max-width: 799.98px) 100vw, 48vw" />
          <figcaption>
            <strong>{embel.title}</strong>
            <span>{embel.text}</span>
          </figcaption>
        </figure>
      </div>
    </Section>
  );
}

function Pricing() {
  return (
    <Section id="pricing" title={pricing.title} text={pricing.text}>
      <ul className={styles.plans}>
        {pricing.plans.map((plan) => (
          <li key={plan.id} data-plan={plan.id}>
            <Photo src={planPictures[plan.id]} alt={plan.picture} sizes="(max-width: 799.98px) 100vw, 42vw" />
            <div className={styles.planWords}>
              <h3>{plan.name}</h3>
              <p className={styles.large}>
                {plan.price} <small>{pricing.month}</small>
              </p>
              <p>{plan.brands}</p>
              <p className={styles.quiet}>{plan.credits}</p>
              {plan.id === "free" ? (
                <Action href="#begin">{begin}</Action>
              ) : (
                <Action href="/plans">{pricing.choose(plan.name)}</Action>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className={styles.note}>{pricing.note}</p>
    </Section>
  );
}

function Faq() {
  return (
    <Section id="faq" title={faq.title}>
      <div className={styles.faq}>
        <Photo src={cup} alt={faq.picture} sizes="(max-width: 799.98px) 100vw, 48vw" />
        <div className={styles.answers}>
          {faq.questions.map((item) => (
            <div key={item.question}>
              <h3>{item.question}</h3>
              <p>
                {item.answer}{" "}
                {"link" in item && (
                  <Link className={styles.inlineLink} href={item.link.href}>
                    {item.link.label}
                  </Link>
                )}
              </p>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}

function Closing() {
  return (
    <section className={styles.closing} aria-labelledby="closing-title">
      <div className={styles.opening}>
        <h2 id="closing-title">{closing.title}</h2>
        <p>{closing.text}</p>
        <IdeaField id="begin" />
      </div>
      <Photo src={blank} alt={closing.picture} sizes="(max-width: 799.98px) 230vw, 100vw" />
    </section>
  );
}

function Footer() {
  return (
    <footer className={styles.footer}>
      <nav aria-label="Footer">
        <ul className={styles.sentence}>
          {sections.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`}>{section.label}</a>
            </li>
          ))}
          {footerLinks.map((link) => (
            <li key={link.href}>
              <Link href={link.href}>{link.label}</Link>
            </li>
          ))}
        </ul>
      </nav>
      <p>© {new Date().getFullYear()} Embel</p>
      <div className={styles.name} aria-hidden="true">
        Embel
      </div>
    </footer>
  );
}

/** A heading alone in the middle of a lot of space, one line under it, and the section's content below. */
function Section({ id, title, text, children }: { id: string; title: string; text?: string; children: ReactNode }) {
  return (
    <section id={id} className={styles.section} aria-labelledby={`${id}-title`}>
      <div className={styles.heading}>
        <h2 id={`${id}-title`}>{title}</h2>
        {text && <p>{text}</p>}
      </div>
      {children}
    </section>
  );
}

function Feature({
  piece,
  title,
  text,
  children,
}: {
  piece: string;
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <div data-piece={piece}>
      {children}
      <div className={styles.words}>
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
    </div>
  );
}

/** Words and an arrow, underlined: the page's only kind of button. */
function Action({ href, children }: { href: string; children: ReactNode }) {
  const words = (
    <span>
      {children}
      <Arrow />
    </span>
  );
  return href.startsWith("#") ? (
    <a className={styles.button} href={href}>
      {words}
    </a>
  ) : (
    <Link className={styles.button} href={href}>
      {words}
    </Link>
  );
}

function Photo({ src, alt, sizes }: { src: StaticImageData; alt: string; sizes: string }) {
  return <Image className={styles.photo} src={src} alt={alt} sizes={sizes} quality={PICTURE_QUALITY} />;
}

/** One picture with a wide file for desktops and tablets and a tall one for phones. */
function TwoCrops({
  wide,
  tall,
  alt,
  wideSizes,
  tallSizes,
  priority,
}: {
  wide: StaticImageData;
  tall: StaticImageData;
  alt: string;
  wideSizes: string;
  tallSizes: string;
  priority: "high" | "low";
}) {
  const shared = { alt, quality: PICTURE_QUALITY, loading: "eager", fetchPriority: priority } as const;
  const { props: narrow } = getImageProps({ ...shared, src: tall, sizes: tallSizes });
  const { props } = getImageProps({ ...shared, src: wide, sizes: wideSizes });
  return (
    <picture>
      <source
        media={NARROW}
        srcSet={narrow.srcSet}
        sizes={narrow.sizes}
        width={narrow.width as number}
        height={narrow.height as number}
      />
      {/* getImageProps gives the same attributes next/image would render. */}
      <img {...props} alt={alt} style={{} as CSSProperties} />
    </picture>
  );
}
