import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { parseAiken, parseDeck, parseQuizJson } from "../../tools/student/cards";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

test.describe("Flashcards and quizzes", () => {
  test("edits a deck, imports Quizlet text and exports for Anki, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/flashcard-editor/");
    await page.getByTestId("fc-title").fill("Spanish");
    await page.getByTestId("fc-front-0").fill("perro");
    await page.getByTestId("fc-back-0").fill("dog");
    await expect(page.getByTestId("fc-count")).toHaveText("Cards: 1");
    await page.getByTestId("fc-import-box").locator("summary").click();
    await page.getByTestId("fc-import-text").fill("gato\tcat\ncasa\thouse\nlonely\n");
    await page.getByTestId("fc-import-add").click();
    await expect(page.getByTestId("fc-note")).toHaveText("Imported 2 cards. Skipped: 1.");
    await expect(page.getByTestId("fc-count")).toHaveText("Cards: 3");
    const out = await downloadResult(page, "Spanish.txt");
    expect(out.name).toBe("Spanish.txt");
    expect(readFileSync(out.path, "utf8")).toBe("perro\tdog\r\ngato\tcat\r\ncasa\thouse\r\n");
    await page.getByTestId("fc-format").selectOption("json");
    const json = await downloadResult(page, "Spanish.json");
    expect(parseDeck(readFileSync(json.path, "utf8")).cards).toHaveLength(3);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("hands the deck to the quiz and studies it with flipping and retries", async ({ page }) => {
    await page.goto("/en/tools/flashcard-editor/");
    await page.getByTestId("fc-import-box").locator("summary").click();
    await page.getByTestId("fc-import-text").fill("one\t1\ntwo\t2");
    await page.getByTestId("fc-import-replace").click();
    await page.getByTestId("fc-study").click();
    await expect(page).toHaveURL(/\/en\/tools\/flashcard-quiz\/$/);
    await expect(page.getByTestId("fq-deck")).toHaveText(/: 2 cards$/);
    await page.getByTestId("fq-shuffle").uncheck();
    await page.getByTestId("fq-start").click();
    await expect(page.getByTestId("fq-prompt")).toHaveText("one");
    await page.getByTestId("fq-reveal").click();
    await expect(page.getByTestId("fq-answer")).toHaveText("1");
    await page.getByTestId("fq-again").click();
    // The missed card comes back after the remaining one.
    await expect(page.getByTestId("fq-prompt")).toHaveText("two");
    await page.getByTestId("fq-reveal").click();
    await page.getByTestId("fq-known").click();
    await expect(page.getByTestId("fq-prompt")).toHaveText("one");
    await page.getByTestId("fq-reveal").click();
    await page.getByTestId("fq-known").click();
    await expect(page.getByTestId("fq-result")).toHaveText("Done! Known the first time: 1 of 2.");
    await expect(page.getByTestId("fq-missed")).toHaveText("one — 1");
    const out = await downloadResult(page, "missed.txt");
    expect(readFileSync(out.path, "utf8")).toBe("one\t1\r\n");
    await page.getByTestId("fq-retry").click();
    await expect(page.getByTestId("fq-prompt")).toHaveText("one");
  });

  test("checks typed answers leniently, back side first", async ({ page }) => {
    await page.goto("/tr/tools/flashcard-quiz/");
    await page.getByTestId("fq-text").fill("Fransa\tParis\nMısır\tKahire");
    await page.getByTestId("fq-load").click();
    await page.getByTestId("fq-dir-back").check();
    await page.getByTestId("fq-mode-type").check();
    await page.getByTestId("fq-shuffle").uncheck();
    await page.getByTestId("fq-start").click();
    await expect(page.getByTestId("fq-prompt")).toHaveText("Paris");
    await page.getByTestId("fq-typed").fill("fransa");
    await page.getByTestId("fq-typed").press("Enter");
    await expect(page.getByTestId("fq-verdict")).toContainText("Doğru!");
    await page.getByTestId("fq-check").click();
    await expect(page.getByTestId("fq-prompt")).toHaveText("Kahire");
    await page.getByTestId("fq-typed").fill("Mersin");
    await page.getByTestId("fq-check").click();
    await expect(page.getByTestId("fq-verdict")).toContainText("Tam değil.");
    await expect(page.getByTestId("fq-verdict")).toContainText("Yanıt: Mısır");
    await page.getByTestId("fq-override").click();
    await expect(page.getByTestId("fq-result")).toHaveText("Bitti! İlk seferde bilinen: 2 / 2.");
  });

  test("builds a quiz, takes it and exports JSON, Aiken and Markdown", async ({ page }) => {
    await page.goto("/en/tools/multiple-choice-quiz-builder/");
    await page.getByTestId("qb-import-box").locator("summary").click();
    await page.getByTestId("qb-import-text").fill("Capital of Türkiye?\nA. İstanbul\nB. Ankara\nANSWER: B\n\nBroken\nA. x\nANSWER: Q\n");
    await page.getByTestId("qb-import-replace").click();
    await expect(page.getByTestId("qb-note")).toHaveText("Imported 1 questions. Skipped: 1.");
    await page.getByTestId("qb-add").click();
    await page.getByTestId("qb-text-1").fill("Even numbers?");
    for (const [j, v] of ["2", "3", "4", "4"].entries()) await page.getByTestId(`qb-opt-1-${j}`).fill(v);
    await expect(page.getByTestId("qb-issues-1")).toContainText("Two options are the same.");
    await page.getByTestId("qb-opt-1-3").fill("5");
    await page.getByTestId("qb-correct-1-2").check();
    await expect(page.getByTestId("qb-ready")).toHaveText("Ready: 2 of 2 questions.");
    const json = await downloadResult(page, "quiz.json");
    expect(parseQuizJson(readFileSync(json.path, "utf8"))).toEqual([
      { text: "Capital of Türkiye?", options: ["İstanbul", "Ankara"], correct: [1] },
      { text: "Even numbers?", options: ["2", "3", "4", "5"], correct: [0, 2] },
    ]);
    const dl = page.waitForEvent("download");
    await page.getByTestId("qb-aiken").click();
    const aiken = await (await dl).path();
    expect(parseAiken(readFileSync(aiken, "utf8")).questions).toHaveLength(1);
    const mdl = page.waitForEvent("download");
    await page.getByTestId("qb-md").click();
    expect(readFileSync(await (await mdl).path(), "utf8")).toContain("## Answer key\n\n1. B\n2. A, C\n");
    await page.getByTestId("qb-take").click();
    await page.getByTestId("qb-pick-0-1").check();
    await page.getByTestId("qb-pick-1-0").check();
    await page.getByTestId("qb-check").click();
    await expect(page.getByTestId("qb-score")).toHaveText("Score: 1 of 2 (50%)");
    await expect(page.getByTestId("qb-mark-1")).toHaveText("Not quite: the correct options are marked.");
    await page.getByTestId("qb-retry").click();
    await expect(page.getByTestId("qb-check")).toHaveText("Check answers (0 of 2 answered)");
  });
});
