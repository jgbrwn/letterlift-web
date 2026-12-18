// Statistics, as upstream's stats.rs (the same fields as its stats.json), kept
// in this browser's localStorage.

const KEY = "letterlift.stats";

export function emptyStats() {
  return {
    played: 0, solved: 0, at_par: 0, extra_steps: 0, hints: 0,
    current_streak: 0, max_streak: 0,
    daily_last: null, daily_streak: 0, daily_max_streak: 0,
  };
}

export function loadStats() {
  try {
    return { ...emptyStats(), ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return emptyStats();
  }
}

export function saveStats(s) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

/** outcome: {solved, steps, par, hints, daily: [today, yesterday] | null} */
export function record(s, o) {
  s.played += 1;
  s.hints += o.hints;
  if (o.solved) {
    s.solved += 1;
    s.current_streak += 1;
    s.max_streak = Math.max(s.max_streak, s.current_streak);
    if (o.steps <= o.par) s.at_par += 1;
    s.extra_steps += Math.max(0, o.steps - o.par);
  } else {
    s.current_streak = 0;
  }
  if (o.daily) {
    const [today, yesterday] = o.daily;
    if (o.solved) {
      s.daily_streak = s.daily_last === yesterday ? s.daily_streak + 1 : 1;
      s.daily_max_streak = Math.max(s.daily_max_streak, s.daily_streak);
    } else {
      s.daily_streak = 0;
    }
    s.daily_last = today;
  }
  return s;
}

export function playedDailyOn(s, date) {
  return s.daily_last === date;
}

export function lines(s) {
  const rate = s.played ? (s.solved * 100) / s.played : 0;
  const over = s.solved ? s.extra_steps / s.solved : 0;
  return [
    `Puzzles played:     ${s.played}`,
    `Solved:             ${rate.toFixed(0)}%`,
    `Solved at par:      ${s.at_par}`,
    `Avg. over par:      ${over.toFixed(1)}`,
    `Hints used:         ${s.hints}`,
    `Current streak:     ${s.current_streak}`,
    `Best streak:        ${s.max_streak}`,
    "",
    `Daily streak:       ${s.daily_streak}`,
    `Best daily streak:  ${s.daily_max_streak}`,
  ];
}
