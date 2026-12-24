import page from "./page.module.css";
import styles from "./examples.module.css";

type Picture = { file: string; width: number; height: number; shows: string; on?: string };

type Example = {
  name: string;
  request: string;
  decisions: [what: string, picked: string][];
  pictures: Picture[];
};

const examples: Example[] = [
  {
    name: "Tidewild Hot Sauce",
    request:
      "A small-batch hot sauce maker on the Nova Scotia coast. We ferment local peppers with sea salt and wild ingredients like haskap berries and sea buckthorn, and sell bold, bright sauces at farmers markets, in local grocers and online across Canada.",
    decisions: [
      ["Audience", "Adventurous home cooks"],
      ["Positioning", "Heat with a sense of place"],
      ["Personality", "Bold and playful"],
      ["Slogan", "Wild heat from the coast"],
    ],
    pictures: [
      {
        file: "tidewild-direction",
        width: 1024,
        height: 1024,
        shows: "The chosen direction: a wave logo, red and sea green, pepper patterns, a bottle and a market stall",
      },
      { file: "tidewild-post-square", width: 760, height: 760, shows: "A square post with the slogan" },
      { file: "tidewild-logo-reversed", width: 640, height: 640, shows: "The logo in white on red", on: "#d7263d" },
    ],
  },
  {
    name: "Kestrel Analytics",
    request:
      "A B2B analytics platform for mid-size logistics companies that turns fleet telematics, warehouse scans and delivery data into one live dashboard with delay predictions, so operations managers can fix late shipments before customers notice.",
    decisions: [
      ["Audience", "Operations managers"],
      ["Positioning", "See the delay before it happens"],
      ["Personality", "Sharp and dependable"],
      ["Slogan", "See every mile"],
    ],
    pictures: [
      {
        file: "kestrel-post-square",
        width: 900,
        height: 900,
        shows: "A square post in navy with a rising line and the slogan",
      },
      { file: "kestrel-profile", width: 720, height: 720, shows: "The profile picture on a fine grid" },
      { file: "kestrel-banner-cover", width: 1400, height: 350, shows: "A wide banner with the slogan" },
    ],
  },
];

/** Two more brands, each next to the sentence it started from and the decisions that shaped it. Embel made the
 * pictures; the companies, names, strategies and slogans were written for the examples. */
export function Examples() {
  return (
    <section id="examples" className={page.section}>
      <div className={page.head}>
        <h2 className={page.heading}>
          <span>Two more sentences,</span> <span>two more brands</span>
        </h2>
        <p className={page.lead}>Both companies are invented. The pictures are what Embel made for them.</p>
      </div>
      {examples.map(({ name, request, decisions, pictures }, index) => (
        <article key={name} className={styles.example} data-layout={index}>
          <div className={styles.story}>
            <h3>{name}</h3>
            <p className={styles.request}>
              <span>You wrote</span>
              {request}
            </p>
            <dl className={styles.decisions}>
              {decisions.map(([what, picked]) => (
                <div key={what}>
                  <dt>{what}</dt>
                  <dd>{picked}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className={styles.pictures}>
            {pictures.map(({ file, width, height, shows, on }) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={file}
                src={`/landing/drawing-board/${file}.webp`}
                width={width}
                height={height}
                alt={shows}
                loading="lazy"
                style={{ background: on }}
              />
            ))}
          </div>
        </article>
      ))}
    </section>
  );
}
