// letterlift in the browser: routes, the solo game (upstream's ui.rs play loop)
// and the menus. Races are in race.js.
//
//   /                today's daily puzzle      /daily/<n>   daily puzzle #n
//   /p/<number>      a numbered puzzle         /c/<from>/<to>   your own puzzle
//   /new             a fresh random puzzle     /r/<code>    a race room

import {
  loadEngine, encodeNumber, decodeNumber, freshSeed, dailyNumber, dailySeed, localDate, previousDate,
  stepErrorText, difficultyName, DAILY,
} from "./engine.js";
import { el, drawBoard, drawTitle, keyboard, physicalKey, shake, share, toast, settings, applyColorMode } from "./ui.js";
import { loadStats, saveStats, record, playedDailyOn, lines as statLines } from "./stats.js";
import { awake, startAwake } from "./awake.js";

const view = document.getElementById("view");
const dialog = document.getElementById("dialog");
const dialogBody = document.getElementById("dialog-body");
const SAVES = "letterlift.games"; // path → {steps, status, hints, recorded, t}, the latest 40

const LAST = "letterlift.last"; // {path, t}: the last puzzle or race opened, for the next launch

export function rememberScreen(path) {
  localStorage.setItem(LAST, JSON.stringify({ path, t: Date.now() }));
}
function lastScreen() {
  try {
    const v = JSON.parse(localStorage.getItem(LAST) || "null");
    return v && typeof v.path === "string" ? v : null;
  } catch {
    return null;
  }
}

function loadSaves() {
  try {
    const v = JSON.parse(localStorage.getItem(SAVES) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
const PREFS = "letterlift.prefs";

export const ctx = { engine: null, controller: null };

export function prefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || "{}");
    return { length: p.length === 5 ? 5 : 4, difficulty: [0, 1, 2].includes(p.difficulty) ? p.difficulty : 1, name: p.name || "" };
  } catch {
    return { length: 4, difficulty: 1, name: "" };
  }
}
export function setPrefs(p) {
  localStorage.setItem(PREFS, JSON.stringify({ ...prefs(), ...p }));
}

export function go(path, replace = false) {
  history[replace ? "replaceState" : "pushState"](null, "", path);
  route();
}

function randomPath(length, difficulty) {
  return `/p/${encodeNumber({ seed: freshSeed(), length, difficulty })}`;
}

/** What the path asks for: {kind, spec…} or null */
function parsePath(path) {
  let m;
  if (path === "/" || path === "/daily") return { kind: "daily", number: dailyNumber() };
  if ((m = path.match(/^\/daily\/(\d{1,6})$/))) return { kind: "daily", number: Number(m[1]) };
  if ((m = path.match(/^\/p\/(\d{1,15})$/))) {
    const n = decodeNumber(m[1]);
    return n ? { kind: "numbered", number: Number(m[1]), ...n } : null;
  }
  if ((m = path.match(/^\/c\/([a-zA-Z]{4,5})\/([a-zA-Z]{4,5})$/))) return { kind: "custom", from: m[1].toLowerCase(), to: m[2].toLowerCase() };
  if ((m = path.match(/^\/r\/([A-Za-z0-9]{4,12})$/))) return { kind: "race", code: m[1].toUpperCase() };
  if (path === "/new") return { kind: "new" };
  return null;
}

async function route() {
  ctx.controller?.stop?.();
  ctx.controller = null;
  awake.hold(false);
  dialog.open && dialog.close();
  const want = parsePath(location.pathname);
  if (!want) return go("/", true);
  if (want.kind === "new") {
    const p = prefs();
    return go(randomPath(p.length, p.difficulty), true);
  }
  if (want.kind === "race") {
    const { startRace } = await import("./race.js");
    ctx.controller = startRace(view, want.code);
    return;
  }
  try {
    ctx.controller = new Solo(want);
  } catch (e) {
    view.replaceChildren(el("div", { class: "lobby" }, el("p", {}, e.message), el("button", { class: "btn primary", onclick: () => go("/") }, "Today's daily")));
  }
}

