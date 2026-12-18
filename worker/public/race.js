// Racing a friend in a room (/r/<code>): the same puzzle at the same time.
// The server (worker/src/room.ts) referees; this page keeps its own copy of
// your game for instant feedback and follows the server's. Your opponent's
// ladder shows only which letters match the goal, until the race is over.
//
// A reload, another tab's focus or a dropped network rejoins the room as the
// same player (a token per room, kept in localStorage) with your ladder as
// the server has it.

import { stepErrorText, difficultyName } from "./engine.js";
import { el, drawBoard, keyboard, physicalKey, shake, share, tile, wordRow } from "./ui.js";
import { ctx, go, prefs, setPrefs, openMenu, rememberScreen } from "./app.js";
import { awake } from "./awake.js";

const ROOMS = "letterlift.rooms"; // code → {token, phase, t}

function rooms() {
  try {
    return JSON.parse(localStorage.getItem(ROOMS) || "{}") || {};
  } catch {
    return {};
  }
}
function remember(code, patch) {
  const all = rooms();
  all[code] = { ...all[code], ...patch, t: Date.now() };
  const keep = Object.entries(all).sort((a, b) => b[1].t - a[1].t).slice(0, 20);
  localStorage.setItem(ROOMS, JSON.stringify(Object.fromEntries(keep)));
}

/** The latest room this browser was racing in, if it may still be on */
export function lastRace(maxAgeMs) {
  const [code, r] = Object.entries(rooms()).sort((a, b) => b[1].t - a[1].t)[0] || [];
  return code && r.phase !== "done" && Date.now() - r.t < maxAgeMs ? { code, t: r.t } : null;
}

const fmt = (ms) => (ms == null ? "" : `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`);

export function startRace(view, code) {
  return new Race(view, code);
}

class Race {
  constructor(view, code) {
    this.view = view;
    this.code = code;
    rememberScreen(`/r/${code}`);
    this.room = null;
    this.slot = null;
    this.offset = 0;
    this.game = null; // {round, game}
    this.input = "";
    this.message = null;
    this.giveUpArmed = false;
    this.stopped = false;
    this.backoff = 500;
    this.status = "Connecting…";
    this.kbd = keyboard((k) => this.key(k, false), { tools: ["?", "!"], toolLabels: { "!": "!\ngive up" } });
    this.onKeyDown = (e) => {
      const k = physicalKey(e);
      if (!k) return;
      e.preventDefault();
      this.key(k, true);
    };
    this.onWake = () => {
      if (document.visibilityState === "visible" && (!this.ws || this.ws.readyState > 1)) this.connect(true);
    };
    document.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("visibilitychange", this.onWake);
    addEventListener("online", this.onWake);
    addEventListener("focus", this.onWake);
    this.ticker = setInterval(() => this.tick(), 250);
    this.pinger = setInterval(() => this.send({ t: "ping" }), 25_000);
    this.draw();
    this.connect();
  }

  stop() {
    this.stopped = true;
    awake.hold(false);
    clearInterval(this.ticker);
    clearInterval(this.pinger);
    clearTimeout(this.retry);
    document.removeEventListener("keydown", this.onKeyDown);
    document.removeEventListener("visibilitychange", this.onWake);
    removeEventListener("online", this.onWake);
    removeEventListener("focus", this.onWake);
    this.ws?.close(1000);
    this.game?.game.free();
  }

