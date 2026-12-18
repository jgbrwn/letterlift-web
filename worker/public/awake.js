// Keeps the screen on while letterlift is in front (the Screen Wake Lock
// API: Chrome, Android, Safari and home-screen apps on iPhone). The browser
// drops the lock whenever the page is hidden; it's taken again on return.
// After IDLE_MS without a key or tap the screen may sleep, unless held
// (a race: the lobby, the countdown, the race).

const IDLE_MS = 5 * 60_000;
const KEY = "letterlift.awake";

let lock = null;
let lastActive = Date.now();
let held = false;
let timer = null;

export const awake = {
  get enabled() { return localStorage.getItem(KEY) !== "0"; },
  set enabled(v) {
    localStorage.setItem(KEY, v ? "1" : "0");
    update();
  },
  /** Keep the screen on regardless of idleness (races) */
  hold(v) {
    held = !!v;
    update();
  },
};

function wanted() {
  return awake.enabled && document.visibilityState === "visible" && (held || Date.now() - lastActive < IDLE_MS);
}

async function update() {
  clearTimeout(timer);
  if (!("wakeLock" in navigator)) return;
  if (wanted()) {
    if (!lock) {
      try {
        lock = await navigator.wakeLock.request("screen");
        lock.addEventListener("release", () => { lock = null; });
      } catch {
        lock = null; // refused (battery saver, not allowed): the screen just sleeps as usual
      }
    }
    if (!held) timer = setTimeout(update, IDLE_MS - (Date.now() - lastActive) + 50);
  } else if (lock) {
    const l = lock;
    lock = null;
    l.release().catch(() => {});
  }
}

export function startAwake() {
  const active = () => {
    const wasIdle = Date.now() - lastActive >= IDLE_MS;
    lastActive = Date.now();
    if (wasIdle || !lock) update();
  };
  for (const ev of ["keydown", "pointerdown"]) addEventListener(ev, active, { passive: true, capture: true });
  document.addEventListener("visibilitychange", update);
  update();
}
