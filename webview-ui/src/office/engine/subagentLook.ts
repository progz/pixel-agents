/**
 * A sub-agent's look: a character of its own, unlike its parent's. The server
 * knows nothing of it (a sub-agent has no session), so each office works it out
 * from the spawn's tool id, which every office and every reload hears alike.
 */

import type { Look, WornLook } from '../../../../core/src/paletteUtils.js';
import { repeatFor } from '../../../../core/src/paletteUtils.js';
import { SUBAGENT_LOOKS_KEY, SUBAGENT_LOOKS_MAX } from '../../constants.js';

/** FNV-1a: spreads tool ids that differ by a few characters over the cast. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * The look of the sub-agent spawned by `toolId`: going round the cast from the
 * character its id points at, the first one with the fewest copies in the
 * office, never its parent's while the cast has another. The same office gives
 * the same answer. A character already worn is worn as its next repeat.
 */
export function chooseSubagentLook(request: {
  toolId: string;
  paletteCount: number;
  parentPalette: number | undefined;
  worn: readonly WornLook[];
}): Look {
  const { toolId, paletteCount, parentPalette, worn } = request;
  const start = hash(toolId) % paletteCount;
  let palette = start;
  let fewest = Infinity;
  for (let i = 0; i < paletteCount; i++) {
    const candidate = (start + i) % paletteCount;
    if (candidate === parentPalette && paletteCount > 1) continue;
    const copies = worn.filter((look) => look.palette === candidate).length;
    if (copies < fewest) {
      palette = candidate;
      fewest = copies;
    }
  }
  return { palette, repeat: repeatFor(palette, worn) };
}

// ── Kept over a reload ───────────────────────────────────────
// Who else is in the office may have changed by the time a reloaded page
// re-creates a sub-agent, so the look it was given is kept with the tab.

const isIndex = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

function readLooks(): Array<[string, Look]> {
  try {
    const raw = JSON.parse(sessionStorage.getItem(SUBAGENT_LOOKS_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? (raw as Array<[string, Look]>) : [];
  } catch {
    return []; // no storage here (Node, a locked-down browser), or not ours
  }
}

function writeLooks(looks: Array<[string, Look]>): void {
  try {
    sessionStorage.setItem(SUBAGENT_LOOKS_KEY, JSON.stringify(looks.slice(-SUBAGENT_LOOKS_MAX)));
  } catch {
    // Only the look after a reload is at stake.
  }
}

/** The look this tab gave the sub-agent of `toolId`, if it is still in the cast. */
export function rememberedSubagentLook(toolId: string, paletteCount: number): Look | null {
  const look = readLooks().find((entry) => Array.isArray(entry) && entry[0] === toolId)?.[1];
  if (!look || !isIndex(look.palette) || !isIndex(look.repeat)) return null;
  return look.palette < paletteCount ? { palette: look.palette, repeat: look.repeat } : null;
}

export function rememberSubagentLook(toolId: string, look: Look): void {
  writeLooks([...readLooks().filter((entry) => entry?.[0] !== toolId), [toolId, look]]);
}

export function forgetSubagentLook(toolId: string): void {
  const looks = readLooks();
  const kept = looks.filter((entry) => entry?.[0] !== toolId);
  if (kept.length !== looks.length) writeLooks(kept);
}
