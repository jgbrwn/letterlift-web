import { test, expect } from "@playwright/test";
import { PUZZLE, ROUTE, enter, press, watchErrors, expectSubtitle } from "./helpers";

test("smoke: today's daily loads", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expectSubtitle(page, /Daily #\d+ \| par \d/);
  await expect(page.locator(".row.goal .tile")).toHaveCount(4);
  expect(errors).toEqual([]);
});

test("plays upstream's puzzle 9930011 to par", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/p/${PUZZLE}`);
  await expectSubtitle(page, `Puzzle ${PUZZLE} | Medium | par 6`);
  await expect(page.locator(".row.goal")).toHaveAttribute("aria-label", "goal CLUE");
  await enter(page, "clue");
  await expect(page.locator(".msg")).toHaveText("Change exactly one letter of GLOW");
  await press(page, "back");
  await press(page, "back");
  await press(page, "back");
  await press(page, "back");
  await enter(page, "glxw");
  await expect(page.locator(".msg")).toHaveText("GLXW isn't in the word list");
  for (let i = 0; i < 4; i++) await press(page, "back");
  await press(page, "?");
  await expect(page.locator(".msg")).toHaveText("Try FLOW");
  for (const w of ROUTE) await enter(page, w);
  await expect(page.locator(".msg")).toHaveText("Solved in 6 steps with 1 hint. Par!");
  await expect(page.getByRole("button", { name: "Share" })).toBeVisible();
  // Statistics, as upstream's
  await page.getByRole("button", { name: "Stats" }).click();
  await expect(page.locator("dialog pre")).toContainText("Puzzles played:     1");
  await expect(page.locator("dialog pre")).toContainText("Hints used:         1");
  expect(errors).toEqual([]);
});

test("a reload, or opening the site again, goes back to the game in progress", async ({ page }) => {
  await page.goto(`/p/${PUZZLE}`);
  await expectSubtitle(page, `Puzzle ${PUZZLE}`);
  await enter(page, "flow");
  await enter(page, "flew");
  await expect(page.locator(".footer")).toHaveText("Steps 2 | par 6");
  await page.reload();
  await expect(page.locator(".footer")).toHaveText("Steps 2 | par 6");
  await page.goto("/");
  await expect(page).toHaveURL(new RegExp(`/p/${PUZZLE}$`));
  await expect(page.locator(".footer")).toHaveText("Steps 2 | par 6");
  // Taking back a step
  await press(page, "back");
  await expect(page.locator(".msg")).toHaveText("Took back a step");
  await expect(page.locator(".footer")).toHaveText("Steps 1 | par 6");
});

test("reveal ends the puzzle with a shortest route", async ({ page }) => {
  await page.goto("/c/cold/warm");
  await expectSubtitle(page, "Your puzzle | par 4");
  await press(page, "!");
  await press(page, "!");
  await expect(page.locator(".msg")).toHaveText("Revealed. Better luck next time!");
  await expect(page.locator(".footer")).toContainText("Shortest: COLD >");
});

test("menu: a new random puzzle, puzzle numbers, no-colour mode", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Menu" }).click();
  await page.locator("dialog label", { hasText: "5 letters" }).click();
  await page.locator("dialog label", { hasText: "Hard" }).click();
  await page.locator("dialog").getByRole("button", { name: "Play", exact: true }).first().click();
  await expect(page).toHaveURL(/\/p\/\d+5$/);
  await expectSubtitle(page, /Hard \| par \d+/);
  await expect(page.locator(".row.goal .tile")).toHaveCount(5);
  await page.getByRole("button", { name: "Menu" }).click();
  await page.locator("dialog input[type=checkbox]").check();
  await page.keyboard.press("Escape");
  await expect(page.locator(".row.goal .tile").first()).toHaveText(/^<[A-Z]>$/);
});

test("sharing: a spoiler-free result, and a challenge link", async ({ page, context }) => {
  await page.goto(`/p/${PUZZLE}`);
  await expectSubtitle(page, `Puzzle ${PUZZLE}`);
  for (const w of ROUTE) await enter(page, w);
  // The share text, as the Share button builds it
  const text: string = await page.evaluate(async () => {
    const { ctx } = await import("/app.js");
    return ctx.controller.shareLine();
  });
  expect(text.split("\n")[0]).toBe(`letterlift puzzle ${PUZZLE}: GLOW → CLUE`);
  expect(text).toContain("6 steps (par 6) ✓");
  expect(text).toContain("🟩🟩🟩🟩\n⬛🟩🟩🟩\n⬛🟩⬛🟩");
  expect(text).not.toMatch(/FLOW|FLEW|GLEE/);
  expect(text.trim().split("\n").pop()).toMatch(new RegExp(`/p/${PUZZLE}\\?beat=6$`));
  // The challenge, opened by a friend
  const friend = await context.browser()!.newPage();
  await friend.goto(`/p/${PUZZLE}?beat=6`);
  await expect(friend.locator(".msg")).toHaveText("A friend climbed this in 6 steps (par). Can you beat it?");
});
