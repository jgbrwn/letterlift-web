import { expect, type Page } from "@playwright/test";

// Puzzle 9930011 (upstream's README): GLOW → CLUE, par 6
export const PUZZLE = 9930011;
export const ROUTE = ["flow", "flew", "flee", "glee", "glue", "clue"];

export function isPhone(page: Page) {
  return (page.viewportSize()?.width ?? 1000) < 700;
}

/** Types a word and Enter: the on-screen keyboard on phones, the physical one otherwise */
export async function enter(page: Page, word: string) {
  if (isPhone(page)) {
    for (const c of word) await page.locator(`.kbd button[data-key="${c}"]`).click();
    await page.locator('.kbd button[data-key="enter"]').click();
  } else {
    await page.keyboard.type(word);
    await page.keyboard.press("Enter");
  }
}

export async function press(page: Page, key: "?" | "!" | "back") {
  if (isPhone(page)) await page.locator(`.kbd button[data-key="${key}"]`).click();
  else await page.keyboard.press(key === "back" ? "Backspace" : key);
}

/** Fails the test on any console error or CSP violation */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && !/WebSocket|ERR_INTERNET_DISCONNECTED/.test(m.text()) && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

export async function ladder(page: Page) {
  return (await page.locator(".mine .ladder .row:not(.input), .solo-ladder .row:not(.input), main > .contents .ladder .row:not(.input)").allInnerTexts()).map((t) => t.replace(/\s|start/g, "").toLowerCase());
}

export async function expectSubtitle(page: Page, text: string | RegExp) {
  await expect(page.locator(".subtitle").first()).toContainText(text);
}
