/**
 * What the server keeps of the conversation rooms, beside the layout
 * (~/.pixel-agents/conversation-rooms.json): what it built, whose session each
 * room is for (so a restart finds them again), and which server runs the rooms.
 *
 * Two servers share one layout.json, so only one builds in it: the `owner`,
 * for as long as it lives and touches the file. Another takes over once it has
 * gone or gone silent.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { isRecord } from '../../../core/src/isRecord.js';
import type { RoomsState } from '../../../core/src/rooms/index.js';
import { PIXEL_AGENTS_DIR, ROOM_OWNER_STALE_MS, ROOMS_FILE_NAME } from '../constants.js';
import { writeJsonAtomic } from '../jsonFileWatcher.js';
import { isProcessRunning } from '../processAlive.js';

export interface RoomsOwner {
  id: string;
  pid: number;
  host: string;
}

export interface RoomsRecord {
  version: 1;
  /** Null when no server runs the rooms. */
  owner: RoomsOwner | null;
  state: RoomsState | null;
  /** Conversation key → the session it runs now. */
  sessions: Record<string, string>;
}

function filePath(): string {
  return path.join(os.homedir(), PIXEL_AGENTS_DIR, ROOMS_FILE_NAME);
}

/** The record, or null when there is none that can be read. */
export function readRoomsRecord(): RoomsRecord | null {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath(), 'utf-8')) as unknown;
    if (!isRecord(raw) || raw.version !== 1) return null;
    const { state, sessions, owner } = raw;
    const readable = isRecord(state) && Array.isArray(state.rooms) && isRecord(state.site);
    return {
      version: 1,
      owner: isRecord(owner) ? (owner as unknown as RoomsOwner) : null,
      state: readable ? (state as unknown as RoomsState) : null,
      sessions: isRecord(sessions) ? (sessions as Record<string, string>) : {},
    };
  } catch {
    return null;
  }
}

export function writeRoomsRecord(record: RoomsRecord): void {
  writeJsonAtomic(filePath(), record);
}

export function deleteRoomsRecord(): void {
  fs.rmSync(filePath(), { force: true });
}

/** The owner says it is alive. */
export function touchRoomsRecord(): void {
  const now = new Date();
  try {
    fs.utimesSync(filePath(), now, now);
  } catch {
    /* written again on the next change */
  }
}

/** Whether another live server runs the rooms. */
export function ownedByAnother(record: RoomsRecord | null, id: string): boolean {
  const owner = record?.owner;
  if (!owner || owner.id === id) return false;
  if (owner.host === os.hostname() && !isProcessRunning(owner.pid)) return false;
  try {
    return Date.now() - fs.statSync(filePath()).mtimeMs < ROOM_OWNER_STALE_MS;
  } catch {
    return false;
  }
}
