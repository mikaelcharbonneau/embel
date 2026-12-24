import { Archivo } from "next/font/google";
import Image, { type StaticImageData } from "next/image";
import { formatMonthlyPrice, PLAN_CATALOG, PLAN_MONTHLY_CREDITS, type PlanId } from "@/domain/billing";
import { COMPLETE_BRAND_CREDITS } from "@/domain/step-credits";
import bag from "./_art/bag.webp";
import binoculars from "./_art/binoculars.webp";
import boardCushion from "./_art/board-cushion.webp";
import boardRoom from "./_art/board-room.webp";
import boardSpare from "./_art/board-spare.webp";
import brandKestrel from "./_art/brand-kestrel.webp";
import brandOrchard from "./_art/brand-orchard.webp";
import brandTidewild from "./_art/brand-tidewild.webp";
import markFinal from "./_art/mark-final.webp";
import markLetters from "./_art/mark-letters.webp";
import markOrbit from "./_art/mark-orbit.webp";
import markOval from "./_art/mark-oval.webp";
import markPick from "./_art/mark-pick.webp";
import markTrio from "./_art/mark-trio.webp";
import markWink from "./_art/mark-wink.webp";
import paperBall from "./_art/paper-ball.webp";
import pencil from "./_art/pencil.webp";
import phone from "./_art/phone.webp";
import questionNarrow from "./_art/question-narrow.webp";
import question from "./_art/question.webp";
import sockBlue from "./_art/sock-blue.webp";
import sockGreen from "./_art/sock-green.webp";
import sockPlum from "./_art/sock-plum.webp";
import stamp from "./_art/stamp.webp";
import tiptoe from "./_art/tiptoe.webp";
import { AppLink } from "./app-link";
import { homework, kit, lines, names, questions } from "./content";
import { IdeaPoster } from "./idea-poster";
import { IdeaProvider, StartLink } from "./idea";
import { NameCutsNarrow, NameCutsWide } from "./name-cuts";
import { PosterBar } from "./poster-bar";
import { Headline, PosterLine } from "./poster-line";
import styles from "./posters.module.css";

// One typeface for the whole page. The width axis is what lets every line fill its poster. The page waits a moment
// for the font (display: block), because another typeface would not fit the measured lines.
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], display: "block", variable: "--font-poster" });

/** A black-and-white object printed in one ink, in dots, on the colour of its poster. The dots must not be
 * recompressed, so the file is served as it is. */
function Print({ src, className }: { src: StaticImageData; className?: string }) {
  return <Image src={src} alt="" unoptimized className={className} />;
}

export function PostersPage() {
  return (
    <div className={`${archivo.variable} ${styles.page}`}>
      <IdeaProvider>
        <main>
          <IdeaPoster />
          <Homework />
          <div className={styles.pair}>
            <First />
            <Stand />
          </div>
          <Name />
          <Mark />
          <TryItOn />
          <Home />
          <More />
          <div className={styles.pair}>
            <Price />
            <Ask />
          </div>
          <Turn />
        </main>
        <Footer />
        <PosterBar />
      </IdeaProvider>
    </div>
  );
}

function Homework() {
  const homeworkLine = (
    <PosterLine line={lines.homework} className={styles.homeworkLine}>
      H<span className={styles.hole}>O</span>MEWORK.
      <Print src={paperBall} className={styles.ball} />
    </PosterLine>
  );
  return (
    <section id="homework" className={`${styles.poster} ${styles.red} ${styles.homework}`}>
      <div className={styles.in}>
        <Headline
          say="Skip the homework."
          wide={
            <>
              <PosterLine line={lines.skip} />
              {homeworkLine}
            </>
          }
          narrow={
            <>
              <PosterLine line={lines.skipNarrow} />
              {homeworkLine}
            </>
          }
        />
        <div className={styles.homeworkText}>
          <ul className={styles.struck}>
            {homework.map((task) => (
              <li key={task}>
                <s>{task}</s>
              </li>
            ))}
          </ul>
          <p className={styles.copy}>
            You had an idea, not a design degree. Embel asks you short questions, shows you options and says which one
            it would pick. All you do is decide.
          </p>
        </div>
      </div>
    </section>
  );
}

