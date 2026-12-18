// Drawing a board (as upstream's ui.rs draws the terminal) and the on-screen
// keyboard. The board is redrawn from state on every change.

export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

export const settings = {
  get noColor() { return localStorage.getItem("letterlift.nocolor") === "1"; },
  set noColor(v) { localStorage.setItem("letterlift.nocolor", v ? "1" : "0"); applyColorMode(); },
};

export function applyColorMode() {
  document.documentElement.classList.toggle("nocolor", settings.noColor);
  drawTitle();
}

// Tiles: blank, typed, goal, match, plain (ui.rs's TileStyle), plus hidden
// (an opponent's letter). Without colours, brackets as upstream: <X> goal, [X] match.
export function tile(ch, style) {
  const C = (ch || " ").toUpperCase();
  let text = C;
  if (settings.noColor) {
    text = style === "blank" ? " _ " : style === "goal" ? `<${C}>` : style === "match" ? `[${C}]` : style === "hidden" ? (ch ? "[■]" : " ■ ") : ` ${C} `;
  } else if (style === "hidden") text = "";
  return el("span", { class: `tile ${style}` }, text);
}

export function wordRow(word, goal, { label, cls } = {}) {
  const tiles = [...word].map((c, i) => tile(c, goal && c === goal[i] ? "match" : "plain"));
  return el("div", { class: `row ${cls || ""}`, "aria-label": word.toUpperCase() }, label ? el("span", { class: "label" }, label) : null, tiles);
}

export function drawTitle() {
  const h = document.querySelector(".title");
  if (!h) return;
  const pattern = ["match", "plain", "goal"];
  h.replaceChildren(...[..."letterlift"].map((c, i) => tile(c, settings.noColor ? "plain" : pattern[i % 3])));
}

/**
 * Draws a game into a container.
 * s: {subtitle, goal, steps (start first), input, playing, par, message: [text, kind], footer, keysHint, actions: [el], label}
 */
export function drawBoard(container, s) {
  const length = s.goal.length;
  const rows = [];
  if (s.playing) {
    const typed = [...s.input].map((c) => tile(c, "typed"));
    while (typed.length < length) typed.push(tile(" ", typed.length === s.input.length ? "blank cursor" : "blank"));
    rows.push(el("div", { class: "row input", "aria-label": `typing ${s.input.toUpperCase() || "nothing yet"}` }, typed));
  }
  for (let i = s.steps.length - 1; i >= 0; i--) {
    rows.push(wordRow(s.steps[i], s.goal, { label: i === 0 ? "start" : null }));
  }
  const ladder = el("div", { class: "ladder", role: "list", "aria-label": "your ladder, newest first" }, rows);
  const msg = s.message ? el("span", { class: s.message[1] || "info" }, s.message[0]) : "";
  const board = el("div", { class: "board" },
    el("div", { class: "subtitle" }, s.subtitle),
    el("div", { class: "row goal", "aria-label": `goal ${s.goal.toUpperCase()}` }, el("span", { class: "label" }, "goal"), [...s.goal].map((c) => tile(c, "goal"))),
    ladder,
    el("div", { class: "msg", role: "status", "aria-live": "polite" }, msg),
    el("div", { class: "footer" }, s.footer || ""),
    s.actions?.length ? el("div", { class: "actions" }, s.actions) : null,
    s.keysHint ? el("div", { class: "keys-hint" }, s.keysHint) : null,
    el("div", { class: "legend" }, "<X> goal   [X] matches the goal"),
  );
  container.replaceChildren(board);
  ladder.scrollTop = 0;
  return board;
}

export function shake(container) {
  const row = container.querySelector(".row.input");
  if (!row) return;
  row.classList.remove("shake");
  void row.offsetWidth;
  row.classList.add("shake");
}

/**
 * The on-screen keyboard. onKey receives "a"–"z", "enter", "back", "?", "!".
 * tools: which of "?" and "!" to show.
 */
export function keyboard(onKey, { tools = ["?", "!"], toolLabels = {} } = {}) {
  const key = (k, label, cls) => el("button", { type: "button", class: cls || "", "data-key": k, "aria-label": (label || k).replace("\n", " ") }, label || k.toUpperCase());
  const rows = ["qwertyuiop", "asdfghjkl", "zxcvbnm"].map((r) => [...r].map((c) => key(c)));
  rows[1].unshift(...(tools.includes("?") ? [key("?", toolLabels["?"] || "?\nhint", "tool")] : []));
  rows[1].push(...(tools.includes("!") ? [key("!", toolLabels["!"] || "!\nreveal", "tool")] : []));
  rows[2].unshift(key("enter", "ENTER", "wide"));
  rows[2].push(key("back", "⌫", "wide"));
  const k = el("div", { class: "kbd", role: "group", "aria-label": "keyboard" }, rows.map((r) => el("div", { class: "krow" }, r)));
  k.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-key]");
    if (b) onKey(b.dataset.key);
  });
  return k;
}

/** Physical keys, as upstream's: letters, Enter, Backspace/Delete, ?, !, Esc */
export function physicalKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  // Not while typing in a field or a dialog is open (Esc closes the dialog)
  if (e.target.closest?.("input, select, textarea, dialog") || document.querySelector("dialog[open]")) return null;
  if (e.key === "Enter") return "enter";
  if (e.key === "Backspace" || e.key === "Delete") return "back";
  if (e.key === "Escape") return "esc";
  if (e.key === "?" || e.key === "!") return e.key;
  if (/^[a-zA-Z]$/.test(e.key)) return e.key.toLowerCase();
  return null;
}

export function toast(text) {
  const t = el("div", { class: "toast", role: "status" }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), 1600);
}

export async function share(text) {
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      await navigator.share({ text });
      return;
    }
  } catch (e) {
    if (e.name === "AbortError") return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    prompt("Copy this:", text);
  }
}
