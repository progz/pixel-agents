/**
 * Conversation rooms, the server's half (server/src/rooms): which conversations
 * have a room, when the layout is written, and what offices are told. Over a
 * real store, FileStateAdapter and layout file under the test's own home.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CatalogSource } from '../../core/src/layout/index.js';
import type { ConversationRooms as RoomsFacts } from '../../core/src/messages.js';
import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { loadFurnitureAssets } from '../src/assetLoader.js';
import { ROOM_BATCH_MAX_MS, ROOM_RETIRE_DELAY_MS } from '../src/constants.js';
import { FileStateAdapter } from '../src/fileStateAdapter.js';
import { readLayoutFromFile, writeLayoutToFile } from '../src/layoutPersistence.js';
import { ConversationRooms, forViewOnly } from '../src/rooms/conversationRooms.js';
import { clearTestHome } from './helpers/removeTempDir.js';

const ASSETS_ROOT = path.resolve(__dirname, '../../webview-ui/public');
const DRAWN = JSON.parse(
  fs.readFileSync(path.join(ASSETS_ROOT, 'assets', 'default-layout-1.json'), 'utf-8'),
) as Record<string, unknown>;
const home = () => path.join(os.homedir(), '.pixel-agents');

let catalog: CatalogSource[];
let store: AgentStateStore;
let rooms: ConversationRooms;
let sent: Array<Record<string, unknown>>;
const running: ConversationRooms[] = [];

beforeAll(async () => {
  catalog = (await loadFurnitureAssets(ASSETS_ROOT))!.catalog;
});

/** A server on this home: its store, and its rooms. */
function boot(): void {
  store = new AgentStateStore();
  store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
  sent = [];
  store.on('broadcast', (m) => sent.push(m));
  rooms = new ConversationRooms({
    store,
    provider: {
      subagentToolNames: new Set(['Agent']),
      conversationTitle: () => 'Fix the bug',
    },
    places: { layout: () => readLayoutFromFile(), catalog: () => catalog },
  });
  running.push(rooms);
}

beforeEach(() => {
  clearTestHome('.pixel-agents');
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  writeLayoutToFile(DRAWN);
  boot();
});

afterEach(() => {
  for (const r of running.splice(0)) r.dispose();
  vi.useRealTimers();
});

function addAgent(id: number, extra: Partial<Parameters<typeof createAgentState>[0]> = {}): void {
  const jsonlFile = path.join(os.homedir(), `s${id}.jsonl`);
  fs.writeFileSync(jsonlFile, '{}\n');
  store.set(
    id,
    createAgentState({
      id,
      sessionId: `session-${id}`,
      isExternal: false,
      projectDir: '/p',
      jsonlFile,
      directoryName: 'app',
      ...extra,
    }),
  );
}

/** Agent `id` starts Sub-agents named by these tool ids. */
function spawn(id: number, ...toolIds: string[]): void {
  for (const toolId of toolIds) {
    store.get(id)!.activeToolNames.set(toolId, 'Agent');
    store.broadcast({ type: 'agentToolStart', id, toolId, toolName: 'Agent', status: 'Subtask' });
  }
}
const finish = (id: number, ...toolIds: string[]) => {
  for (const toolId of toolIds) store.get(id)!.activeToolNames.delete(toolId);
  store.setAgentStatus(id, { active: false, awaitingInput: false });
};
const names = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `t${from + i}`);

const settle = () => vi.advanceTimersByTime(ROOM_BATCH_MAX_MS + 10);
const layouts = () => sent.filter((m) => m.type === 'layoutLoaded');
const written = () => layouts().filter((m) => m.buildout);
const facts = (): RoomsFacts => rooms.snapshot(true);
const areas = () => (readLayoutFromFile()!.areas as Array<{ label: string }>).map((a) => a.label);
const posts = (label: string) => {
  const record = JSON.parse(
    fs.readFileSync(path.join(home(), 'conversation-rooms.json'), 'utf-8'),
  ) as { state: { rooms: Array<{ label: string; posts: number }> } };
  return record.state.rooms.find((r) => r.label === label)?.posts;
};

