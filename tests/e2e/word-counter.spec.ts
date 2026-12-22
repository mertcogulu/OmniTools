import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, fixture, recordRequests } from "./helpers";

const TOOL = "/en/tools/word-counter/";

test.describe("Word counter", () => {
  test("counts as you type, without sending the text", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByLabel("Your text").fill("Hello world. How are you?\n\nSecond paragraph here.");
    await expect(page.getByTestId("stat-words")).toContainText("8");
    await expect(page.getByTestId("stat-sentences")).toContainText("3");
    await expect(page.getByTestId("stat-paragraphs")).toContainText("2");
    await expect(page.getByTestId("stat-characters")).toContainText("49");
    await expect(page.getByTestId("stat-reading")).toContainText("under 1 min");
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByTestId("stat-words")).toContainText("0");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("opens a text file and refuses binary files", async ({ page }) => {
    const path = test.info().outputPath("essay.txt");
    await writeFile(path, "﻿Bir iki üç dört beş.");
    await page.goto("/tr/tools/word-counter/");
    await page.getByTestId("text-file-input").setInputFiles(path);
    await expect(page.getByTestId("stat-words")).toContainText("5");
    await page.getByTestId("text-file-input").setInputFiles(fixture("graphic.png"));
    await expect(page.getByText("Bu dosya düz metin gibi görünmüyor.")).toBeVisible();
  });
});