// The solo game: one puzzle, as upstream's play()
class Solo {
  constructor(want) {
    this.want = want;
    // Saved progress is keyed by the puzzle, whichever path led to it
    this.path = want.kind === "daily" ? `/daily/${want.number}` : want.kind === "numbered" ? `/p/${want.number}` : `/c/${want.from}/${want.to}`;
    this.today = localDate();
    this.isTodaysDaily = want.kind === "daily" && want.number === dailyNumber(this.today);
    if (want.kind === "daily" && want.number < 1) throw new Error("Daily puzzles start at #1 (2026-10-31)");
    if (want.kind === "daily" && want.number > dailyNumber(this.today) + 1) throw new Error("That daily puzzle isn't out yet");
    this.game = want.kind === "custom" ? ctx.engine.custom(want.from, want.to)
      : want.kind === "daily" ? ctx.engine.generate(DAILY.length, DAILY.difficulty, dailySeed(want.number))
      : ctx.engine.generate(want.length, want.difficulty, want.seed);
    this.input = "";
    this.message = null;
    this.extraHints = 0;
    this.revealArmed = false;
    this.recorded = false;
    this.restore();
    rememberScreen(this.path);
    const beat = Number(new URLSearchParams(location.search).get("beat"));
    if (Number.isInteger(beat) && beat > 0 && beat < 100 && this.state.status === "playing") {
      this.message = [`A friend climbed this in ${beat} step${beat > 1 ? "s" : ""}${beat > this.state.par ? "" : beat === this.state.par ? " (par)" : ""}. Can you beat it?`, "info"];
    }
    if (this.isTodaysDaily && !this.recorded && playedDailyOn(loadStats(), this.today) && this.state.steps.length === 1) {
      this.replayingDaily = true;
      this.message = ["Already played today, so this one won't count", "info"];
    }
    this.onKeyDown = (e) => {
      const k = physicalKey(e);
      if (!k) return;
      e.preventDefault();
      this.key(k, true);
    };
    document.addEventListener("keydown", this.onKeyDown);
    this.kbd = keyboard((k) => this.key(k, false));
    this.draw();
  }

  stop() {
    document.removeEventListener("keydown", this.onKeyDown);
    this.game.free();
  }

  get state() {
    if (!this._state) this._state = this.game.state();
    return this._state;
  }
  changed() {
    this._state = null;
    this.save();
  }

  /** Picks up this puzzle where it was left (same path), finished or not */
  restore() {
    const saved = loadSaves()[this.path];
    if (!saved || !Array.isArray(saved.steps)) return;
    for (const w of saved.steps.slice(1)) if (!this.game.step(w).ok) break;
    this.extraHints = saved.hints | 0;
    if (typeof saved.input === "string" && /^[a-z]{0,5}$/.test(saved.input)) this.input = saved.input;
    if (saved.status === "revealed") this.game.reveal();
    this.recorded = !!saved.recorded;
    this._state = null;
  }

  save() {
    const s = this.state;
    const saves = loadSaves();
    saves[this.path] = { steps: s.steps, status: s.status, hints: this.hints, recorded: this.recorded, input: this.input, t: Date.now() };
    const keep = Object.entries(saves).sort((a, b) => b[1].t - a[1].t).slice(0, 40);
    localStorage.setItem(SAVES, JSON.stringify(Object.fromEntries(keep)));
  }

  get hints() {
    return this.state.hints + this.extraHints;
  }

  subtitle() {
    const s = this.state, w = this.want;
    if (w.kind === "daily") return `Daily #${w.number} | par ${s.par}`;
    if (w.kind === "numbered") return `Puzzle ${w.number} | ${difficultyName(w.difficulty)} | par ${s.par}`;
    return `Your puzzle | par ${s.par}`;
  }

