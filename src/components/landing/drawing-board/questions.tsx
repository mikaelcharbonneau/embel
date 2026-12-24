import Link from "next/link";
import type { ReactNode } from "react";
import page from "./page.module.css";
import styles from "./questions.module.css";

const questions: [question: string, answer: ReactNode][] = [
  [
    "What do I get at the end?",
    "A brand board, your logo for light and dark backgrounds, a profile picture, two posts, two banners, your color codes, links to the fonts, brand guidelines and design tokens for a website. The logos are PNG images, not vector files.",
  ],
  [
    "Can I use the results for my business?",
    "Yes, they are yours to use, also commercially. AI can give two people similar results, so check a name or logo before you register it.",
  ],
  [
    "Does Embel check that a name is free?",
    "It runs quick checks on domains, social handles and some trademark registers. They can miss conflicts and they don’t reserve anything. Search the official registers yourself before you launch.",
  ],
  ["Can I change my mind?", "Yes. You can go back to an earlier step at any time and choose again."],
  ["What if a step fails or I stop it?", "The credits for anything that wasn’t delivered come back on their own."],
  [
    "What happens to what I write and upload?",
    <>
      Your files are private to your account. Embel doesn’t sell your data or train AI models on it. You can download
      everything, or delete your account, in Settings. The <Link href="/privacy">Privacy Policy</Link> has the details.
    </>,
  ],
];

export function Questions() {
  return (
    <section id="questions" className={`${page.section} ${styles.section}`}>
      <div className={styles.ask}>
        <h2 className={page.heading}>Before you start</h2>
        <p>
          Something else? The <Link href="/help">help page</Link> has more answers.
        </p>
        <Link className={page.button} href="/sign-up">
          Start free
        </Link>
      </div>
      <div className={styles.list}>
        {questions.map(([question, answer], index) => (
          <details key={question} open={index === 0}>
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
