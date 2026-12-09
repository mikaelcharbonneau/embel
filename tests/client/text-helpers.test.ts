import { expect, it } from "vitest";
import { counted, initials, shortened } from "@/components/ui/text";

it("words a count with its noun in the right number and groups the digits", () => {
  expect(counted(1, "credit", "credits")).toBe("1 credit");
  expect(counted(0, "credit", "credits")).toBe("0 credits");
  expect(counted(2, "match", "matches")).toBe("2 matches");
  expect(counted(1284, "credit", "credits")).toBe("1,284 credits");
});

it("shortens a long name quoted in a sentence and leaves an ordinary one alone", () => {
  expect(shortened("Launchpad")).toBe("Launchpad");
  expect(shortened("  Launchpad  ")).toBe("Launchpad");
  const long = "Aleksandra Wiśniewska-Kowalczyk & Söhne Handwerksbäckerei für glutenfreie Sauerteigbrote";
  const short = shortened(long);
  expect(short.endsWith("…")).toBe(true);
  expect([...short].length).toBeLessThanOrEqual(60);
  expect(long.startsWith(short.slice(0, -1))).toBe(true);
  // An emoji made of several code points is one character and is never cut in half.
  expect(shortened("👩‍👩‍👧‍👦".repeat(5), 3)).toBe("👩‍👩‍👧‍👦👩‍👩‍👧‍👦…");
  // A cut that would end on a space ends on the word before it.
  expect(shortened("Fox and Hound Bakery", 5)).toBe("Fox…");
});

it("takes initials from the first and last name, skipping suffixes and words with no letter", () => {
  expect(initials("Ana Diaz")).toBe("AD");
  expect(initials("Jo")).toBe("J");
  expect(initials("Christopher Alexander Montgomery-Oberhauser-Wettstein III")).toBe("CM");
  expect(initials("Martin Luther King Jr.")).toBe("MK");
  expect(initials("🦊 Fox Đặng")).toBe("FĐ");
  expect(initials("  émile   zola ")).toBe("ÉZ");
  expect(initials("王秀英")).toBe("王");
  expect(initials("🦊")).toBeNull();
  expect(initials("")).toBeNull();
});