  key(k, physical) {
    const s = this.state;
    if (k === "esc") return openMenu();
    if (s.status !== "playing") {
      if (k === "n" || k === "enter") this.next();
      else if (k === "s") openStats();
      return;
    }
    if (k !== "!") this.revealArmed = false;
    this.message = null;
    if (/^[a-z]$/.test(k)) {
      if (this.input.length < s.length) this.input += k;
      this.save();
    } else if (k === "back") {
      if (this.input) {
        this.input = this.input.slice(0, -1);
        this.save();
      }
      else if (this.game.undo()) {
        this.message = ["Took back a step", "info"];
        this.changed();
      }
    } else if (k === "enter") {
      const r = this.game.step(this.input);
      if (r.ok) {
        this.input = "";
        this.changed();
        if (r.status !== "playing") return this.finish();
      } else {
        this.message = [stepErrorText(r.error, this.input, s.steps[s.steps.length - 1]), "error"];
        this.draw();
        return shake(view);
      }
    } else if (k === "?") {
      const word = this.game.hint();
      this.message = word ? [`Try ${word.toUpperCase()}`, "info"] : ["No hint from here. Undo a step with Backspace", "info"];
      this.changed();
    } else if (k === "!") {
      if (!physical && !this.revealArmed) {
        this.revealArmed = true;
        this.message = ["Press ! again to reveal a shortest route", "info"];
      } else {
        this.game.reveal();
        this.changed();
        return this.finish();
      }
    }
    this.draw();
  }

  finish() {
    const s = this.state;
    if (!this.recorded && !this.replayingDaily) {
      saveStats(record(loadStats(), {
        solved: s.status === "solved", steps: s.steps.length - 1, par: s.par, hints: this.hints,
        daily: this.isTodaysDaily ? [this.today, previousDate(this.today)] : null,
      }));
    }
    this.recorded = true;
    this.save();
    this.draw();
  }

  next() {
    const p = prefs();
    const length = this.want.kind === "numbered" ? this.want.length : this.state.length;
    go(randomPath(length, this.want.kind === "numbered" ? this.want.difficulty : p.difficulty));
  }

  result() {
    const s = this.state, steps = s.steps.length - 1, par = s.par, h = this.hints;
    const note = h === 0 ? "" : h === 1 ? " with 1 hint" : ` with ${h} hints`;
    if (s.status === "revealed") return ["Revealed. Better luck next time!", "info"];
    if (steps < par) return [`Solved in ${steps} steps${note}. Under par!`, "success"];
    if (steps === par) return [`Solved in ${steps} steps${note}. Par!`, "success"];
    return [`Solved in ${steps} steps (par ${par})${note}`, "info"];
  }

  /** This puzzle's link (path is the canonical one) */
  link() {
    return location.origin + this.path;
  }

  /** A result to share: the puzzle, the score, the ladder as which letters matched the goal (no words), a link that challenges */
  shareLine() {
    const s = this.state, w = this.want;
    const steps = s.steps.length - 1, h = this.hints;
    const title = w.kind === "daily" ? `letterlift daily #${w.number}` : w.kind === "numbered" ? `letterlift puzzle ${w.number}` : "letterlift";
    const result = s.status === "solved"
      ? `${steps} steps (par ${s.par})${steps < s.par ? " under par!" : steps === s.par ? " ✓" : ""}${h ? `, ${h} hint${h > 1 ? "s" : ""}` : ""}`
      : "revealed";
    const grid = s.steps.slice().reverse().map((word) => [...word].map((c, i) => (c === s.goal[i] ? "🟩" : "⬛")).join("")).join("\n");
    const beat = s.status === "solved" ? `?beat=${steps + h}` : "";
    return `${title}: ${s.start.toUpperCase()} → ${s.goal.toUpperCase()}\n${result}\n${grid}\n${this.link()}${beat}`;
  }

