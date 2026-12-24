import page from "./page.module.css";
import styles from "./jobs.module.css";

const jobs: { step: string; items: [job: string, does: string][] }[] = [
  {
    step: "Strategy",
    items: [
      ["Competitors", "Finds who already sells to your customers and what sets each one apart."],
      ["Audience", "Suggests the people to speak to first."],
      ["Positioning", "Suggests what you can stand for that others can’t."],
    ],
  },
  {
    step: "Voice",
    items: [
      ["Personality", "Suggests how the brand should sound."],
      ["Name", "Writes up to 100 names in one go and runs quick checks on the ones you like."],
      ["Slogan", "Writes a few lines to choose from. You can skip it."],
    ],
  },
  {
    step: "Identity",
    items: [
      ["Logo", "Draws six logos and changes the one you like when you ask."],
      ["Creative direction", "Shows that logo in three directions, each with colors, type and examples."],
    ],
  },
  {
    step: "Assets",
    items: [
      ["Brand images", "Makes the profile picture, posts and banners."],
      ["Brand guidelines", "Writes down how to use the logo, colors and type."],
      ["Design system", "Turns colors and type into code for your website."],
    ],
  },
];

// Numbered from one step to the next, as in the parts list of a drawing.
const numbersBefore = (index: number) => jobs.slice(0, index).reduce((total, { items }) => total + items.length, 0);
const count = numbersBefore(jobs.length);

/** The work the app takes over. The last line is the person's own. */
export function Jobs() {
  return (
    <section id="jobs" className={page.section}>
      <div className={page.head}>
        <h2 className={page.heading}>
          <span>Eleven jobs for Embel.</span> <span>One for you.</span>
        </h2>
        <p className={page.lead}>
          A new brand needs a researcher, a writer and a designer. Embel does their work and brings you options.
        </p>
      </div>
      <div className={styles.list}>
        {jobs.map(({ step, items }, index) => (
          <div key={step} className={styles.group}>
            <h3>{step}</h3>
            <ol start={numbersBefore(index) + 1}>
              {items.map(([job, does], position) => (
                <li key={job}>
                  <span className={styles.number} aria-hidden="true">
                    {numbersBefore(index) + position + 1}
                  </span>
                  <strong>{job}</strong>
                  <span>{does}</span>
                </li>
              ))}
            </ol>
          </div>
        ))}
        <div className={`${styles.group} ${styles.you}`}>
          <h3>You</h3>
          <ol start={count + 1}>
            <li>
              <span className={styles.number} aria-hidden="true">
                {count + 1}
              </span>
              <strong>Decide</strong>
              <span>Pick one option at each step, or say what should be different.</span>
            </li>
          </ol>
        </div>
      </div>
    </section>
  );
}
