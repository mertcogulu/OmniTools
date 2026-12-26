import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

const SOURCE = "/*! demo — MIT */\n// greet\nconst greet = (name) => {\n  return `Hello, ${name}!`\n}\nlet n = 1\n++n\nconsole.log(greet('Ada'), n)\n";

test.describe("JavaScript tools", () => {
  test("minifies without uploading and keeps licence comments and needed line breaks", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/javascript-minifier/");
    await expect(page.getByTestId("js-output")).toBeVisible();
    await page.getByTestId("text-input").fill(SOURCE);
    await expect(page.getByTestId("js-output")).toHaveValue("/*! demo — MIT */\nconst greet=(name)=>{return`Hello, ${name}!`}\nlet n=1\n++n\nconsole.log(greet('Ada'),n)");
    await expect(page.getByTestId("js-summary")).toContainText("2 comments");
    await expect(page.getByTestId("js-summary")).toContainText("smaller");
    await page.getByTestId("js-license").uncheck();
    await expect(page.getByTestId("js-output")).toHaveValue(/^const greet=/);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("formats with the chosen indentation and points at errors, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/javascript-formatter/");
    const box = page.getByTestId("text-input");
    await box.fill("function f(a){if(a){return a*2}else{return 0}}");
    await expect(page.getByTestId("js-output")).toHaveValue("function f(a) {\n  if (a) {\n    return a * 2\n  } else {\n    return 0\n  }\n}\n");
    await page.getByTestId("js-indent").selectOption("4");
    await expect(page.getByTestId("js-output")).toHaveValue(/\n {4}if \(a\) \{\n {8}return a \* 2/);
    await box.fill("const s = 'ok'\nconst t = `never closed");
    await expect(page.getByTestId("js-error")).toHaveText("Satır 2: bir şablon metni (`…`) hiç kapatılmamış.");
  });
});
