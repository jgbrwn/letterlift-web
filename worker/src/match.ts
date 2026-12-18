// A race between two players: the same puzzle at the same time. Pure state
// changes, so the room (room.ts) only stores, connects and sends. The server
// is the referee: every step is checked here with letterlift's own engine,
// replayed from the stored ladder (rooms sleep between messages).
//
// Scoring: solving beats not solving; then fewest steps, each hint counting as
// a step; then the faster time.

import type { Engine, Game } from "../public/engine.js";

export const MAX_PLAYERS = 2;
export const COUNTDOWN_MS = 3000;

export interface Settings { length: 4 | 5; difficulty: 0 | 1 | 2 }
export type PlayerStatus = "playing" | "solved" | "gaveup";

export interface Player {
  token: string;
  name: string;
  ready: boolean;
  rematch: boolean;
  steps: string[]; // words after the start word
  hints: number;
  status: PlayerStatus;
  ms: number | null; // time to finish
}

export interface Puzzle { number: number; seed: number; length: number; difficulty: number; start: string; goal: string; par: number }

export interface RoomState {
  code: string;
  created: number;
  active: number;
  settings: Settings;
  quick?: boolean; // matched with a stranger: starts as soon as two are in
  claimed?: number; // quick: when the matchmaker last gave this room out
  phase: "lobby" | "racing" | "done";
  round: number;
  puzzle: Puzzle | null;
  startAt: number | null;
  players: Player[];
}

export class RaceError extends Error {}

export function newRoom(code: string, settings: Settings, now: number, quick = false): RoomState {
  return { code, created: now, active: now, settings, quick, phase: "lobby", round: 0, puzzle: null, startAt: null, players: [] };
}

/** A quick room starts when its second player is in */
export function startIfFull(r: RoomState, now: number, engine: Engine, seed: number) {
  if (r.quick && r.phase === "lobby" && r.players.length === MAX_PLAYERS) start(r, now, engine, seed);
}

export function parseSettings(v: unknown): Settings | null {
  const o = v as { length?: unknown; difficulty?: unknown } | null;
  if (!o || (o.length !== 4 && o.length !== 5) || ![0, 1, 2].includes(o.difficulty as number)) return null;
  return { length: o.length, difficulty: o.difficulty as 0 | 1 | 2 };
}

export function cleanName(v: unknown, fallback: string): string {
  const s = typeof v === "string" ? v.replace(/[\p{C}<>]/gu, "").trim().slice(0, 20) : "";
  return s || fallback;
}

/** Joins (or rejoins, by token) the room: returns the player's slot */
export function join(r: RoomState, token: string | undefined, name: unknown, newToken: () => string): { slot: number; token: string } {
  const again = token ? r.players.findIndex((p) => p.token === token) : -1;
  if (again >= 0) {
    if (name !== undefined) r.players[again].name = cleanName(name, r.players[again].name);
    return { slot: again, token: r.players[again].token };
  }
  if (r.players.length >= MAX_PLAYERS) throw new RaceError("This room is full");
  const p: Player = { token: newToken(), name: cleanName(name, `Player ${r.players.length + 1}`), ready: false, rematch: false, steps: [], hints: 0, status: "playing", ms: null };
  r.players.push(p);
  return { slot: r.players.length - 1, token: p.token };
}

export function setSettings(r: RoomState, s: unknown) {
  if (r.phase !== "lobby") throw new RaceError("The race has started");
  if (r.quick) throw new RaceError("A matched race keeps its settings");
  const v = parseSettings(s);
  if (!v) throw new RaceError("Bad settings");
  r.settings = v;
  for (const p of r.players) p.ready = false;
}

export function setName(r: RoomState, slot: number, name: unknown) {
  r.players[slot].name = cleanName(name, r.players[slot].name);
}

/** Ready (in the lobby): when both are, the race starts after a countdown */
export function setReady(r: RoomState, slot: number, ready: boolean, now: number, engine: Engine, seed: number) {
  if (r.phase !== "lobby") throw new RaceError("Not in the lobby");
  r.players[slot].ready = !!ready;
  if (r.players.length === MAX_PLAYERS && r.players.every((p) => p.ready)) start(r, now, engine, seed);
}

/** Rematch (after a race): when both ask, a new puzzle starts */
export function setRematch(r: RoomState, slot: number, now: number, engine: Engine, seed: number) {
  if (r.phase !== "done") throw new RaceError("The race isn't over");
  r.players[slot].rematch = true;
  if (r.players.length === MAX_PLAYERS && r.players.every((p) => p.rematch)) start(r, now, engine, seed);
}

function start(r: RoomState, now: number, engine: Engine, seed: number) {
  const { length, difficulty } = r.settings;
  const g = engine.generate(length, difficulty, seed);
  try {
    const s = g.state();
    r.puzzle = { number: seed * 10 + (length - 4) * 3 + difficulty, seed, length, difficulty, start: s.start, goal: s.goal, par: s.par };
  } finally {
    g.free();
  }
  r.phase = "racing";
  r.round += 1;
  r.startAt = now + COUNTDOWN_MS;
  for (const p of r.players) Object.assign(p, { ready: false, rematch: false, steps: [], hints: 0, status: "playing", ms: null });
}

