import { test, expect, type Browser, type Page } from "@playwright/test";
import { enter, press, watchErrors } from "./helpers";

async function player(browser: Browser, name: string, use: object) {
  const context = await browser.newContext(use);
  const page = await context.newPage();
  const errors = watchErrors(page);
  await page.addInitScript((n) => localStorage.setItem("letterlift.prefs", JSON.stringify({ name: n })), name);
  return { page, errors };
}

/** The race's puzzle and a shortest route, from the server's room */
async function solve(page: Page) {
  const sub = await page.locator(".subtitle").first().innerText();
  const goal = (await page.locator(".row.goal").first().getAttribute("aria-label"))!.slice(5).toLowerCase();
  return { sub, goal };
}

test("two players race; the opponent's words stay hidden; rejoin after a reload", async ({ browser }, info) => {
  const use = info.project.use;
  const a = await player(browser, "Ann", use);
  const b = await player(browser, "Bob", use);

  await a.page.goto("/");
  await a.page.getByRole("button", { name: "Menu" }).click();
  await a.page.getByRole("button", { name: "Race a friend" }).click();
  await expect(a.page).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  const code = a.page.url().split("/r/")[1];
  await expect(a.page.locator(".lobby .code")).toHaveText(code);

  await b.page.goto(`/r/${code}`);
  await expect(b.page.locator(".players")).toContainText("Ann");
  await expect(a.page.locator(".players")).toContainText("Bob");
  await a.page.getByRole("button", { name: "Ready" }).click();
  await b.page.getByRole("button", { name: "Ready" }).click();

  // Countdown, then the race
  await expect(a.page.locator(".countdown")).toBeVisible();
  await expect(a.page.locator(".race")).toBeVisible({ timeout: 8000 });
  await expect(b.page.locator(".race")).toBeVisible({ timeout: 8000 });
  const { goal } = await solve(a.page);

  // Ann takes a hint and climbs a step; Bob sees a step but not the word
  await press(a.page, "?");
  await expect(a.page.locator(".msg")).toContainText("Try ");
  const hint = (await a.page.locator(".msg").innerText()).match(/Try ([A-Z]+)/)![1].toLowerCase();
  await enter(a.page, hint);
  await expect(b.page.locator(".opp")).toHaveAttribute("aria-label", /Ann: 1 steps/);
  expect(await b.page.locator(".opp").innerText()).not.toContain(hint.toUpperCase());

  // A reload in the middle of the race comes back as the same player, same ladder
  await a.page.reload();
  await expect(a.page.locator(".race")).toBeVisible();
  await expect(a.page.locator(".footer")).toContainText("Steps 1");
  await expect(a.page.locator(`.mine .row[aria-label="${hint.toUpperCase()}"]`)).toHaveCount(1);

  // Ann finishes with hints until the goal; Bob gives up
  for (let i = 0; i < 20; i++) {
    const steps = Number((await a.page.locator(".footer").innerText()).match(/Steps (\d+)/)?.[1] ?? -1);
    if (steps < 0 || /Solved/.test(await a.page.locator(".msg").innerText())) break;
    await press(a.page, "?");
    await expect(a.page.locator(".msg")).toContainText("Try ");
    const m = (await a.page.locator(".msg").innerText()).match(/Try ([A-Z]+)/);
    if (!m) break;
    await enter(a.page, m[1].toLowerCase());
    await expect(a.page.locator(".footer")).not.toContainText(`Steps ${steps} `);
  }
  await expect(a.page.locator(".msg")).toContainText("Solved in");
  await expect(b.page.locator(".opp")).toContainText("solved");
  await press(b.page, "!");
  await press(b.page, "!");

  // Results: both ladders, the winner
  await expect(a.page.locator(".results")).toBeVisible();
  await expect(a.page.locator(".msg")).toHaveText("You win!");
  await expect(b.page.locator(".msg")).toHaveText("Ann wins");
  await expect(b.page.locator(`.results .row[aria-label="${hint.toUpperCase()}"]`)).toHaveCount(1);
  await expect(b.page.locator(".footer")).toContainText(goal.toUpperCase());

  // Rematch: a new round when both ask
  await a.page.getByRole("button", { name: "Rematch" }).click();
  await b.page.getByRole("button", { name: /Rematch/ }).click();
  await expect(a.page.locator(".race")).toBeVisible({ timeout: 8000 });
  await expect(a.page.locator(".footer")).toContainText("Steps 0");

  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
});

test("a third player is turned away; unknown rooms say so", async ({ browser }, info) => {
  const a = await player(browser, "A", info.project.use);
  const r = await a.page.request.post("/api/rooms", { data: { length: 4, difficulty: 0 }, headers: { Origin: new URL(info.project.use.baseURL || "http://127.0.0.1:8787").origin } });
  const { code } = await r.json();
  const pages = [];
  for (const n of ["A", "B", "C"]) {
    const p = await player(browser, n, info.project.use);
    await p.page.goto(`/r/${code}`);
    pages.push(p.page);
  }
  await expect(pages[2].locator(".msg, .lobby")).toContainText("This room is full");
  await a.page.goto("/r/ZZZZZZ");
  await expect(a.page.locator(".lobby")).toContainText("There's no room ZZZZZZ");
});

test("the server refuses other sites", async ({ request }) => {
  const r = await request.post("/api/rooms", { data: { length: 4, difficulty: 1 }, headers: { Origin: "https://evil.example" } });
  expect(r.status()).toBe(403);
});

test("quick race: two strangers are matched and the race starts", async ({ browser }, info) => {
  const use = info.project.use;
  // A length and difficulty of their own, so parallel test runs don't match each other
  const which = ["desktop", "phone", "safari", "iphone"].indexOf(info.project.name);
  const settings = JSON.stringify({ length: which < 3 ? 5 : 4, difficulty: which % 3 });
  const a = await player(browser, "Ann", use);
  const b = await player(browser, "Bob", use);
  const go = async (p: Page) => {
    await p.goto("/c/cold/warm");
    const r = await p.evaluate(async (body) => (await fetch("/api/quick", { method: "POST", headers: { "content-type": "application/json" }, body })).json(), settings);
    await p.goto(`/r/${r.code}`);
    return r;
  };
  const ra = await go(a.page);
  expect(ra.matched).toBe(false);
  await expect(a.page.locator(".lobby")).toContainText("Looking for an opponent");
  const rb = await go(b.page);
  expect(rb).toEqual({ code: ra.code, matched: true });
  await expect(a.page.locator(".race")).toBeVisible({ timeout: 8000 });
  await expect(b.page.locator(".race")).toBeVisible({ timeout: 8000 });
  await expect(a.page.locator(".opp")).toContainText("Bob");
});