describe('conversation rooms on the server', () => {
  it('does nothing while the setting is off', () => {
    addAgent(1);
    spawn(1, ...names(8));
    settle();
    expect(readLayoutFromFile()).toEqual(DRAWN);
    expect(layouts()).toEqual([]);
    expect(facts()).toEqual({ active: false, rooms: [] });
    expect(fs.existsSync(path.join(home(), 'conversation-rooms.json'))).toBe(false);
  });

  it('switched on, gives the conversations already open a room, after a copy of the layout', () => {
    addAgent(1);
    addAgent(2);
    rooms.setEnabled(true);
    expect(areas()).toEqual(['Studio', 'Lounge', 'Meeting room', 'app 1', 'app 2']);
    expect(
      JSON.parse(fs.readFileSync(path.join(home(), 'layout.before-rooms.json'), 'utf-8')),
    ).toMatchObject({ tiles: DRAWN.tiles, furniture: DRAWN.furniture });
    // Built by the office: no agent goes to do it.
    expect(written()).toHaveLength(1);
    expect(written()[0].buildout).toMatchObject({ agentId: 0 });
    rooms.setEnabled(false);
    expect(readLayoutFromFile()).toMatchObject({
      tiles: DRAWN.tiles,
      furniture: DRAWN.furniture,
      areas: DRAWN.areas,
      cols: DRAWN.cols,
      rows: DRAWN.rows,
    });
    expect(facts().active).toBe(false);
  });

  it('builds a room before the office hears of its agent', () => {
    rooms.setEnabled(true);
    const heard: string[] = [];
    store.on('agentAdded', (id) => heard.push(`agent ${id}: ${facts().rooms.length} room(s)`));
    addAgent(1);
    expect(heard).toEqual(['agent 1: 1 room(s)']);
    expect(facts().rooms[0]).toMatchObject({ agentId: 1, area: 'app 1', canGrow: true });
  });

  it('seats four Sub-agents without a change, eight with one', () => {
    rooms.setEnabled(true);
    addAgent(1);
    sent.length = 0;
    spawn(1, ...names(4));
    settle();
    expect(written()).toHaveLength(0);
    spawn(1, ...names(4, 4));
    settle();
    expect(written()).toHaveLength(1);
    expect(posts('app 1')).toBe(9);
    finish(1, ...names(8));
    settle();
    spawn(1, ...names(8, 20));
    settle();
    expect(written()).toHaveLength(1);
  });

  it('stops at fifteen posts for seventeen Sub-agents', () => {
    rooms.setEnabled(true);
    addAgent(1);
    spawn(1, ...names(17));
    settle();
    expect(posts('app 1')).toBe(15);
    expect(facts().rooms[0].canGrow).toBe(false);
  });

  it('counts Teammates in their Lead’s room, and gives them none', () => {
    rooms.setEnabled(true);
    addAgent(1);
    for (let id = 2; id <= 8; id++) addAgent(id, { leadAgentId: 1 });
    settle();
    expect(facts().rooms.map((r) => r.agentId)).toEqual([1]);
    expect(posts('app 1')).toBe(9);
    // One adopted as an agent of its own, then found to be a Teammate.
    addAgent(9);
    expect(facts().rooms).toHaveLength(2);
    store.get(9)!.leadAgentId = 1;
    store.broadcast({ type: 'agentTeamInfo', id: 9, leadAgentId: 1 });
    settle();
    expect(facts().rooms).toHaveLength(1);
    expect(areas()).not.toContain('app 2');
  });

  it('keeps a closed conversation’s room for a while, for the session to come back to', () => {
    rooms.setEnabled(true);
    addAgent(1);
    spawn(1, ...names(8));
    settle();
    store.delete(1);
    settle();
    expect(facts().rooms).toEqual([]);
    expect(areas()).toContain('app 1');
    vi.advanceTimersByTime(ROOM_RETIRE_DELAY_MS / 2);
    addAgent(5, { sessionId: 'session-1' });
    expect(facts().rooms).toMatchObject([{ agentId: 5, area: 'app 1' }]);
    expect(posts('app 1')).toBe(9);
    store.delete(5);
    vi.advanceTimersByTime(ROOM_RETIRE_DELAY_MS + ROOM_BATCH_MAX_MS);
    expect(areas()).toEqual(['Studio', 'Lounge', 'Meeting room']);
  });

  it('keeps the room through a /clear', () => {
    rooms.setEnabled(true);
    addAgent(1);
    store.get(1)!.sessionId = 'after-clear';
    store.setAgentStatus(1, { active: false, awaitingInput: false });
    settle();
    expect(facts().rooms).toMatchObject([{ agentId: 1, area: 'app 1' }]);
    expect(areas().filter((a) => a.startsWith('app'))).toEqual(['app 1']);
    // And the new session finds it again.
    store.delete(1);
    settle();
    addAgent(2, { sessionId: 'after-clear' });
    expect(facts().rooms).toMatchObject([{ agentId: 2, area: 'app 1' }]);
  });

  it('finds the rooms again after a restart, and removes the orphans', () => {
    rooms.setEnabled(true);
    addAgent(1);
    addAgent(2, { isExternal: true });
    addAgent(3);
    store.persist();
    rooms.dispose();
    const before = readLayoutFromFile();
    boot();
    expect(readLayoutFromFile()).toEqual(before);
    // Reattached under the same session; the external one waits for an office.
    addAgent(1);
    vi.advanceTimersByTime(ROOM_RETIRE_DELAY_MS + ROOM_BATCH_MAX_MS);
    expect(areas().slice(3)).toEqual(['app 1', 'app 2']);
    addAgent(2, { isExternal: true });
    rooms.agentsRestored();
    settle();
    expect(facts().rooms).toMatchObject([
      { agentId: 1, area: 'app 1' },
      { agentId: 2, area: 'app 2' },
    ]);
    expect(areas()).toHaveLength(5);
  });

  it('writes nothing over unsaved changes, and catches up once they are gone', () => {
    rooms.setEnabled(true);
    const office = {};
    rooms.setEditing(office, true);
    const before = readLayoutFromFile();
    addAgent(1);
    settle();
    expect(readLayoutFromFile()).toEqual(before);
    // It works in the meeting room meanwhile.
    expect(facts().rooms).toMatchObject([{ agentId: 1, canGrow: false }]);
    expect(facts().rooms[0].area).toBeUndefined();
    rooms.clientGone(office);
    settle();
    expect(facts().rooms[0].area).toBe('app 1');
  });

  it('builds again what an out-of-date save took away', () => {
    rooms.setEnabled(true);
    const old = readLayoutFromFile()!;
    addAgent(1);
    const now = readLayoutFromFile()!;
    writeLayoutToFile(old);
    rooms.layoutSaved();
    settle();
    expect(readLayoutFromFile()!.tiles).toEqual(now.tiles);
    expect(areas()).toContain('app 1');
  });

  it('touches nothing while rooms of another drawing stand, and says so once', () => {
    rooms.setEnabled(true);
    addAgent(1);
    rooms.dispose();
    const file = path.join(home(), 'conversation-rooms.json');
    const record = JSON.parse(fs.readFileSync(file, 'utf-8')) as { state: { design?: number } };
    delete record.state.design; // an older build's
    fs.writeFileSync(file, JSON.stringify(record));
    const before = readLayoutFromFile();

    boot();
    addAgent(1);
    addAgent(2);
    spawn(1, ...names(8));
    settle();
    expect(readLayoutFromFile()).toEqual(before);
    expect(facts()).toEqual({ active: false, rooms: [], notice: 'otherDesign' });
    expect(layouts()).toHaveLength(1);
    // Nor when it is turned off, and on again.
    rooms.setEnabled(false);
    expect(facts().notice).toBeUndefined();
    rooms.setEnabled(true);
    expect(facts().notice).toBe('otherDesign');
    expect(readLayoutFromFile()).toEqual(before);

    // Erased by the user: the rooms are built anew.
    writeLayoutToFile(DRAWN);
    rooms.layoutSaved();
    settle();
    expect(facts()).toMatchObject({ active: true, rooms: [{ area: 'app 1' }, { area: 'app 2' }] });
    expect(facts().notice).toBeUndefined();
    expect(posts('app 1')).toBe(9);
  });

  it('tells the user when no place is left', () => {
    rooms.setEnabled(true);
    for (let id = 1; id <= 14; id++) addAgent(id);
    expect(facts().notice).toBe('full');
    expect(facts().rooms.filter((r) => r.area === undefined)).toHaveLength(1);
  });

  it('leaves the rooms to the server that runs them, until it has gone', () => {
    rooms.setEnabled(true);
    const first = rooms;
    boot();
    addAgent(1);
    settle();
    expect(facts().active).toBe(false);
    expect(areas()).not.toContain('app 1');
    first.dispose();
    vi.advanceTimersByTime(11_000);
    expect(facts().rooms).toMatchObject([{ agentId: 1, area: 'app 1' }]);
  });

  it('shows titles to privileged offices only', () => {
    rooms.setEnabled(true);
    addAgent(1);
    addAgent(2, { nickname: 'docs' });
    expect(facts().rooms).toMatchObject([
      { name: 'app 1', title: 'app · Fix the bug' },
      { name: 'app · docs' },
    ]);
    expect(JSON.stringify(rooms.snapshot(false))).not.toContain('Fix the bug');
    expect(JSON.stringify(forViewOnly(layouts().at(-1)!))).not.toContain('Fix the bug');
  });
});
