import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StateAdapter } from '../../core/src/adapter.js';
import { normalizeProjectPath } from '../../core/src/normalizeProjectPath.js';
import type { PersistedAgent } from '../../core/src/schemas.js';
import { AgentRuntime } from '../src/agentRuntime.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { EXTERNAL_SCAN_INTERVAL_MS, GLOBAL_SCAN_ACTIVE_MIN_SIZE } from '../src/constants.js';
import { DismissalTracker } from '../src/dismissalTracker.js';
import {
  adoptExternalSessionFromHook,
  setDirectoryNameResolver,
  setDismissalTracker,
  setHookProvider,
  startExternalSessionScanning,
} from '../src/fileWatcher.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { sessionDirectoryName } from '../src/sessionDirectoryName.js';
import { setAttributionDirectories } from '../src/worktreeAttribution.js';
import { clearTestHome, removeTempDir } from './helpers/removeTempDir.js';

/** An adopted session is named after its folder, dashes and all. */

let tmp: string;
let store: AgentStateStore;
let polls: Map<number, ReturnType<typeof setInterval>>;
let runtime: AgentRuntime | undefined;

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-name-')));
  store = new AgentStateStore();
  polls = new Map();
  setDismissalTracker(new DismissalTracker());
  setHookProvider(claudeProvider);
});

afterEach(() => {
  vi.useRealTimers();
  runtime?.dispose();
  runtime = undefined;
  for (const t of polls.values()) clearInterval(t);
  setDirectoryNameResolver(() => undefined);
  setAttributionDirectories(() => []);
  removeTempDir(tmp);
  clearTestHome('.claude');
});

/** A session's transcript, in the project dir of `folder`; its records name `cwd`. */
function transcript(folder: string, cwd?: string): string {
  const root = claudeProvider.getAllSessionRoots!()[0];
  const dir = path.join(root, normalizeProjectPath(folder));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'session.jsonl');
  const first = JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: 'hi' } });
  const filler = JSON.stringify({ type: 'note', pad: 'x'.repeat(GLOBAL_SCAN_ACTIVE_MIN_SIZE) });
  fs.writeFileSync(file, `${first}\n${filler}\n`);
  return file;
}

function adopt(file: string | undefined, cwd: string): string | undefined {
  const next = store.nextAgentId;
  const id = next.current;
  adoptExternalSessionFromHook(
    'session',
    file,
    cwd,
    new Set(),
    next,
    store,
    new Map(),
    polls,
    new Map(),
    new Map(),
    () => {},
  );
  return store.get(id)!.directoryName;
}

describe('a session adopted from its hooks', () => {
  it('is named after its folder, whole', () => {
    const folder = path.join(tmp, 'client-site');
    expect(adopt(transcript(folder), folder)).toBe('client-site');
    expect(adopt(undefined, folder)).toBe('client-site');
  });

  it('keeps its name from a subfolder, or from elsewhere', () => {
    const folder = path.join(tmp, 'client-site');
    const file = transcript(folder, folder);
    expect(
      sessionDirectoryName({
        cwd: path.join(folder, 'src', 'a-b'),
        projectDir: path.dirname(file),
      }),
    ).toBe('client-site');
    expect(adopt(file, path.join(tmp, 'other-place'))).toBe('client-site');
  });

  it("falls back to the end of the project dir's name when nothing says the folder", () => {
    expect(adopt(transcript(path.join(tmp, 'client-site')), '')).toBe('site');
  });

  it("wears the host's name first, then the Directory's", () => {
    const folder = path.join(tmp, 'client-site');
    fs.mkdirSync(folder);
    setAttributionDirectories(() => [{ name: 'Client', path: folder }]);
    const file = transcript(folder);
    expect(sessionDirectoryName({ cwd: folder, projectDir: path.dirname(file) })).toBe('Client');
    setDirectoryNameResolver(() => 'Workspace');
    expect(adopt(file, folder)).toBe('Workspace');
  });

  it("is its Directory's in a worktree, and is named after the worktree's folder outside any", () => {
    const repo = path.join(tmp, 'my-repo');
    const worktree = path.join(repo, '.claude', 'worktrees', 'fix-bug');
    fs.mkdirSync(worktree, { recursive: true });
    const file = transcript(worktree);
    expect(sessionDirectoryName({ cwd: worktree, projectDir: path.dirname(file) })).toBe('fix-bug');
    setAttributionDirectories(() => [{ name: 'My repo', path: repo }]);
    expect(adopt(file, worktree)).toBe('My repo');
  });
});