// Embel's own question, photographed in the app. Only the names, sites and icons of real companies are blacked out.
const questionAlt =
  "Embel asks which competitors to keep as reference points. The first sells three matching socks as a solution to missing socks. The second sells a pair plus a spare. Their names are covered with black bars.";

function First() {
  return (
    <section id="first" className={`${styles.poster} ${styles.blue} ${styles.first}`}>
      <div className={styles.in}>
        <Headline
          say="Look who got there first."
          wide={
            <>
              <PosterLine line={lines.look} className={styles.lookLine}>
                L<span className={styles.hole}>OO</span>K WHO
                <Print src={binoculars} className={styles.binoculars} />
              </PosterLine>
              <PosterLine line={lines.got} />
              <PosterLine line={lines.first} />
            </>
          }
        />
        <p className={styles.copy}>
          Embel starts by finding out who you’re up against. Our example is socks that come in threes, and it turned out
          two companies already sell them. Better to hear that before you print the boxes.
        </p>
        <figure className={styles.piece}>
          <Image src={question} sizes="50vw" alt={questionAlt} />
          <Image src={questionNarrow} sizes="(max-width: 699px) 100vw, 50vw" alt={questionAlt} />
        </figure>
      </div>
    </section>
  );
}

function Stand() {
  return (
    <section id="stand" className={`${styles.poster} ${styles.green} ${styles.stand}`}>
      <div className={styles.in}>
        <Headline
          say="Take a stand."
          className={styles.standHeadline}
          wide={
            <>
              <span className={styles.standTop}>
                <PosterLine line={lines.take} />
                <Print src={tiptoe} className={styles.tiptoe} />
              </span>
              <PosterLine line={lines.stand} />
            </>
          }
        />
        <p className={`${styles.copy} ${styles.standCopy}`}>
          Next: who it’s for, and why they’d pick you. Embel gave us three answers and recommended the first. We took
          the second.
        </p>
        <ul className={styles.positions}>
          <li>Everyday basics, less boring</li>
          <li data-picked>For life’s little mishaps</li>
          <li>Color with a backup</li>
        </ul>
      </div>
    </section>
  );
}

