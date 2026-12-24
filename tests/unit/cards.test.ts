import { describe, expect, it } from "vitest";
import { answer, checkTyped, detectSeparator, normalizeAnswer, parseAiken, parseDeck, parseQuizJson, quizMarkdown, scoreQuiz, serializeDeck, shuffle, splitDelimited, startSession, toAiken, validateQuiz, type Question } from "@/tools/student/cards";

describe("flashcard decks", () => {
  it("splits quoted delimited text", () => {
    expect(splitDelimited('a,"b, c"\n"say ""hi""","line1\nline2"\r\nx,y', ",")).toEqual([
      ["a", "b, c"],
      ['say "hi"', "line1\nline2"],
      ["x", "y"],
    ]);
    expect(detectSeparator("a\tb\nc\td")).toBe("tab");
    expect(detectSeparator("a;b\nc;d,e")).toBe("semicolon");
    expect(detectSeparator("a,b")).toBe("comma");
  });

  it("parses Anki/Quizlet text and JSON, skipping incomplete rows", () => {
    const anki = "#separator:tab\n#html:false\nköpek\tdog\nkedi\tcat\textra\n\nonly-front\n";
    expect(parseDeck(anki)).toEqual({ cards: [{ front: "köpek", back: "dog" }, { front: "kedi", back: "cat · extra" }], skipped: 1, truncated: 0 });
    expect(parseDeck('{"title":"x","cards":[{"front":"1","back":"one"},{"front":"","back":"z"}]}')).toMatchObject({ cards: [{ front: "1", back: "one" }], skipped: 1 });
    expect(parseDeck('[["a","b"],[2,"two"]]').cards).toEqual([{ front: "a", back: "b" }, { front: "2", back: "two" }]);
    expect(parseDeck("[not json, really").cards).toEqual([{ front: "[not json", back: "really" }]);
    expect(parseDeck("a;b", "semicolon").cards).toEqual([{ front: "a", back: "b" }]);
    expect(parseDeck("  ").cards).toEqual([]);
    const big = Array.from({ length: 2005 }, (_, i) => `f${i}\tb${i}`).join("\n");
    expect(parseDeck(big)).toMatchObject({ truncated: 5 });
  });

  it("round-trips every format", () => {
    const cards = [{ front: "a\tb", back: 'say "x"' }, { front: "line1\nline2", back: "c, d" }, { front: "p|q", back: "r" }];
    expect(parseDeck(serializeDeck(cards, "tsv"), "tab").cards).toEqual(cards);
    expect(parseDeck(serializeDeck(cards, "csv"), "comma").cards).toEqual(cards);
    expect(parseDeck(serializeDeck(cards, "json", "Deck")).cards).toEqual(cards);
    expect(serializeDeck(cards, "md", "Deck")).toBe("# Deck\n\n| # | Front | Back |\n| --: | --- | --- |\n| 1 | a\tb | say \"x\" |\n| 2 | line1<br>line2 | c, d |\n| 3 | p\\|q | r |\n");
  });
});

describe("study session", () => {
  it("shuffles deterministically with a given source", () => {
    let n = 0;
    const r = () => [0.9, 0.1, 0.5, 0.3][n++ % 4]!;
    const out = shuffle([1, 2, 3, 4, 5], r);
    expect(out.sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("brings missed cards back until known", () => {
    let s = startSession(5);
    s = answer(s, false); // miss 0 → after 3 cards
    expect(s.queue).toEqual([1, 2, 3, 0, 4]);
    s = answer(s, true);
    s = answer(s, true);
    s = answer(s, true);
    s = answer(s, true); // 0 known on second try
    s = answer(s, false); // miss 4: queue becomes [4]
    expect(s.queue).toEqual([4]);
    s = answer(s, true);
    expect(s).toMatchObject({ queue: [], firstTry: [1, 2, 3], missed: [0, 4], answers: 7 });
    expect(answer(s, true)).toBe(s);
  });

  it("checks typed answers leniently", () => {
    expect(normalizeAnswer("  Çiçek, Işık! ", "tr")).toBe("cicek isik");
    expect(checkTyped("cicek", "Çiçek", "tr")).toBe("exact");
    expect(checkTyped("the dog", "dog; the dog")).toBe("exact");
    expect(checkTyped("elephnt", "elephant")).toBe("close");
    expect(checkTyped("cat", "car")).toBe("wrong");
    expect(checkTyped("", "x")).toBe("wrong");
  });
});

describe("multiple-choice quizzes", () => {
  const qs: Question[] = [
    { text: "2 + 2?", options: ["3", "4", "5"], correct: [1] },
    { text: "Primes?", options: ["2", "4", "5"], correct: [0, 2] },
  ];

  it("validates questions", () => {
    expect(validateQuiz(qs)).toEqual([]);
    expect(validateQuiz([{ text: " ", options: ["a", "A", ""], correct: [5] }]).map((i) => i.code)).toEqual(["no_text", "empty_option", "duplicate_option", "no_correct"]);
    expect(validateQuiz([{ text: "x", options: ["a"], correct: [0] }]).map((i) => i.code)).toEqual(["few_options"]);
  });

  it("reads and writes Aiken", () => {
    const aiken = "What is the capital\nof Türkiye?\nA. İstanbul\nB) Ankara\nC. İzmir\nANSWER: B\n\nBroken question\nA. x\nANSWER: Z\nNo answer line\nA. a\nB. b\n";
    const r = parseAiken(aiken);
    expect(r.questions).toEqual([{ text: "What is the capital of Türkiye?", options: ["İstanbul", "Ankara", "İzmir"], correct: [1] }]);
    expect(r.skipped).toBe(2);
    const out = toAiken(qs);
    expect(out).toEqual({ text: "2 + 2?\nA. 3\nB. 4\nC. 5\nANSWER: B\n", left: 1 });
    expect(parseAiken(out.text).questions).toEqual([qs[0]]);
  });

  it("reads JSON, prints Markdown and scores", () => {
    expect(parseQuizJson(JSON.stringify({ questions: qs }))).toEqual(qs);
    expect(parseQuizJson('[{"text":"t","options":["a","b"],"correct":1},{"text":"bad","options":["a"],"correct":0}]')).toEqual([{ text: "t", options: ["a", "b"], correct: [1] }]);
    expect(parseQuizJson("nope")).toBeNull();
    expect(quizMarkdown(qs, "Math", "Answer key")).toBe("# Math\n\n1. 2 + 2?\n   - A) 3\n   - B) 4\n   - C) 5\n\n2. Primes?\n   - A) 2\n   - B) 4\n   - C) 5\n\n---\n\n## Answer key\n\n1. B\n2. A, C\n");
    expect(scoreQuiz(qs, [[1], [2, 0]])).toEqual({ right: 2, wrong: [] });
    expect(scoreQuiz(qs, [[0], [0]])).toEqual({ right: 0, wrong: [0, 1] });
  });
});
