import { readFileSync } from "node:fs";
import { describe, expect, it, beforeAll } from "vitest";
import { loadEngine, encodeNumber, decodeNumber, dailyNumber, dailySeed, previousDate, type Engine } from "../public/engine.js";

let e: Engine;
beforeAll(async () => {
  e = await loadEngine(readFileSync(new URL("../public/letterlift.wasm", import.meta.url).pathname));
});

describe("engine", () => {
  it("plays upstream's cold → warm", () => {
    const g = e.custom("COLD", "warm");
    expect(g.step("card")).toEqual({ ok: false, error: "not-one-letter" });
    expect(g.step("colx")).toEqual({ ok: false, error: "not-a-word" });
    expect(g.step("col")).toEqual({ ok: false, error: "wrong-length" });
    expect(g.step("cord")).toEqual({ ok: true, status: "playing" });
    expect(g.step("cold")).toEqual({ ok: false, error: "already-used" });
    for (const w of ["word", "ward"]) expect(g.step(w)).toEqual({ ok: true, status: "playing" });
    expect(g.step("warm")).toEqual({ ok: true, status: "solved" });
    const s = g.state();
    expect(s.par).toBe(4);
    expect(s.steps).toEqual(["cold", "cord", "word", "ward", "warm"]);
    expect(s.route).toHaveLength(5);
    g.free();
  });

  it("gives upstream's reasons for bad custom puzzles", () => {
    expect(() => e.custom("cold", "xqzz")).toThrow("'xqzz' isn't in the word list");
    expect(() => e.custom("cold", "cold")).toThrow("Start and goal must be different words");
    expect(() => e.custom("cold", "bread")).toThrow("same length");
  });

  it("hints, undoes and reveals", () => {
    const g = e.custom("cold", "warm");
    const h = g.hint()!;
    expect(g.step(h).ok).toBe(true);
    expect(g.state().hints).toBe(1);
    expect(g.undo()).toBe(true);
    expect(g.undo()).toBe(false);
    g.reveal();
    expect(g.state().status).toBe("revealed");
    expect(g.hint()).toBeNull();
    g.free();
  });

  it("keeps many games apart and reuses freed slots", () => {
    const games = Array.from({ length: 50 }, (_, i) => e.generate(4, 1, i));
    for (const g of games) g.free();
    const g = e.generate(4, 1, 1);
    expect((g as unknown as { id: number }).id).toBe(0);
    g.free();
  });

  it("reads upstream's puzzle numbers", () => {
    expect(decodeNumber(9930011)).toEqual({ seed: 993001, length: 4, difficulty: 1 });
    expect(decodeNumber("1239")).toBeNull();
    expect(decodeNumber("12a")).toBeNull();
    for (const length of [4, 5]) for (const difficulty of [0, 1, 2]) {
      const n = { seed: 482913, length, difficulty };
      expect(decodeNumber(encodeNumber(n))).toEqual(n);
    }
  });

  it("README's puzzle 9930011 is GLOW → CLUE, par 6", () => {
    const n = decodeNumber(9930011)!;
    const g = e.generate(n.length, n.difficulty, n.seed);
    const s = g.state();
    expect([s.start, s.goal, s.par]).toEqual(["glow", "clue", 6]);
    g.free();
  });

  it("numbers daily puzzles as upstream", () => {
    expect(dailyNumber("2026-10-31")).toBe(1);
    expect(dailyNumber("2026-11-30")).toBe(31);
    expect(dailyNumber("2027-10-31")).toBe(366);
    expect(dailyNumber("2027-03-29")).toBe(dailyNumber("2027-03-28") + 1); // DST
    expect(dailySeed(49)).toBe(1_000_049);
    expect(previousDate("2026-12-01")).toBe("2026-11-30");
  });
});
