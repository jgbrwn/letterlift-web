import { readFileSync } from "node:fs";
import { describe, expect, it, beforeAll } from "vitest";
import { loadEngine, type Engine } from "../public/engine.js";
import * as M from "../src/match";

let e: Engine;
beforeAll(async () => {
  e = await loadEngine(readFileSync(new URL("../public/letterlift.wasm", import.meta.url).pathname));
});

let n = 0;
const token = () => `t${++n}`;
const T0 = 1_000_000;

function racingRoom(seed = 993001) {
  const r = M.newRoom("ABCDEF", { length: 4, difficulty: 1 }, T0);
  const a = M.join(r, undefined, "Ann", token);
  const b = M.join(r, undefined, "Bob", token);
  M.setReady(r, a.slot, true, T0, e, seed);
  expect(r.phase).toBe("lobby");
  M.setReady(r, b.slot, true, T0, e, seed);
  return { r, a, b, go: T0 + M.COUNTDOWN_MS };
}
// Puzzle 9930011: glow → clue, par 6
const ROUTE = ["flow", "flew", "flee", "glee", "glue", "clue"];

describe("race", () => {
  it("starts when both are ready, with the seed's puzzle", () => {
    const { r } = racingRoom();
    expect(r.phase).toBe("racing");
    expect(r.puzzle).toMatchObject({ number: 9930011, start: "glow", goal: "clue", par: 6 });
  });

  it("is full at two, and rejoins by token", () => {
    const { r, a } = racingRoom();
    expect(() => M.join(r, undefined, "Cy", token)).toThrow("full");
    expect(M.join(r, a.token, undefined, token)).toEqual(a);
  });

  it("refuses steps before the start and checks every step", () => {
    const { r, a, go } = racingRoom();
    expect(() => M.step(r, a.slot, "flow", go - 1, e)).toThrow("Not yet");
    expect(M.step(r, a.slot, "clue", go, e)).toEqual({ ok: false, error: "not-one-letter" });
    expect(M.step(r, a.slot, "glxw", go, e)).toEqual({ ok: false, error: "not-a-word" });
    expect(M.step(r, a.slot, "flow", go, e)).toEqual({ ok: true, status: "playing" });
    expect(M.step(r, a.slot, "glow", go, e)).toEqual({ ok: false, error: "already-used" });
    expect(M.step(r, a.slot, { evil: 1 }, go, e)).toEqual({ ok: false, error: "wrong-length" });
    expect(r.players[a.slot].steps).toEqual(["flow"]);
  });

  it("fewest steps wins, hints count, time breaks ties", () => {
    const { r, a, b, go } = racingRoom();
    for (const w of ROUTE) M.step(r, a.slot, w, go + 9000, e);
    expect(r.players[a.slot]).toMatchObject({ status: "solved", ms: 9000 });
    expect(r.phase).toBe("racing");
    expect(M.hint(r, b.slot, go, e)).toBe("flow");
    for (const w of ROUTE) M.step(r, b.slot, w, go + 5000, e);
    expect(r.phase).toBe("done");
    expect(M.winner(r)).toBe(a.slot); // 6 vs 6 + 1 hint
  });

  it("time breaks a tie; giving up loses", () => {
    const { r, a, b, go } = racingRoom();
    for (const w of ROUTE) M.step(r, a.slot, w, go + 9000, e);
    for (const w of ROUTE) M.step(r, b.slot, w, go + 8000, e);
    expect(M.winner(r)).toBe(b.slot);
    const x = racingRoom();
    M.giveUp(x.r, x.a.slot, x.go);
    for (const w of ROUTE) M.step(x.r, x.b.slot, w, x.go + 99_000, e);
    expect(M.winner(x.r)).toBe(x.b.slot);
  });

  it("hides the opponent's words until the end", () => {
    const { r, a, b, go } = racingRoom();
    M.step(r, a.slot, "flow", go, e);
    const v = M.view(r, b.slot, new Set([0, 1]), go, e);
    expect(v.players[a.slot].steps).toBeNull();
    expect(v.players[a.slot].count).toBe(1);
    expect(v.players[a.slot].masks).toEqual([[false, true, false, false], [false, true, false, false]]);
    expect(JSON.stringify(v)).not.toContain("flow");
    expect(v.route).toBeNull();
    for (const w of ROUTE.slice(1)) M.step(r, a.slot, w, go, e);
    M.giveUp(r, b.slot, go);
    const done = M.view(r, b.slot, new Set([0, 1]), go, e);
    expect(done.players[a.slot].steps).toEqual(ROUTE);
    expect(done.route).toEqual(["glow", ...ROUTE]);
  });

  it("undo, and ending a race the opponent left", () => {
    const { r, a, b, go } = racingRoom();
    M.step(r, a.slot, "flow", go, e);
    expect(M.undo(r, a.slot, go)).toBe(true);
    expect(M.undo(r, a.slot, go)).toBe(false);
    expect(() => M.endAbandoned(r, a.slot, new Set([a.slot]), go)).toThrow("Finish first");
    for (const w of ROUTE) M.step(r, a.slot, w, go, e);
    expect(() => M.endAbandoned(r, a.slot, new Set([a.slot, b.slot]), go)).toThrow("still here");
    M.endAbandoned(r, a.slot, new Set([a.slot]), go);
    expect(r.phase).toBe("done");
    expect(M.winner(r)).toBe(a.slot);
  });

  it("rematch starts a new round when both ask", () => {
    const { r, a, b, go } = racingRoom();
    M.giveUp(r, a.slot, go);
    M.giveUp(r, b.slot, go);
    expect(M.winner(r)).toBeNull();
    M.setRematch(r, a.slot, go, e, 7);
    expect(r.phase).toBe("done");
    M.setRematch(r, b.slot, go, e, 7);
    expect(r).toMatchObject({ phase: "racing", round: 2 });
    expect(r.players.every((p) => p.steps.length === 0 && p.status === "playing")).toBe(true);
  });

  it("cleans names and checks settings", () => {
    expect(M.cleanName("  <b>Ann\u0000  ", "x")).toBe("bAnn");
    expect(M.cleanName("", "Player 2")).toBe("Player 2");
    expect(M.parseSettings({ length: 6, difficulty: 1 })).toBeNull();
    expect(M.parseSettings({ length: 5, difficulty: 2 })).toEqual({ length: 5, difficulty: 2 });
  });
});