/** The player's game, replayed from their ladder. Free it after use. */
function replay(r: RoomState, p: Player, engine: Engine): Game {
  const z = r.puzzle!;
  const g = engine.generate(z.length, z.difficulty, z.seed);
  for (const w of p.steps) g.step(w);
  return g;
}

function racing(r: RoomState, slot: number, now: number): Player {
  if (r.phase !== "racing" || !r.puzzle) throw new RaceError("No race on");
  if (now < r.startAt!) throw new RaceError("Not yet!");
  const p = r.players[slot];
  if (p.status !== "playing") throw new RaceError("You've finished");
  return p;
}

export type StepResult = { ok: true; status: string } | { ok: false; error: string };

export function step(r: RoomState, slot: number, word: unknown, now: number, engine: Engine): StepResult {
  const p = racing(r, slot, now);
  if (typeof word !== "string" || !/^[a-z]{1,8}$/i.test(word)) return { ok: false, error: "wrong-length" };
  const g = replay(r, p, engine);
  try {
    const res = g.step(word.toLowerCase());
    if (!res.ok) return res;
    p.steps.push(word.toLowerCase());
    if (res.status === "solved") finish(r, p, "solved", now);
    return res;
  } finally {
    g.free();
  }
}

export function undo(r: RoomState, slot: number, now: number): boolean {
  const p = racing(r, slot, now);
  if (!p.steps.length) return false;
  p.steps.pop();
  return true;
}

export function hint(r: RoomState, slot: number, now: number, engine: Engine): string | null {
  const p = racing(r, slot, now);
  const g = replay(r, p, engine);
  try {
    const w = g.hint();
    if (w) p.hints += 1;
    return w;
  } finally {
    g.free();
  }
}

export function giveUp(r: RoomState, slot: number, now: number) {
  finish(r, racing(r, slot, now), "gaveup", now);
}

/** Ends the race when the others have left: they give up */
export function endAbandoned(r: RoomState, slot: number, connected: Set<number>, now: number) {
  if (r.phase !== "racing" || r.players[slot].status === "playing") throw new RaceError("Finish first");
  r.players.forEach((p, i) => {
    if (p.status === "playing" && !connected.has(i)) finish(r, p, "gaveup", now);
  });
  if (r.phase === "racing") throw new RaceError("Your opponent is still here");
}

function finish(r: RoomState, p: Player, status: PlayerStatus, now: number) {
  p.status = status;
  p.ms = now - r.startAt!;
  if (r.players.every((q) => q.status !== "playing")) r.phase = "done";
}

/** Order of finish: winners first. Equal entries share a place. */
export function ranking(r: RoomState): number[] {
  const score = (p: Player) => [p.status === "solved" ? 0 : 1, p.steps.length + p.hints, p.ms ?? Infinity];
  return r.players.map((_, i) => i).sort((a, b) => {
    const x = score(r.players[a]), y = score(r.players[b]);
    for (let k = 0; k < 3; k++) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
    return 0;
  });
}

export function winner(r: RoomState): number | null {
  if (r.phase !== "done") return null;
  const [a, b] = ranking(r);
  const pa = r.players[a];
  if (pa.status !== "solved") return null;
  if (b !== undefined) {
    const pb = r.players[b];
    if (pb.status === "solved" && pb.steps.length + pb.hints === pa.steps.length + pa.hints && pb.ms === pa.ms) return null;
  }
  return a;
}

/** What one player sees: their own ladder, the others' only redacted until the end */
export function view(r: RoomState, slot: number, connected: Set<number>, now: number, engine: Engine) {
  const z = r.puzzle;
  const done = r.phase === "done";
  let route: string[] | null = null;
  if (done && z) {
    const g = engine.generate(z.length, z.difficulty, z.seed);
    g.reveal();
    route = g.state().route;
    g.free();
  }
  return {
    t: "room",
    now,
    code: r.code,
    phase: r.phase,
    quick: !!r.quick,
    round: r.round,
    settings: r.settings,
    you: slot,
    puzzle: z,
    startAt: r.startAt,
    route,
    winner: winner(r),
    players: r.players.map((p, i) => {
      const own = i === slot || done;
      return {
        name: p.name,
        connected: connected.has(i),
        ready: p.ready,
        rematch: p.rematch,
        count: p.steps.length,
        hints: p.hints,
        status: p.status,
        ms: p.status === "playing" ? null : p.ms,
        // Each word on the ladder (start first) only as which letters match the goal
        masks: z ? [z.start, ...p.steps].map((w) => [...w].map((c, k) => c === z.goal[k])) : [],
        steps: own ? p.steps : null,
      };
    }),
  };
}
