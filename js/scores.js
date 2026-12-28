// scores.js — run records: names, titles, the high-score list (b59.47).
// Pure and headless-safe: no DOM, no localStorage. main.js owns storage and
// the ceremony; smoke pins the rules here.
//
// The player's design (b59.47): at the end of a run you name the run
// (letters only, max 12); the name + score + depth go to a top-5 list on
// the title screen. CLEARING depth 10 / 15 / 20 ("all") earns a TITLE —
// "clearing" depth N means passing its portal, i.e. being on depth N+1 —
// and the first time a run earns a title higher than anything earned
// before, the title ceremony plays (a higher title re-earns nothing;
// one run crossing several thresholds only ever claims the highest).

// Highest first — indexOf is the rank (0 = the summit).
export const TITLES = [
  { id: 'reaper', name: 'Depths Reaper', clear: 20 },
  { id: 'master', name: 'Depths Master', clear: 15 },
  { id: 'dweller', name: 'Depths Dweller', clear: 10 },
];

// Being ON depth N means N-1 worlds are behind you (the portal is the beat).
export const cleared = (depth) => Math.max(0, (Number(depth) || 1) - 1);

// The highest title this run EARNED (by how deep it got), or null.
export function titleForDepth(depth) {
  const c = cleared(depth);
  return TITLES.find((t) => c >= t.clear) || null;
}

// earned: { dweller: 1, master: 1, ... } — the highest title owned so far.
export function highestTitle(earned) {
  return TITLES.find((t) => earned && earned[t.id]) || null;
}

// First-time-only: the ceremony plays only when the run's title is HIGHER
// than the highest title already earned (or is the first title at all).
export function newTitle(earned, runTitle) {
  if (!runTitle) return null;
  const best = highestTitle(earned);
  if (!best) return runTitle;
  return TITLES.indexOf(runTitle) < TITLES.indexOf(best) ? runTitle : null;
}

// Letters only (A–Z, case kept), max 12 — the player's input rule.
export function sanitizeName(s) {
  return String(s == null ? '' : s).replace(/[^A-Za-z]/g, '').slice(0, 12);
}

export const MAX_SCORES = 5;

// Top-N by score (a new run either lands on the list or drops the tail).
export function insertScore(list, entry, limit = MAX_SCORES) {
  return list.concat([entry]).sort((a, b) => b.score - a.score).slice(0, limit);
}