  connect(now = false) {
    if (this.stopped) return;
    clearTimeout(this.retry);
    if (this.ws && this.ws.readyState <= 1) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/api/rooms/${this.code}/ws`);
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.backoff = 500;
      const saved = rooms()[this.code];
      this.send({ t: "join", token: saved?.token, name: prefs().name || undefined });
    };
    ws.onmessage = (e) => this.receive(JSON.parse(e.data));
    ws.onclose = async (e) => {
      if (this.ws !== ws || this.stopped) return;
      if (e.code === 4000) return this.gone("This race is open in another tab or window.", "Play here");
      if (e.code === 4404 || e.code === 4410) return this.gone("This room has closed.");
      if (!opened) {
        // A refused upgrade looks like any failure: ask whether the room exists
        const r = await fetch(`/api/rooms/${this.code}`).catch(() => null);
        if (r?.status === 404) return this.gone(`There's no room ${this.code} (rooms close after two hours unused).`);
      }
      this.status = navigator.onLine ? "Reconnecting…" : "Offline: waiting for the network…";
      this.draw();
      this.retry = setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 8000);
    };
  }

  gone(text, retryLabel) {
    this.status = null;
    if (retryLabel) this.stopped = false;
    remember(this.code, { phase: "done" });
    this.view.replaceChildren(el("div", { class: "lobby" }, el("p", {}, text),
      el("div", { class: "actions" },
        retryLabel ? el("button", { class: "btn primary", onclick: () => this.connect(true) }, retryLabel) : null,
        el("button", { class: "btn", onclick: () => go("/") }, "Today's daily"),
        el("button", { class: "btn", onclick: openMenu }, "Menu"))));
  }

  send(o) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o));
  }

  receive(m) {
    if (m.t === "welcome") {
      this.slot = m.slot;
      this.status = null;
      remember(this.code, { token: m.token });
    } else if (m.t === "room") {
      this.room = m;
      this.offset = m.now - Date.now();
      remember(this.code, { phase: m.phase });
      awake.hold(m.phase !== "done");
      this.sync();
    } else if (m.t === "rejected") {
      this.message = [stepErrorText(m.error, m.word || "", this.current()), "error"];
    } else if (m.t === "hint") {
      this.message = m.word ? [`Try ${m.word.toUpperCase()}`, "info"] : ["No hint from here. Undo a step with Backspace", "info"];
    } else if (m.t === "error") {
      // Turned away before joining (a full room)
      if (this.slot == null) {
        this.stopped = true;
        this.ws.close(1000);
        return this.gone(m.message);
      }
      this.message = [m.message, "error"];
    } else if (m.t === "pong") {
      this.offset = m.now - Date.now();
      return;
    }
    this.draw();
  }

  me() {
    return this.room?.players[this.slot];
  }
  opponent() {
    return this.room?.players.find((_, i) => i !== this.slot);
  }
  current() {
    const s = this.game?.game.state();
    return s ? s.steps[s.steps.length - 1] : "";
  }

  /** Keeps the local game the same as the server's ladder */
  sync() {
    const r = this.room, me = this.me();
    if (!r.puzzle || !me) return;
    if (!this.game || this.game.round !== r.round) {
      this.game?.game.free();
      this.game = { round: r.round, game: ctx.engine.generate(r.puzzle.length, r.puzzle.difficulty, r.puzzle.seed) };
      this.input = "";
    }
    const local = this.game.game.state().steps.slice(1);
    if (local.join() !== me.steps.join()) {
      this.game.game.free();
      this.game.game = ctx.engine.generate(r.puzzle.length, r.puzzle.difficulty, r.puzzle.seed);
      for (const w of me.steps) this.game.game.step(w);
    }
  }

  serverNow() {
    return Date.now() + this.offset;
  }

  started() {
    return this.room?.phase === "racing" && this.serverNow() >= this.room.startAt;
  }

  tick() {
    const r = this.room;
    if (!r || r.phase !== "racing") return;
    const left = r.startAt - this.serverNow();
    if (left > -300) this.draw(); // the countdown
    else if (this.me()?.status === "playing") {
      const t = this.view.querySelector(".clock");
      if (t) t.textContent = fmt(-left);
    }
  }

  key(k, physical) {
    if (k === "esc") return openMenu();
    const r = this.room, me = this.me();
    if (!r || !me) return;
    if (r.phase === "done") {
      if (k === "enter" || k === "n") this.send({ t: "rematch" });
      return;
    }
    if (r.phase !== "racing" || !this.started() || me.status !== "playing") return;
    if (k !== "!") this.giveUpArmed = false;
    this.message = null;
    const g = this.game.game;
    if (/^[a-z]$/.test(k)) {
      if (this.input.length < r.puzzle.length) this.input += k;
    } else if (k === "back") {
      if (this.input) this.input = this.input.slice(0, -1);
      else if (g.undo()) {
        this.send({ t: "undo" });
        me.steps.pop();
        me.count = me.steps.length;
        this.message = ["Took back a step", "info"];
      }
    } else if (k === "enter") {
      const res = g.step(this.input);
      if (!res.ok) {
        this.message = [stepErrorText(res.error, this.input, this.current()), "error"];
        this.draw();
        return shake(this.view);
      }
      this.send({ t: "step", word: this.input });
      me.steps.push(this.input);
      me.count = me.steps.length;
      this.input = "";
    } else if (k === "?") {
      this.send({ t: "hint" });
    } else if (k === "!") {
      if (!this.giveUpArmed) {
        this.giveUpArmed = true;
        this.message = ["Press ! again to give up this race", "info"];
      } else {
        this.send({ t: "giveup" });
      }
    }
    this.draw();
  }

  draw() {
    if (this.stopped) return;
    const r = this.room;
    if (!r || this.slot == null) {
      this.view.replaceChildren(el("div", { class: "lobby" }, el("p", {}, this.status || "Connecting…")));
      return;
    }
    if (r.phase === "lobby") return this.drawLobby();
    if (r.phase === "done") return this.drawResults();
    const left = r.startAt - this.serverNow();
    if (left > 0) {
      this.view.replaceChildren(el("div", { class: "lobby" },
        el("p", {}, `Puzzle ${r.puzzle.number} | ${difficultyName(r.puzzle.difficulty)} | par ${r.puzzle.par}`),
        el("div", { class: "countdown", role: "timer" }, String(Math.ceil(left / 1000)))));
      return;
    }
    this.drawRace();
  }

  banner() {
    return this.status ? el("div", { class: "keys-hint" }, this.status) : null;
  }

  drawLobby() {
    const r = this.room, me = this.me(), opp = this.opponent();
    const link = `${location.origin}/r/${r.code}`;
    const name = el("input", { type: "text", maxlength: 20, value: me.name, "aria-label": "Your name", autocomplete: "nickname" });
    name.addEventListener("change", () => {
      setPrefs({ name: name.value.trim() });
      this.send({ t: "name", name: name.value });
    });
    const seg = (key, opts) => el("div", { class: "seg-inline actions" }, opts.map(([v, label]) =>
      el("button", { class: `btn ${r.settings[key] === v ? "primary" : ""}`, onclick: () => this.send({ t: "settings", settings: { ...r.settings, [key]: v } }) }, label)));
    const who = (p, i) => el("div", {}, `${p.connected ? "●" : "○"} ${p.name}${i === this.slot ? " (you)" : ""}${p.ready ? " ✓ ready" : ""}`);
    if (r.quick) {
      this.view.replaceChildren(el("div", { class: "lobby" },
        this.banner(),
        el("p", { class: "thinking" }, `Looking for an opponent (${r.settings.length} letters, ${difficultyName(r.settings.difficulty)})…`),
        el("p", { class: "keys-hint" }, "The race starts as soon as someone joins. Keep this page open."),
        el("div", {}, el("label", {}, "Your name ", name)),
        el("p", {}, "Or invite a friend to this room:"),
        el("div", { class: "code" }, r.code),
        el("div", { class: "actions" },
          el("button", { class: "btn primary", onclick: () => share(`Race me at letterlift: ${link}`) }, "Share link"),
          el("button", { class: "btn", onclick: () => go("/") }, "Cancel")),
      ));
      return;
    }
    this.view.replaceChildren(el("div", { class: "lobby" },
      this.banner(),
      el("div", {}, "Race room"),
      el("div", { class: "code" }, r.code),
      el("div", { class: "actions" }, el("button", { class: "btn primary", onclick: () => share(`Race me at letterlift: ${link}`) }, "Invite a friend (share link)")),
      el("div", { class: "players" }, r.players.map(who), opp ? null : el("div", { class: "thinking" }, "○ waiting for a friend to join…")),
      el("div", {}, el("label", {}, "Your name ", name)),
      seg("length", [[4, "4 letters"], [5, "5 letters"]]),
      seg("difficulty", [[0, "Easy"], [1, "Medium"], [2, "Hard"]]),
      el("div", { class: "actions" }, el("button", { class: `btn ${me.ready ? "" : "go"}`, disabled: !opp, onclick: () => this.send({ t: "ready", ready: !me.ready }) }, me.ready ? "Not ready" : "Ready")),
      el("p", { class: "keys-hint" }, "Same puzzle, same time. Fewest steps wins (each hint counts as a step); time breaks ties. You see only which of your friend's letters match the goal until the end."),
    ));
  }

  drawRace() {
    const r = this.room, me = this.me(), opp = this.opponent(), s = this.game.game.state();
    const playing = me.status === "playing";
    const mine = el("div", { class: "mine" });
    const board = el("div", { class: "contents" });
    let footer = `Steps ${me.count} | par ${r.puzzle.par}${me.hints ? ` | hints ${me.hints}` : ""}`;
    const actions = [];
    let message = this.message;
    if (!playing) {
      message = me.status === "solved" ? [`Solved in ${me.count} steps${me.hints ? ` + ${me.hints} hints` : ""}, ${fmt(me.ms)}`, "success"] : ["You gave up", "info"];
      footer = `Waiting for ${opp?.name || "your opponent"}…`;
      if (opp && !opp.connected) {
        footer = `${opp.name} has left.`;
        actions.push(el("button", { class: "btn primary", onclick: () => this.send({ t: "end" }) }, "End the race"));
      }
    }
    mine.append(board);
    drawBoard(board, {
      subtitle: el("span", {}, `Race ${r.code} | par ${r.puzzle.par} | `, el("span", { class: "clock" }, fmt(this.serverNow() - r.startAt))),
      goal: s.goal, steps: s.steps, input: this.input, playing, message, footer, actions,
      keysHint: matchMedia("(hover: hover) and (pointer: fine)").matches && playing ? "Enter: climb | Bksp: undo | ?: hint | !: give up" : null,
    });
    if (playing) mine.append(this.kbd);
    const children = [this.banner(), mine, this.opponentPanel()].filter(Boolean);
    this.view.replaceChildren(el("div", { class: "race" }, children));
  }

  opponentPanel() {
    const r = this.room, o = this.opponent();
    if (!o) return el("div", { class: "opp" }, el("div", { class: "info" }, "No opponent"));
    const status = o.status === "solved" ? `solved, ${fmt(o.ms)}` : o.status === "gaveup" ? "gave up" : o.connected ? "climbing…" : "disconnected";
    const rows = [];
    if (o.status === "playing") rows.push(el("div", { class: "row thinking" }, Array.from({ length: r.puzzle.length }, () => tile("", "hidden"))));
    for (let i = o.masks.length - 1; i >= 0; i--) {
      rows.push(el("div", { class: "row" }, o.masks[i].map((m) => (m ? tile(" ", "match") : tile("■", "hidden")))));
    }
    const latest = o.masks[o.masks.length - 1] || [];
    return el("div", { class: "opp", "aria-label": `${o.name}: ${o.count} steps, ${status}` },
      el("div", { class: "name" }, `${o.connected ? "●" : "○"} ${o.name}`),
      el("div", { class: "info" }, `${o.count} steps${o.hints ? ` · ${o.hints} hints` : ""} · ${status}`),
      el("div", { class: "now" }, latest.map((m) => (m ? tile(" ", "match") : tile("■", "hidden")))),
      el("div", { class: "ladder" }, rows));
  }

  drawResults() {
    const r = this.room, me = this.me();
    const winner = r.winner;
    const head = winner == null ? "No winner" : winner === this.slot ? "You win!" : `${r.players[winner].name} wins`;
    const col = (p, i) => {
      const words = [r.puzzle.start, ...(p.steps || [])];
      const rows = words.slice().reverse().map((w) => wordRow(w, r.puzzle.goal));
      const what = p.status === "solved" ? `${p.count} steps${p.hints ? ` + ${p.hints} hints` : ""}, ${fmt(p.ms)}` : "gave up";
      return el("div", { class: "col" }, el("h3", {}, `${i === winner ? "🏆 " : ""}${p.name}${i === this.slot ? " (you)" : ""}`), el("div", { class: "keys-hint" }, what), rows);
    };
    const opp = this.opponent();
    const shareText = `letterlift race: ${r.puzzle.start.toUpperCase()} -> ${r.puzzle.goal.toUpperCase()} (par ${r.puzzle.par}). ${head.replace("You win!", `${me.name} wins`)}\nPlay the puzzle: ${location.origin}/p/${r.puzzle.number}`;
    this.view.replaceChildren(el("div", { class: "board" },
      this.banner(),
      el("div", { class: "subtitle" }, `Puzzle ${r.puzzle.number} | ${difficultyName(r.puzzle.difficulty)} | par ${r.puzzle.par}`),
      el("div", { class: "msg" }, el("span", { class: winner === this.slot ? "success" : "info" }, head)),
      el("div", { class: "row goal" }, el("span", { class: "label" }, "goal"), [...r.puzzle.goal].map((c) => tile(c, "goal"))),
      el("div", { class: "results" }, r.players.map(col)),
      el("div", { class: "footer" }, `Shortest: ${r.route.map((w) => w.toUpperCase()).join(" > ")}`),
      el("div", { class: "actions" },
        el("button", { class: "btn go", disabled: me.rematch, onclick: () => this.send({ t: "rematch" }) }, me.rematch ? `Waiting for ${opp?.name || "opponent"}…` : opp?.rematch ? "Rematch (they're in!)" : "Rematch"),
        el("button", { class: "btn primary", onclick: () => share(shareText) }, "Share"),
        el("button", { class: "btn", onclick: () => go("/") }, "Play solo")),
    ));
  }
}