function Name() {
  return (
    <section id="name" className={`${styles.poster} ${styles.white} ${styles.name}`}>
      <div className={styles.in}>
        <Headline
          say="Call it The Third Wheel."
          wide={
            <>
              <PosterLine line={lines.call} />
              <NameCutsWide />
            </>
          }
          narrow={
            <>
              <PosterLine line={lines.call} />
              <NameCutsNarrow />
            </>
          }
        />
        <div className={styles.nameText}>
          <div>
            <p className={styles.copy}>
              Embel wrote a hundred names for our socks, from sensible to silly. The Third Wheel was number 21. Then it
              wrote the slogan:
            </p>
            <p className={styles.slogan}>One sock down. Still a pair.</p>
          </div>
          <ol className={styles.names} aria-label="All 100 names">
            {names.map((name) => (
              <li key={name}>{name === "The Third Wheel" ? <mark>{name}</mark> : name}</li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

const marks: { src: StaticImageData; color: string; alt: string }[] = [
  {
    src: markPick,
    color: "white",
    alt: "The logo we picked: three socks and the name inside an oval frame, with swirls and stars.",
  },
  { src: markOval, color: "yellow", alt: "The name on three lines in an oval." },
  { src: markLetters, color: "blue", alt: "The letters T, T and W stacked with the name." },
  { src: markWink, color: "green", alt: "A winking sock character with the name." },
  { src: markTrio, color: "white", alt: "Three socks side by side in an oval." },
  { src: markOrbit, color: "yellow", alt: "Three socks with a ring around them like a planet." },
];

function Mark() {
  return (
    <section id="mark" className={`${styles.poster} ${styles.red} ${styles.mark}`}>
      <div className={styles.in}>
        <Headline
          say="Make your mark."
          wide={<PosterLine line={lines.make} />}
          narrow={
            <>
              <PosterLine line={lines.makeNarrow} />
              <PosterLine line={lines.markNarrow} />
            </>
          }
        />
        <ul className={styles.marks}>
          {marks.map((mark) => (
            <li key={mark.alt} data-color={mark.color}>
              <Image src={mark.src} alt={mark.alt} sizes="(max-width: 699px) 33vw, 17vw" />
            </li>
          ))}
        </ul>
        <div className={styles.change}>
          <div className={styles.changeText}>
            <p className={styles.copy}>
              Six logos to start with. We took the first one and told Embel what to change, the way you’d tell a person:
            </p>
            <blockquote>
              Drop the oval frame, the swirls and the stars. Keep the three socks and the name, much bigger and
              chunkier.
            </blockquote>
          </div>
          <Image
            src={markFinal}
            className={styles.finalMark}
            sizes="(max-width: 699px) 90vw, 36vw"
            alt="The new logo: three outlined socks above the words The Third Wheel in heavy rounded letters, without the oval, swirls or stars."
          />
          <Print src={stamp} className={styles.stamp} />
        </div>
      </div>
    </section>
  );
}

const directions = [
  {
    word: lines.try,
    color: "cobalt",
    name: "Room for One More",
    text: "Laundry blue, a yellow spare. We kept this one.",
    board: boardRoom,
    sock: sockBlue,
    alt: "Brand board Room for One More: the logo, a blue, yellow, cream and black palette, typefaces, socks, packaging, a website and a post.",
  },
  {
    word: lines.it,
    color: "plum",
    name: "Cushion Club",
    text: "Plum and guava, soft and a little grown up.",
    board: boardCushion,
    sock: sockPlum,
    alt: "Brand board Cushion Club: the logo, a plum, orange and pink palette, typefaces, socks, packaging and a post.",
  },
  {
    word: lines.on,
    color: "bottle",
    name: "The Spare List",
    text: "Bottle green, tidy as a packing list.",
    board: boardSpare,
    sock: sockGreen,
    alt: "Brand board The Spare List: the logo, a dark green, tangerine and paper palette, typefaces, socks, packaging and a website.",
  },
];

/** Three posters, one word each, each in the colours of its own direction. */
function TryItOn() {
  return (
    <section id="try" className={styles.tryOn}>
      <h2 className="sr-only">Try it on.</h2>
      <p className="sr-only">Embel puts the logo you chose in three directions, each with its own colors and type.</p>
      {directions.map((direction) => (
        <article key={direction.name} className={styles.poster} data-color={direction.color}>
          <div className={styles.in}>
            <span aria-hidden="true" className={styles.tryWord}>
              <PosterLine line={direction.word} />
            </span>
            <Image
              src={direction.board}
              alt={direction.alt}
              className={styles.board}
              sizes="(max-width: 899px) 100vw, 33vw"
            />
            <div className={styles.direction}>
              <h3>{direction.name}</h3>
              <p>{direction.text}</p>
            </div>
            <Image src={direction.sock} alt="" className={styles.sock} sizes="(max-width: 899px) 50vw, 18vw" />
          </div>
        </article>
      ))}
    </section>
  );
}

function Home() {
  return (
    <section id="home" className={`${styles.poster} ${styles.yellow} ${styles.home}`}>
      <div className={styles.in}>
        <Headline
          say="Take it home."
          wide={
            <>
              <PosterLine line={lines.home1} />
              <PosterLine line={lines.home2} />
            </>
          }
          narrow={
            <>
              <PosterLine line={lines.home1Narrow} />
              <PosterLine line={lines.home2Narrow} />
            </>
          }
        />
        <div className={styles.homeText}>
          <p className={styles.copy}>
            Everything comes in one download, and it’s yours to use, for business too, on every plan. In the bag:
          </p>
          <ul className={styles.kit}>
            {kit.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <Image
          src={bag}
          className={styles.bag}
          sizes="(max-width: 699px) 80vw, 38vw"
          alt="A blue paper shopping bag with the three-sock logo in cream, and three striped socks sticking out of the top."
        />
      </div>
    </section>
  );
}

const others = [
  {
    src: brandTidewild,
    name: "Tidewild Hot Sauce",
    alt: "Brand board for Tidewild Hot Sauce: a black wave logo, a navy and orange palette, a bottle and a shipping box.",
  },
  {
    src: brandKestrel,
    name: "Kestrel Analytics",
    alt: "Brand board for Kestrel Analytics: a white bird logo on dark blue hills, a navy and amber palette and photographs.",
  },
  {
    src: brandOrchard,
    name: "Orchard Lane Cider",
    alt: "Brand board for Orchard Lane Cider: a black hill logo, a teal and yellow palette, a can and a market tent.",
  },
];

function More() {
  return (
    <section id="more" className={`${styles.poster} ${styles.black} ${styles.more}`}>
      <div className={styles.in}>
        <Headline
          say="Not just socks."
          wide={<PosterLine line={lines.not} />}
          narrow={
            <>
              <PosterLine line={lines.notNarrow} />
              <PosterLine line={lines.socksNarrow} />
            </>
          }
        />
        <p className={styles.copy}>
          A hot sauce, a data company and a cider. None of these companies exist. Their looks do, and Embel drew them.
        </p>
        <ul className={styles.others}>
          {others.map((brand) => (
            <li key={brand.name}>
              <Image src={brand.src} alt={brand.alt} sizes="(max-width: 899px) 84vw, 33vw" />
              <p>{brand.name}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const plans: PlanId[] = ["free", "pro", "studio"];

function Price() {
  return (
    <section id="price" className={`${styles.poster} ${styles.blue} ${styles.price}`}>
      <div className={styles.in}>
        <Headline
          say="Start at $0."
          wide={
            <>
              <PosterLine line={lines.start} />
              <PosterLine line={lines.zero} className={styles.zero} />
            </>
          }
        />
        <p className={styles.copy}>
          Free gives you {PLAN_MONTHLY_CREDITS.free} credits a month. A whole brand, with every step done once, uses{" "}
          {COMPLETE_BRAND_CREDITS}.
        </p>
        <dl className={styles.plans}>
          {plans.map((id) => {
            const { name, monthlyPriceCents } = PLAN_CATALOG[id];
            return (
              <div key={id}>
                <dt>{name}</dt>
                <dd>
                  {formatMonthlyPrice(monthlyPriceCents)}
                  {monthlyPriceCents > 0 && " a month"}
                </dd>
                <dd>{PLAN_MONTHLY_CREDITS[id]} credits a month</dd>
              </div>
            );
          })}
        </dl>
        <p className={styles.small}>
          Prices in US dollars. Cancel any time. <AppLink href="/plans">See what each step uses</AppLink>
        </p>
      </div>
    </section>
  );
}

function Ask() {
  return (
    <section id="ask" className={`${styles.poster} ${styles.white} ${styles.ask}`}>
      <div className={styles.in}>
        <Headline
          say="Go on, ask."
          wide={
            <>
              <PosterLine line={lines.goOn} />
              <PosterLine line={lines.ask} />
            </>
          }
        />
        <Print src={phone} className={styles.receiver} />
        <div className={styles.questions}>
          {questions.map((item, place) => (
            <details key={item.ask} name="landing-questions" open={place === 0}>
              <summary>{item.ask}</summary>
              <p>{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function Turn() {
  return (
    <section id="turn" className={`${styles.poster} ${styles.green} ${styles.turn}`}>
      <div className={styles.in}>
        <Headline
          say="Your turn."
          wide={<PosterLine line={lines.your} />}
          narrow={
            <>
              <PosterLine line={lines.yourNarrow} />
              <PosterLine line={lines.turnNarrow} />
            </>
          }
        />
        <p className={styles.copy}>One sentence is enough to begin. It’s free, and you can change your mind.</p>
        <StartLink className={styles.go}>
          <Print src={pencil} className={styles.pencil} />
          <span className="sr-only">Start</span>
          <span aria-hidden="true">
            <PosterLine line={lines.go} />
          </span>
        </StartLink>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className={`${styles.poster} ${styles.yellow} ${styles.footer}`}>
      <div className={styles.in}>
        <ul>
          <li>
            <AppLink href="/plans">Plans</AppLink>
          </li>
          <li>
            <AppLink href="/help">Help</AppLink>
          </li>
          <li>
            <AppLink href="/terms">Terms</AppLink>
          </li>
          <li>
            <AppLink href="/privacy">Privacy</AppLink>
          </li>
          <li>
            <a href="mailto:support@embel.xyz">support@embel.xyz</a>
          </li>
        </ul>
        <span aria-hidden="true">
          <PosterLine line={lines.embel} />
        </span>
      </div>
    </footer>
  );
}
