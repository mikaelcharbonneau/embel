// Small helpers for text that people write themselves (names) and for counts, so every screen words them one way.

/** A count with its noun in the right number and its digits grouped: "1 credit", "1,284 credits", "0 credits". */
export function counted(count: number, one: string, many: string) {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/** The characters of `text` as a reader counts them: an emoji or a letter with its accents is one. */
function characters(text: string) {
  return typeof Intl.Segmenter === "function"
    ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (part) => part.segment)
    : Array.from(text);
}

/**
 * `text` cut to `max` characters with an ellipsis, for a name quoted inside a sentence or a title ("Delete “…”?"),
 * where 160 characters would push the question itself out of sight. The whole name stays wherever it is shown alone.
 */
export function shortened(text: string, max = 60) {
  const all = characters(text.trim());
  return all.length <= max
    ? all.join("")
    : `${all
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`;
}

/** Words after a name that are not part of it: "Jr.", "III", "PhD". */
const NAME_SUFFIX = /^(?:jr|sr|ii|iii|iv|phd|md|esq)\.?$/iu;

/**
 * A person's initials for a small avatar: the first letter of the first and of the last name. Suffixes are skipped
 * ("Ana Diaz III" is AD, not AI), a word with no letter (an emoji) is skipped, and one name gives one letter.
 * Null when the name has no letter or digit at all.
 */
export function initials(name: string) {
  const named = name
    .trim()
    .split(/\s+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  const kept = named.filter((word, index) => index === 0 || !NAME_SUFFIX.test(word));
  if (!kept.length) return null;
  const letter = (word: string) => /[\p{L}\p{N}]/u.exec(word)![0];
  return (letter(kept[0]!) + (kept.length > 1 ? letter(kept.at(-1)!) : "")).toLocaleUpperCase();
}
