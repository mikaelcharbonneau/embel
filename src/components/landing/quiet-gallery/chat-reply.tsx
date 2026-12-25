import type { ReactNode } from "react";
import { chatReply } from "./chat-reply-text";
import styles from "./quiet-gallery.module.css";

const inline = (text: string): ReactNode =>
  text
    .replaceAll("`", "")
    .split(/\*\*(.+?)\*\*/u)
    .map((part, index) => (index % 2 ? <strong key={index}>{part}</strong> : part));

const cells = (row: string) => row.split("|").slice(1, -1);

function block(source: string, key: number) {
  const lines = source.split("\n");
  if (source.startsWith("#"))
    return (
      <p key={key} className={styles.replyTitle}>
        {inline(source.replace(/^#+ /u, ""))}
      </p>
    );
  if (source.startsWith("|")) {
    const [head = "", , ...rows] = lines;
    return (
      <table key={key}>
        <thead>
          <tr>
            {cells(head).map((cell, index) => (
              <th key={index} scope="col">
                {inline(cell.trim())}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {cells(row).map((cell, place) => (
                <td key={place}>{inline(cell.trim())}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (source.startsWith("- "))
    return (
      <ul key={key}>
        {lines.map((line, index) => (
          <li key={index}>{inline(line.slice(2))}</li>
        ))}
      </ul>
    );
  if (source.startsWith(">"))
    return (
      <blockquote key={key}>
        {lines
          .map((line) => line.replace(/^> ?/u, ""))
          .filter(Boolean)
          .map((line, index) => (
            <p key={index}>{inline(line)}</p>
          ))}
      </blockquote>
    );
  return <p key={key}>{inline(source)}</p>;
}

/** The AI chat's reply as its own screen shows it: headings, tables, lists and quotes, every word of it. */
export function ChatReply() {
  return chatReply.split("\n\n").map(block);
}