it.each([
  ['C:\\Users\\me\\client-site', 'client-site'],
  ['C:/Users/me/client-site', 'client-site'],
  ['\\\\wsl.localhost\\Ubuntu\\home\\me\\client-site', 'client-site'],
  ['/mnt/c/Users/me/client-site', 'client-site'],
  ['/home/me/client-site/', 'client-site'],
  ['C:\\', 'C:\\'],
  ['/', '/'],
])('reads the folder of %s', (cwd, name) => {
  const projectDir = path.join(tmp, normalizeProjectPath(cwd));
  expect(sessionDirectoryName({ cwd, projectDir })).toBe(name);
  expect(sessionDirectoryName({ cwd })).toBe(name);
});

it('Windows: a subfolder is read back to the folder of the session', () => {
  const projectDir = path.join(tmp, 'C--Users-me-client-site');
  const cwd = 'c:\\Users\\me\\client-site\\src';
  expect(sessionDirectoryName({ cwd, projectDir })).toBe('client-site');
});

describe('a session found by the global scan', () => {
  function scan(): string | undefined {
    vi.useFakeTimers({ now: Date.now() });
    const timer = startExternalSessionScanning(
      '',
      new Set(),
      store.nextAgentId,
      store,
      new Map(),
      polls,
      new Map(),
      new Map(),
      new Map(),
      () => {},
      { current: true },
      { current: false },
    );
    vi.advanceTimersByTime(EXTERNAL_SCAN_INTERVAL_MS + 1);
    clearInterval(timer);
    expect(store.size).toBe(1);
    return [...store.values()][0].directoryName;
  }

  it("is named after its transcript's cwd", () => {
    const folder = path.join(tmp, 'client-site');
    transcript(folder, folder);
    expect(scan()).toBe('client-site');
  });

  it('keeps the short name when its transcript has none', () => {
    transcript(path.join(tmp, 'client-site'));
    expect(scan()).toBe('site');
  });
});

describe('a restored session', () => {
  function restore(file: string, directoryName: string): string | undefined {
    const saved = [
      {
        id: 7,
        sessionId: 'session',
        terminalName: '',
        isExternal: true,
        jsonlFile: file,
        projectDir: path.dirname(file),
        directoryName,
      },
    ] as PersistedAgent[];
    store.setAdapter({
      loadAgents: () => saved,
      saveAgents: () => {},
      loadSeats: () => ({}),
      saveSeats: () => {},
      loadCardOrder: () => [],
      saveCardOrder: () => {},
      getSetting: <T>(_key: string, value: T): T => value,
      setSetting: () => {},
    } as StateAdapter);
    runtime = new AgentRuntime(store, claudeProvider);
    runtime.restoreExternalAgents();
    return store.get(7)!.directoryName;
  }

  it('saved under the cut name gets its folder name back', () => {
    const folder = path.join(tmp, 'client-site');
    expect(restore(transcript(folder, folder), 'site')).toBe('client-site');
  });

  it('keeps any other name, and the cut one when its transcript says nothing', () => {
    const folder = path.join(tmp, 'client-site');
    expect(restore(transcript(folder, folder), 'Client')).toBe('Client');
    runtime!.dispose();
    expect(restore(transcript(folder), 'site')).toBe('site');
  });
});
