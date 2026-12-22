/**
 * Lorem ipsum placeholder text (unit-tested). The word list is the classic
 * scrambled Latin from Cicero's De finibus (45 BC, public domain), as used by
 * typesetters since the 1500s. Randomness is injected so tests are exact; the
 * page uses crypto.getRandomValues.
 */

export const LOREM_START = "Lorem ipsum dolor sit amet, consectetur adipiscing elit.";

export const WORDS = (
  "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud " +
  "exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse cillum fugiat nulla pariatur excepteur " +
  "sint occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum perspiciatis unde omnis iste natus error voluptatem accusantium " +
  "doloremque laudantium totam rem aperiam eaque ipsa quae ab illo inventore veritatis quasi architecto beatae vitae dicta explicabo nemo ipsam quia voluptas " +
  "aspernatur aut odit fugit consequuntur magni dolores eos ratione sequi nesciunt neque porro quisquam dolorem adipisci numquam eius modi tempora incidunt " +
  "magnam quaerat minima nostrum exercitationem ullam corporis suscipit laboriosam aliquid commodi consequatur autem vel eum iure quam nihil molestiae illum"
).split(" ");

export type LoremUnit = "paragraphs" | "sentences" | "words";
/** One limit for every unit, so the page can state it plainly. */
export const LOREM_MAX: Record<LoremUnit, number> = { paragraphs: 1000, sentences: 1000, words: 1000 };

export interface LoremOptions {
  unit: LoremUnit;
  count: number;
  startWithLorem: boolean;
  html: boolean;
}

type Rand = (n: number) => number;

const between = (rand: Rand, a: number, b: number) => a + rand(b - a + 1);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function words(rand: Rand, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    let w = WORDS[rand(WORDS.length)];
    // Avoid the same word twice in a row, which reads oddly.
    if (w === out[out.length - 1]) w = WORDS[(WORDS.indexOf(w) + 1) % WORDS.length];
    out.push(w);
  }
  return out;
}

function sentence(rand: Rand): string {
  const w = words(rand, between(rand, 6, 14));
  // One comma in about half of the longer sentences.
  if (w.length > 8 && rand(2) === 0) w[between(rand, 2, w.length - 4)] += ",";
  return cap(w.join(" ")) + ".";
}

function paragraph(rand: Rand, first: boolean, start: boolean): string {
  const n = between(rand, 3, 7);
  const s: string[] = [];
  for (let i = 0; i < n; i++) s.push(i === 0 && first && start ? LOREM_START : sentence(rand));
  return s.join(" ");
}

export function lorem(o: LoremOptions, rand: Rand): string {
  const count = Math.max(1, Math.min(LOREM_MAX[o.unit], Math.floor(o.count) || 1));
  if (o.unit === "words") {
    const startWords = LOREM_START.replace(/[.,]/g, "").toLowerCase().split(" ");
    const list = o.startWithLorem ? [...startWords.slice(0, count), ...words(rand, Math.max(0, count - startWords.length))] : words(rand, count);
    const text = cap(list.join(" "));
    return o.html ? `<p>${text}</p>` : text;
  }
  if (o.unit === "sentences") {
    const s: string[] = [];
    for (let i = 0; i < count; i++) s.push(i === 0 && o.startWithLorem ? LOREM_START : sentence(rand));
    const text = s.join(" ");
    return o.html ? `<p>${text}</p>` : text;
  }
  const p: string[] = [];
  for (let i = 0; i < count; i++) p.push(paragraph(rand, i === 0, o.startWithLorem));
  return o.html ? p.map((x) => `<p>${x}</p>`).join("\n") : p.join("\n\n");
}
