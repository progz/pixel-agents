/**
 * A sub-agent wears a character of its own: never its parent's while the cast
 * has another, unlike the ones already there, and the same one after a resync
 * or a reload.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { afterEach, test, vi } from 'vitest';

import { OfficeState } from '../src/office/engine/officeState.js';
import { chooseSubagentLook } from '../src/office/engine/subagentLook.js';
import type { Character, OfficeLayout } from '../src/office/types.js';
import { TileType } from '../src/office/types.js';

function office(): OfficeState {
  const layout: OfficeLayout = {
    version: 1,
    cols: 12,
    rows: 8,
    tiles: new Array<TileType>(12 * 8).fill(TileType.FLOOR_1),
    furniture: [],
  };
  const os = new OfficeState(layout);
  os.addAgent(1, 2, 0, undefined, true);
  return os;
}

const lookOf = (ch: Character) => ({ palette: ch.palette, repeat: ch.repeat });
const add = (os: OfficeState, toolId: string) => os.characters.get(os.addSubagent(1, toolId))!;

/** A tab's storage, which outlives the office a reload throws away. */
function stubSessionStorage(): void {
  const items = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  });
}

afterEach(() => vi.unstubAllGlobals());

test("a sub-agent never wears its parent's character, whatever its tool id", () => {
  for (let i = 0; i < 100; i++) {
    const look = chooseSubagentLook({
      toolId: `toolu_${i}`,
      paletteCount: 6,
      parentPalette: 2,
      worn: [{ palette: 2, repeat: 0 }],
    });
    assert.notEqual(look.palette, 2);
    assert.equal(look.repeat, 0);
  }
});

test('a cast of one: the sub-agent is its next repeat', () => {
  const look = chooseSubagentLook({
    toolId: 'toolu_1',
    paletteCount: 1,
    parentPalette: 0,
    worn: [{ palette: 0, repeat: 0 }],
  });
  assert.deepEqual(look, { palette: 0, repeat: 1 });
});

test('several at once all look different, and still do past the size of the cast', () => {
  const os = office();
  const looks = Array.from({ length: 8 }, (_, i) => lookOf(add(os, `toolu_${i}`)));
  assert.equal(new Set(looks.slice(0, 5).map((l) => l.palette)).size, 5, 'the five free ones');
  assert.equal(new Set(looks.map((l) => `${l.palette}:${l.repeat}`)).size, 8);
  assert.ok(looks.every((l) => l.palette !== 2));
});

test('two offices showing the same agents give a sub-agent the same look', () => {
  assert.deepEqual(lookOf(add(office(), 'toolu_x')), lookOf(add(office(), 'toolu_x')));
});

test('a resync gives a sub-agent its look back, whoever came meanwhile', () => {
  const os = office();
  const before = lookOf(add(os, 'live'));
  os.detachSubagentsForResync();
  os.addAgent(7, before.palette, 0, undefined, true);
  assert.deepEqual(lookOf(add(os, 'live')), before);
});

test('a reloaded page gives a sub-agent its look back, whoever came meanwhile', () => {
  stubSessionStorage();
  const before = lookOf(add(office(), 'live'));
  const reloaded = office();
  reloaded.addAgent(7, before.palette, 0, undefined, true);
  assert.deepEqual(lookOf(add(reloaded, 'live')), before);
});

test('a look the tab kept is forgotten with its sub-agent, and unreadable storage is ignored', () => {
  stubSessionStorage();
  const os = office();
  const { palette } = add(os, 'gone');
  os.removeSubagent(1, 'gone');
  os.addAgent(7, palette, 0, undefined, true);
  assert.notEqual(add(os, 'gone').palette, palette);

  vi.stubGlobal('sessionStorage', { getItem: () => '[null, 3, "x"', setItem: () => undefined });
  assert.ok(add(office(), 'other').palette >= 0);
  vi.stubGlobal('sessionStorage', { getItem: () => '[null, 3]', setItem: () => undefined });
  assert.ok(add(office(), 'other').palette >= 0);
});

test("an agent's new look leaves its sub-agents alone; its Worktree is still theirs", () => {
  const os = office();
  const sub = add(os, 'live');
  const before = lookOf(sub);
  os.setAgentLook(1, 4, 1);
  assert.deepEqual(lookOf(os.characters.get(1)!), { palette: 4, repeat: 1 });
  assert.deepEqual(lookOf(sub), before);

  const worktree = { name: 'w', path: '/w', branch: 'b' };
  os.setAgentWorktree(1, worktree);
  assert.deepEqual(sub.worktree, worktree);
});