  draw() {
    const s = this.state;
    const playing = s.status === "playing";
    const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
    let footer, actions = [], keysHint;
    if (playing) {
      footer = `Steps ${s.steps.length - 1} | par ${s.par}`;
      keysHint = fine ? "Enter: climb | Bksp: undo | ?: hint | !: reveal | Esc: menu" : null;
    } else {
      const solvedAtPar = s.status === "solved" && s.steps.length - 1 <= s.par;
      footer = solvedAtPar ? "" : `Shortest: ${s.route.map((w) => w.toUpperCase()).join(" > ")}`;
      actions = [
        el("button", { class: "btn go", onclick: () => this.next() }, "New puzzle"),
        el("button", { class: "btn primary", onclick: () => share(this.shareLine()) }, "Share"),
        el("button", { class: "btn", onclick: openStats }, "Stats"),
        this.isTodaysDaily ? null : el("button", { class: "btn", onclick: () => this.again() }, "Play again"),
      ].filter(Boolean);
      keysHint = fine ? "N: new puzzle | S: stats | Esc: menu" : null;
    }
    const message = playing ? this.message : this.message?.[1] === "error" ? null : this.result();
    const board = el("div", { class: "contents" });
    view.replaceChildren(board);
    drawBoard(board, { subtitle: this.subtitle(), goal: s.goal, steps: s.steps, input: this.input, playing, message, footer, actions, keysHint });
    if (playing) view.append(this.kbd);
  }

  again() {
    const saves = loadSaves();
    delete saves[this.path];
    localStorage.setItem(SAVES, JSON.stringify(saves));
    route();
  }
}

// Installing as an app. Only offered in the menu: the browser's own
// prompt where there is one (kept from popping up by itself), otherwise how
// to do it (iPhone and iPad have no prompt: Share → Add to Home Screen).
let installPrompt = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
});
addEventListener("appinstalled", () => {
  installPrompt = null;
  toast("Installed");
});

function installed() {
  return matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
}
function isIOS() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
}
/** "prompt", "ios", "other" (a phone or tablet: the browser's menu), or null (installed, or nothing to offer) */
function installMode() {
  if (installed()) return null;
  if (installPrompt) return "prompt";
  if (isIOS()) return "ios";
  if (matchMedia("(pointer: coarse)").matches) return "other";
  return null;
}

async function install() {
  const mode = installMode();
  if (mode === "prompt") {
    dialog.close();
    const e = installPrompt;
    installPrompt = null;
    await e.prompt();
    return;
  }
  openDialog(
    el("h2", {}, "Install letterlift"),
    mode === "ios"
      ? el("p", {}, "In Safari, tap the Share button (the square with an arrow), then ", el("b", {}, "Add to Home Screen"), ".")
      : el("p", {}, "Open your browser's menu and choose ", el("b", {}, "Install app"), " or ", el("b", {}, "Add to Home screen"), "."),
    el("p", { class: "small" }, "It opens full screen like an app, and solo puzzles work offline. Races need the internet."),
  );
}

// Dialogs
function openDialog(...children) {
  // Items left out (null, false) are skipped, as el() does: the DOM would show them as text
  dialogBody.replaceChildren(el("button", { class: "icon-btn close", "aria-label": "Close", onclick: () => dialog.close() }, "✕"), ...children.filter((c) => c != null && c !== false));
  if (!dialog.open) dialog.showModal();
}

function seg(name, options, value) {
  return el("div", { class: "seg", role: "radiogroup" }, options.map(([v, label]) =>
    el("label", {}, el("input", { type: "radio", name, value: String(v), checked: String(v) === String(value) }), label)));
}

function radio(name) {
  return Number(dialogBody.querySelector(`input[name=${name}]:checked`)?.value);
}

function enterSubmits(input, f) {
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      f();
    }
  });
  return input;
}

