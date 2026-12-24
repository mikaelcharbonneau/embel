import Link from "next/link";
import styles from "./dawn-to-day.module.css";
import { Morning } from "./morning";
import { Picture } from "./picture";
import { Sentence, StartButton } from "./sentence";

/** Embel's landing page as one morning: it starts at five, in the dark, and ends at noon. */
export function DawnToDay() {
  return (
    <Morning>
      <main id="main-content" tabIndex={-1}>
        <section id="start" data-section="start" className={styles.start}>
          <div data-words="">
            <h1>
              <span className={styles.dim}>In the dark, every idea looks the same.</span>{" "}
              <span>Let&rsquo;s bring yours into the light.</span>
            </h1>
            <p className={styles.lead}>
              One sentence becomes a complete brand: the strategy, the name, the logo and every file you need.
            </p>
            <Sentence />
          </div>
        </section>

        <section id="questions" data-section="questions" className={styles.questions}>
          <Heading
            dim="At five in the morning, an idea is mostly questions."
            lit="You don’t have to answer them alone."
          >
            We take them one at a time, in the order that makes the next one easier. You decide, and we do the work in
            between.
          </Heading>
          <ul className={styles.asked}>
            {QUESTIONS.map(({ question, answer }) => (
              <li key={question}>
                <h3>{question}</h3>
                <p>{answer}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="steps" data-section="steps" className={styles.how}>
          <Heading dim="Four steps, one conversation." lit="We ask, you answer in plain words.">
            Every question comes with answers to choose from, and you can always write your own. The screens show
            Tidewild Hot Sauce, a sample brand.
          </Heading>
          <ol className={styles.steps}>
            {STEPS.map(({ name, words, picture }) => (
              <li key={name}>
                <div className={styles.step}>
                  <div>
                    <h3>{name}</h3>
                    <p>{words}</p>
                  </div>
                </div>
                <div className={styles.window}>
                  <Picture {...picture} />
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section data-section="sunrise" className={styles.sunrise} aria-labelledby="sunrise">
          <div>
            <h2 id="sunrise">Now yours has a color of its own.</h2>
          </div>
        </section>

        <section id="kit" data-section="kit" className={styles.kit}>
          <Heading dim="Everything it needs for its first day." lit="Ready to download.">
            These are Tidewild&rsquo;s files, just as Embel made them. They started as one paragraph about a hot sauce.
          </Heading>
          <div className={styles.row}>
            <div className={styles.rowWords}>
              <h3>Three looks to choose from</h3>
              <p>
                With your logo chosen, we show it at work in three ways, each with its own colors, type and pictures.
                You pick the one that feels right.
              </p>
            </div>
            <div className={styles.looks}>
              <Picture
                name="tidewild-look-1"
                alt="The first look: hot-pepper red and sea green, with the logo on a bottle, a market stall and a post."
                width={1024}
                height={1024}
              />
              <Picture
                name="tidewild-look-2"
                alt="The second look for the same logo, in other colors."
                width={640}
                height={640}
              />
              <Picture
                name="tidewild-look-3"
                alt="The third look for the same logo, in other colors."
                width={640}
                height={640}
              />
            </div>
          </div>
          <div className={styles.row}>
            <div className={styles.rowWords}>
              <h3>Files you can use today</h3>
              <p>
                Your logo for light and dark backgrounds, a profile picture, posts and banners in the right sizes, your
                colors, and links to your fonts.
              </p>
            </div>
            <div className={styles.files}>
              <Picture name="tidewild-banner" alt="A banner with the logo and the slogan." width={1500} height={375} />
              <Picture name="tidewild-profile" alt="A profile picture with the logo." width={640} height={640} />
              <Picture name="tidewild-post" alt="A square post with the slogan." width={640} height={640} />
              <Picture
                name="tidewild-logo-reversed"
                alt="The logo in white, for dark backgrounds."
                width={640}
                height={640}
                className={styles.onRed}
              />
            </div>
          </div>
          <div className={styles.row}>
            <div className={styles.rowWords}>
              <h3>Guidelines anyone can follow</h3>
              <p>
                Which colors go together, how much room the logo needs, how you sound. Hand them to a printer, a
                developer or a friend who&rsquo;s helping out.
              </p>
            </div>
            <Picture
              name="tidewild-guidelines"
              alt="A page of the guidelines: four colors with their codes, and which pairs are easy to read."
              width={1500}
              height={1103}
            />
          </div>
        </section>

        <section id="brands" data-section="brands" className={styles.brands}>
          <Heading dim="Here’s what went in." lit="Here’s what came out.">
            Two more sample brands. The companies are invented; the words are what we typed, and the pictures are what
            Embel made of them.
          </Heading>
          {BRANDS.map(({ name, typed, picture }) => (
            <figure key={name} className={styles.example}>
              <figcaption>
                <h3>{name}</h3>
                <p>{typed}</p>
              </figcaption>
              <Picture {...picture} width={1024} height={1024} />
            </figure>
          ))}
        </section>

        <section id="price" data-section="price" className={styles.price}>
          <Heading dim="Then from $7.99 a month." lit="Free until you need more." litFirst>
            You get 30 credits every month, and one complete brand takes 18 or 19 of them. If you need more, pick a
            plan. You can cancel any time.
          </Heading>
          <Link className={styles.link} href="/plans">
            Compare the plans
          </Link>
        </section>

        <section id="answers" data-section="answers" className={styles.answers}>
          <h2>Before you start</h2>
          <div>
            {ANSWERS.map(({ question, answer }) => (
              <details key={question}>
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="begin" data-section="begin" className={styles.begin}>
          <div data-words="">
            <h2>
              <span className={styles.dim}>It&rsquo;s daylight.</span> <span>Let&rsquo;s begin.</span>
            </h2>
            <StartButton />
          </div>
        </section>
      </main>

      <footer data-section="foot" className={styles.foot}>
        <nav aria-label="Embel">
          <Link href="/plans">Plans</Link>
          <Link href="/help">Help</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/sign-in">Sign in</Link>
        </nav>
        <p>&copy; {new Date().getFullYear()} Embel</p>
        <p className={styles.name} aria-hidden="true">
          Embel
        </p>
      </footer>
    </Morning>
  );
}

type HeadingProps = { dim: string; lit: string; litFirst?: boolean; children: React.ReactNode };

/** A heading in two tones on the left, and what it means on the right. */
function Heading({ dim, lit, litFirst = false, children }: HeadingProps) {
  const quiet = <span className={styles.dim}>{dim}</span>;
  const clear = <span>{lit}</span>;
  return (
    <div className={styles.heading}>
      <h2>
        {litFirst ? clear : quiet} {litFirst ? quiet : clear}
      </h2>
      <p>{children}</p>
    </div>
  );
}

const QUESTIONS = [
  {
    question: "Who else is doing this?",
    answer: "We look for companies like yours as soon as you send your sentence, and tell you why each one matters.",
  },
  {
    question: "Who is it really for?",
    answer: "We describe the people most likely to want it. You pick the ones you’d like to speak to first.",
  },
  {
    question: "What should I call it?",
    answer:
      "We bring up to a hundred names, each in its own lettering. For the ones you like, we look up web domains, social handles and some trademark registers.",
  },
  {
    question: "How do I know the logo is right?",
    answer: "You see six side by side, and you can say in your own words what to change.",
  },
  {
    question: "And the colors, the type, the posts?",
    answer: "They’re built around your logo, so everything belongs together from the first day.",
  },
];

const appScreen = (name: string, alt: string, phone: { width: number; height: number }) => ({
  name: `step-${name}`,
  alt,
  width: 1500,
  height: 1103,
  phone: { name: `step-${name}-phone`, ...phone },
});

const STEPS = [
  {
    name: "Strategy",
    words: "Who else is out there, who you’re for, and the one reason they should pick you.",
    picture: appScreen(
      "strategy",
      "Embel asks what the main reason should be for home cooks to choose the hot sauce, with written answers to choose from.",
      { width: 928, height: 700 },
    ),
  },
  {
    name: "Voice",
    words:
      "How you sound, what you’re called and, if you want one, a slogan. Every name comes in its own lettering, so you can picture it.",
    picture: appScreen(
      "voice",
      "Names to choose from, each in its own lettering and color. Tidewild Hot Sauce is chosen.",
      {
        width: 1000,
        height: 749,
      },
    ),
  },
  {
    name: "Identity",
    words:
      "Show us what you like, then choose from six logos. The one you pick is shown at work in three complete looks.",
    picture: appScreen("identity", "Six logos for Tidewild Hot Sauce. The first is chosen: a wave above the name.", {
      width: 1000,
      height: 1000,
    }),
  },
  {
    name: "Assets",
    words:
      "The whole brand in one place: pictures, guidelines and a design system, with one button to download it all.",
    picture: appScreen(
      "assets",
      "Tidewild’s brand board with its logo, colors and type, and a button to download the brand kit.",
      {
        width: 1000,
        height: 1000,
      },
    ),
  },
];

const BRANDS = [
  {
    name: "Orchard Lane Cider",
    typed:
      "A family cidery in the Eastern Townships of Quebec making dry, small-batch craft ciders from heritage apple varieties grown on our own orchard, with a tasting room open on weekends and sales to restaurants and wine shops.",
    picture: {
      name: "orchard-lane",
      alt: "Orchard Lane Cider’s look: its logo, colors and type, and the brand on bottles and signs.",
    },
  },
  {
    name: "Kestrel Analytics",
    typed:
      "A B2B analytics platform for mid-size logistics companies that turns fleet telematics, warehouse scans and delivery data into one live dashboard with delay predictions, so operations managers can fix late shipments before customers notice.",
    picture: {
      name: "kestrel",
      alt: "Kestrel Analytics’ look: its logo, colors and type, and the brand on screens.",
    },
  },
];

const ANSWERS = [
  {
    question: "Do I need to know anything about design?",
    answer:
      "No. We ask in plain words and show you things to react to. You never have to name a typeface or draw a line.",
  },
  {
    question: "Is the brand really mine?",
    answer:
      "Yes. What you make is yours to use, also commercially, on every plan. AI can give two people similar results, so have your name and logo checked before you spend real money on them.",
  },
  {
    question: "Who can see my idea?",
    answer:
      "Only you and the people you invite to your workspace. Nothing you write or make here is used to train AI. You can download or delete everything in Settings.",
  },
  {
    question: "Is the name I pick free to use?",
    answer:
      "We look up web domains, social handles and some trademark registers for you. It’s a quick check that can miss things, not legal advice, so talk to a trademark lawyer before you launch.",
  },
  {
    question: "What if I already have a name?",
    answer: "Tell us, and we build the rest around it.",
  },
  {
    question: "What if something goes wrong halfway?",
    answer: "Your work is saved as you go, so you can leave and come back. If a step fails, its credits come back too.",
  },
];
