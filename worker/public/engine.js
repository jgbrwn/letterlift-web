// letterlift's engine (upstream's Rust, as letterlift.wasm) for the page and
// the Worker, plus upstream's puzzle numbers, daily numbering and wording.
// Plain JavaScript with no imports, so the browser loads it as is.

export const DIFFICULTIES = ["easy", "medium", "hard"];
export const STATUS = ["playing", "solved", "revealed"];
const STEP_ERRORS = { "-1": "wrong-length", "-2": "not-a-word", "-3": "not-one-letter", "-4": "already-used", "-9": "no-game" };

const enc = new TextEncoder();
const dec = new TextDecoder();

/** source: a WebAssembly.Module, bytes, a Response, or a URL to fetch */
export async function loadEngine(source) {
  let instance;
  if (source instanceof WebAssembly.Module) {
    instance = await WebAssembly.instantiate(source, {});
  } else if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    ({ instance } = await WebAssembly.instantiate(source, {}));
  } else {
    const response = source instanceof Response ? source : await fetch(source);
    if (!response.ok) throw new Error(`engine: ${response.status}`);
    ({ instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {}));
  }
  return new Engine(instance.exports);
}

export class Engine {
  constructor(x) { this.x = x; }

  /** Calls f(ptr, len) with the string in wasm memory */
  withString(text, f) {
    const bytes = enc.encode(text);
    const ptr = this.x.ll_alloc(bytes.length);
    new Uint8Array(this.x.memory.buffer, ptr, bytes.length).set(bytes);
    try { return f(ptr, bytes.length); } finally { this.x.ll_dealloc(ptr, bytes.length); }
  }

  out(len) {
    return len > 0 ? dec.decode(new Uint8Array(this.x.memory.buffer, this.x.ll_out_ptr(), len)) : "";
  }

  /** A generated puzzle: as upstream's for the same length, difficulty (0–2) and seed */
  generate(length, difficulty, seed) {
    if (!Number.isSafeInteger(seed) || seed < 0) throw new Error("bad seed");
    const id = this.x.ll_new(length, difficulty, Math.floor(seed / 2 ** 32), seed % 2 ** 32);
    if (id < 0) throw new Error("bad puzzle");
    return new Game(this, id);
  }

  /** A puzzle between two words; throws with upstream's reason */
  custom(from, to) {
    const id = this.withString(`${from} ${to}`, (p, n) => this.x.ll_new_custom(p, n));
    if (id < 0) throw new Error(this.out(this.x.ll_out_len()));
    return new Game(this, id);
  }

  isWord(word) {
    return this.withString(word, (p, n) => this.x.ll_is_word(p, n)) === 1;
  }

  /** A game described by a puzzle spec (see puzzleSpec) */
  start(spec) {
    return spec.kind === "custom" ? this.custom(spec.from, spec.to) : this.generate(spec.length, spec.difficulty, spec.seed);
  }
}

export class Game {
  constructor(engine, id) { this.e = engine; this.id = id; }

  /** {ok: true, status} or {ok: false, error} */
  step(word) {
    const code = this.e.withString(word, (p, n) => this.e.x.ll_step(this.id, p, n));
    return code >= 0 ? { ok: true, status: STATUS[code] } : { ok: false, error: STEP_ERRORS[code] };
  }

  undo() { return this.e.x.ll_undo(this.id) === 1; }

  /** The next word on a shortest route (counts as a hint), or null */
  hint() {
    const len = this.e.x.ll_hint(this.id);
    return len > 0 ? this.e.out(len) : null;
  }

  reveal() { this.e.x.ll_reveal(this.id); }

  /** {length, start, goal, par, steps, status, hints, movesLeft, route} */
  state() {
    const len = this.e.x.ll_state(this.id);
    if (len < 0) throw new Error("no game");
    const s = JSON.parse(this.e.out(len));
    s.status = STATUS[s.status];
    return s;
  }

  free() { this.e.x.ll_free_game(this.id); this.id = -1; }
}

// Puzzle numbers, as upstream's PuzzleNumber: seed * 10 + kind, where kind is
// (length - 4) * 3 + difficulty.
export function encodeNumber({ seed, length, difficulty }) {
  return seed * 10 + (length - 4) * 3 + difficulty;
}

export function decodeNumber(number) {
  if (typeof number === "string") {
    if (!/^\d{1,15}$/.test(number)) return null;
    number = Number(number);
  }
  if (!Number.isSafeInteger(number) || number < 0) return null;
  const kind = number % 10;
  if (kind > 5) return null;
  return { seed: Math.floor(number / 10), length: 4 + Math.floor(kind / 3), difficulty: kind % 3 };
}

/** A fresh seed, as upstream's: below 1,000,000, short enough to read out */
export function freshSeed() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % 1_000_000;
}

// The daily puzzle, as upstream's: 4 letters, medium, #1 on 2026-10-31, seed
// 1,000,000 + its number, from the player's local date.
export const DAILY = { length: 4, difficulty: 1 };
const FIRST_DAY = Date.UTC(2026, 9, 31);

export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function dailyNumber(date = localDate()) {
  const [y, m, d] = date.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - FIRST_DAY) / 86_400_000) + 1;
}

export function dailyDate(number) {
  const d = new Date(FIRST_DAY + (number - 1) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function previousDate(date) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - 86_400_000).toISOString().slice(0, 10);
}

export function dailySeed(number) {
  return 1_000_000 + Math.abs(number);
}

/** What to play: {kind: "daily", number} | {kind: "numbered", number} | {kind: "custom", from, to} → with length, difficulty, seed */
export function puzzleSpec(p) {
  if (p.kind === "daily") return { ...p, ...DAILY, seed: dailySeed(p.number) };
  if (p.kind === "numbered") {
    const n = decodeNumber(p.number);
    if (!n) return null;
    return { ...p, ...n };
  }
  if (p.kind === "custom") return { ...p, length: p.from.length };
  return null;
}

// Upstream's wording (ui.rs)
export function stepErrorText(error, word, current) {
  const W = word.toUpperCase(), C = current.toUpperCase();
  switch (error) {
    case "wrong-length": return "Not enough letters";
    case "not-a-word": return `${W} isn't in the word list`;
    case "not-one-letter": return `Change exactly one letter of ${C}`;
    case "already-used": return `${W} is already on your ladder`;
    default: return "Something went wrong";
  }
}

export function difficultyName(d) {
  return ["Easy", "Medium", "Hard"][d];
}