export function openMenu() {
  const p = prefs();
  const start = () => {
    const length = radio("length"), difficulty = radio("difficulty");
    setPrefs({ length, difficulty });
    go(randomPath(length, difficulty));
  };
  const number = enterSubmits(el("input", { type: "text", inputmode: "numeric", placeholder: "9930011", "aria-label": "Puzzle number", autocomplete: "off" }), () => playNumber());
  const playNumber = () => {
    const v = number.value.trim();
    if (decodeNumber(v)) go(`/p/${v}`);
    else toast(`${v || "That"} isn't a valid puzzle number`);
  };
  const from = el("input", { type: "text", maxlength: 5, placeholder: "cold", "aria-label": "From word", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  const to = enterSubmits(el("input", { type: "text", maxlength: 5, placeholder: "warm", "aria-label": "To word", autocomplete: "off", autocapitalize: "off", spellcheck: "false" }), () => playCustom());
  const playCustom = () => {
    const f = from.value.trim().toLowerCase(), t = to.value.trim().toLowerCase();
    try {
      ctx.engine.custom(f, t).free();
      go(`/c/${f}/${t}`);
    } catch (e) {
      toast(e.message);
    }
  };
  const code = enterSubmits(el("input", { type: "text", maxlength: 12, placeholder: "CODE", "aria-label": "Room code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false" }), () => join());
  const join = () => {
    const c = code.value.trim().toUpperCase();
    if (/^[A-Z0-9]{4,12}$/.test(c)) go(`/r/${c}`);
  };
  const noColor = el("input", { type: "checkbox", checked: settings.noColor, onchange: (e) => { settings.noColor = e.target.checked; ctx.controller?.draw?.(); } });
  openDialog(
    el("h2", {}, "letterlift"),
    ctx.controller instanceof Solo ? el("div", { class: "grid spaced-bottom" }, el("button", { class: "btn", onclick: () => share(`Try this letterlift puzzle: ${ctx.controller.state.start.toUpperCase()} → ${ctx.controller.state.goal.toUpperCase()} (par ${ctx.controller.state.par})\n${ctx.controller.link()}`) }, "Share this puzzle")) : null,
    el("div", { class: "grid" }, el("button", { class: "btn primary", onclick: () => go("/") }, `Today's daily #${dailyNumber()}`)),
    el("h3", {}, "New puzzle"),
    el("div", { class: "grid" }, seg("length", [[4, "4 letters"], [5, "5 letters"]], p.length), seg("difficulty", [[0, "Easy"], [1, "Medium"], [2, "Hard"]], p.difficulty)),
    el("div", { class: "grid spaced" },
      el("button", { class: "btn go", onclick: start }, "Play"),
      el("button", { class: "btn", onclick: () => createRace(radio("length"), radio("difficulty"), true) }, "Find an opponent"),
      el("button", { class: "btn", onclick: () => createRace(radio("length"), radio("difficulty")) }, "Race a friend")),
    el("h3", {}, "Puzzle number"),
    el("div", { class: "grid" }, number, el("button", { class: "btn", onclick: playNumber }, "Play")),
    el("h3", {}, "Your own puzzle"),
    el("div", { class: "grid" }, from, to, el("button", { class: "btn", onclick: playCustom }, "Play")),
    el("h3", {}, "Join a race"),
    el("div", { class: "grid" }, code, el("button", { class: "btn", onclick: join }, "Join")),
    el("h3", {}, "Settings"),
    el("label", {}, noColor, " No colour (", el("code", {}, "<X>"), " goal, ", el("code", {}, "[X]"), " match)"),
    "wakeLock" in navigator ? el("div", {}, el("label", {}, el("input", { type: "checkbox", checked: awake.enabled, onchange: (e) => { awake.enabled = e.target.checked; } }), " Keep the screen on while playing")) : null,
    installMode() ? el("div", { class: "grid spaced" }, el("button", { class: "btn", onclick: install }, "Install app")) : null,
    el("h3", {}, ""),
    el("div", { class: "grid" }, el("button", { class: "btn", onclick: openHelp }, "How to play"), el("button", { class: "btn", onclick: openAbout }, "About")),
  );
}

/** A room to invite a friend to, or (quick) one with a stranger waiting in it */
async function createRace(length, difficulty, quick = false) {
  setPrefs({ length, difficulty });
  try {
    const r = await fetch(quick ? "/api/quick" : "/api/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ length, difficulty }) });
    if (!r.ok) throw new Error(r.status === 429 ? "Too many rooms; try again in a minute" : `Couldn't create a room (${r.status})`);
    const { code } = await r.json();
    go(`/r/${code}`);
  } catch (e) {
    toast(e.message.includes("fetch") ? "You're offline" : e.message);
  }
}

export function openStats() {
  openDialog(el("h2", {}, "Statistics"), el("pre", {}, statLines(loadStats()).join("\n")),
    el("div", { class: "actions" }, el("button", { class: "btn", onclick: () => dialog.close() }, "Back")));
}

function openHelp() {
  openDialog(
    el("h2", {}, "How to play"),
    el("p", {}, "Climb from the start word to the goal, changing one letter per step. Every step has to be a real word: GLOW → FLOW → FLEW → FLEE → GLEE → GLUE → CLUE."),
    el("p", {}, "Par is the fewest steps possible. Letters that already match the goal turn green."),
    el("pre", {}, "a–z     type a letter\nEnter   add the word to your ladder\n⌫       delete a letter, or take back\n        your last step\n?       hint: the next word on a\n        shortest route\n!       reveal a shortest route\nEsc     menu"),
    el("p", { class: "small" }, "About 2,600 four-letter and 5,100 five-letter words are accepted. Puzzles start and end on common words, and par, hints and routes only go through familiar words. The daily puzzle is the same for everyone, by your local date. Race a friend: the same puzzle at the same time; fewest steps wins (each hint counts as a step), time breaks ties."),
  );
}

function openAbout() {
  openDialog(
    el("h2", {}, "About"),
    el("p", {}, "letterlift is a word-ladder puzzle by Pravin Paratey: ", el("a", { href: "https://github.com/pravin/letterlift", target: "_blank", rel: "noopener" }, "github.com/pravin/letterlift"), " (a terminal game). This site runs that game's own engine in your browser as WebAssembly, so puzzle numbers and the daily puzzle are the same as in the terminal."),
    el("p", {}, "Free software, GPL-3.0-or-later. Source: ", el("a", { href: "https://github.com/jgbrwn/letterlift-web", target: "_blank", rel: "noopener" }, "github.com/jgbrwn/letterlift-web"), ". Independent; not affiliated with the letterlift project."),
    el("p", { class: "small" }, "Word lists derived from SCOWL, Copyright 2000-2018 by Kevin Atkinson and others (", el("a", { href: "/SCOWL-Copyright.txt", target: "_blank" }, "notice"), "). No accounts, no cookies, no tracking: your statistics stay in this browser."),
  );
}

// Start
async function main() {
  applyColorMode();
  startAwake();
  drawTitle();
  document.getElementById("menu-btn").addEventListener("click", openMenu);
  document.getElementById("stats-btn").addEventListener("click", openStats);
  document.querySelector(".title").addEventListener("click", () => go("/"));
  addEventListener("popstate", route);
  try {
    ctx.engine = await loadEngine("/letterlift.wasm");
  } catch (e) {
    view.replaceChildren(el("p", { class: "loading" }, `Couldn't load the game: ${e.message}`));
    return;
  }
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js").catch(() => {});
  // Opening the site (or the installed app) at / goes back to the screen
  // left last, finished or not: a puzzle, or a race from the last half hour
  // that isn't over. After a daily, today's daily (a new day, a new one).
  if (location.pathname === "/") {
    const last = lastScreen();
    if (last?.path.startsWith("/r/")) {
      const { lastRace } = await import("./race.js");
      const race = lastRace(30 * 60_000);
      if (race && `/r/${race.code}` === last.path) return go(last.path, true);
      // The race is over: the latest solo puzzle instead
      const [path] = Object.entries(loadSaves()).sort((a, b) => b[1].t - a[1].t)[0] || [];
      if (path && !path.startsWith("/daily/")) return go(path, true);
    } else if (last && !last.path.startsWith("/daily/") && parsePath(last.path)) {
      return go(last.path, true);
    }
  }
  route();
}

main();
