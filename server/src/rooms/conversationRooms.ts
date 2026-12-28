/**
 * Conversation rooms (CONTEXT.md), the server's half: decides which
 * conversations have a room and how many posts it needs, applies core's plan
 * (core/src/rooms) to the saved layout, and tells every office. Standalone only;
 * it needs neither the Pixel Office MCP nor its consent.
 *
 * - **A conversation** is a main agent, whatever session it runs: /clear and
 *   /resume in its terminal keep its room. Closed, it keeps it for
 *   ROOM_RETIRE_DELAY_MS more; its session coming back in that time (or after a
 *   restart) finds it again.
 * - **Order**: a new main agent's room is built at once, before the office
 *   hears of the agent (this listens to the store ahead of any socket). Agents
 *   it launches are counted together (ROOM_BATCH_MS), for one change of the layout.
 * - **Never over a person's work**: nothing is written while an office has
 *   unsaved layout changes; it is done once they are saved or dropped. Every
 *   save is looked at again, since it may hold an older layout.
 * - **Rooms of another drawing** (an older build's): nothing is touched nor built
 *   until they are gone from the layout; the user is told what to do.
 * - **One server** runs the rooms of a shared layout.json (roomsFile.ts).
 */

import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { layoutFromJson, type OfficeLayout } from '../../../core/src/layout/index.js';
import type {
  ConversationRoom,
  ConversationRooms as RoomsFacts,
  LayoutLoaded,
} from '../../../core/src/messages.js';
import type { HookProvider } from '../../../core/src/provider.js';
import {
  hasOtherDesign,
  type OpenConversation,
  planRooms,
  removeRooms,
  ROOM_DESIGN,
  ROOM_UID_PREFIX,
  type RoomsPlan,
} from '../../../core/src/rooms/index.js';
import { KEY_CONVERSATION_ROOMS } from '../adapterSettings.js';
import type { AgentStateStore } from '../agentStateStore.js';
import {
  PIXEL_AGENTS_DIR,
  ROOM_BATCH_MAX_MS,
  ROOM_BATCH_MS,
  ROOM_OWNER_BEAT_MS,
  ROOM_RETIRE_DELAY_MS,
  ROOMS_LAYOUT_BACKUP_NAME,
} from '../constants.js';
import { writeJsonAtomic } from '../jsonFileWatcher.js';
import { watchLayoutFile, writeLayoutToFile } from '../layoutPersistence.js';
import { catalogOf, type OfficePlaceFacts } from '../officeFacts.js';
import { hasPromotedBackgroundAgent } from '../teamUtils.js';
import type { AgentState } from '../types.js';
import {
  deleteRoomsRecord,
  ownedByAnother,
  readRoomsRecord,
  type RoomsRecord,
  touchRoomsRecord,
  writeRoomsRecord,
} from './roomsFile.js';

export interface ConversationRoomsDeps {
  store: AgentStateStore;
  provider: Pick<HookProvider, 'subagentToolNames' | 'conversationTitle'>;
  places: Pick<OfficePlaceFacts, 'layout' | 'catalog'>;
}

interface Conversation {
  key: string;
  /** Its main agent, or null while it is closed (or not restored yet). */
  agentId: number | null;
  /** When it closed (ms); null while it is open. */
  closedAt: number | null;
}

const OFF: RoomsFacts = { active: false, rooms: [] };

export class ConversationRooms {
  private readonly id = randomUUID();
  private readonly conversations = new Map<string, Conversation>();
  private record: RoomsRecord | null = null;
  /** The last plan's answer, for the facts. */
  private plan: Pick<RoomsPlan, 'canGrow' | 'unplaced' | 'linked'> | null = null;
  /** Another server runs the rooms. */
  private passive = false;
  /** Rooms of another drawing stand in the layout. */
  private otherDesign = false;
  private facts: RoomsFacts = OFF;
  private sentFacts = JSON.stringify(OFF);
  private readonly editing = new Set<object>();
  /** Saved agents an office connecting will bring back: open meanwhile. */
  private awaited = new Set<string>();
  private batch: { timer: ReturnType<typeof setTimeout>; since: number } | null = null;
  private retireTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly beat: ReturnType<typeof setInterval>;
  private readonly watcher: { dispose(): void };
  private announcing = false;
  private readonly titles = new Map<string, { size: number; title: string | undefined }>();

  constructor(private readonly deps: ConversationRoomsDeps) {
    const { store } = deps;
    for (const p of store.loadPersistedAgents()) {
      if (p.isExternal && p.leadAgentId === undefined && p.sessionId) this.awaited.add(p.sessionId);
    }
    store.on('agentAdded', this.onAdded);
    store.on('agentRemoved', this.onRemoved);
    store.on('agentStatus', this.onStatus);
    store.on('broadcast', this.onBroadcast);
    this.watcher = watchLayoutFile(() => this.later());
    this.beat = setInterval(() => this.onBeat(), ROOM_OWNER_BEAT_MS);
    this.beat.unref?.();
    this.reconcile();
  }

  // ── What the rest of the server calls ──────────────────────

  setEnabled(enabled: boolean): void {
    this.deps.store.getAdapter()?.setSetting(KEY_CONVERSATION_ROOMS, enabled);
    this.reconcile();
  }

  /** An office reports whether its layout editor holds unsaved changes. */
  setEditing(client: object, dirty: boolean): void {
    if (dirty) this.editing.add(client);
    else if (this.editing.delete(client)) this.later();
  }

  clientGone(client: object): void {
    this.setEditing(client, false);
  }

  /** An office saved the layout: it may be one from before the last rooms. */
  layoutSaved(): void {
    this.later();
  }

  /** The saved agents are back in the store: those that are not have ended. */
  agentsRestored(): void {
    if (this.awaited.size === 0) return;
    this.awaited.clear();
    this.reconcile();
  }

  /** `layoutLoaded.conversationRooms` for a connecting office. */
  snapshot(privileged: boolean): RoomsFacts {
    return privileged ? this.facts : withoutTitles(this.facts);
  }

  dispose(): void {
    const { store } = this.deps;
    store.off('agentAdded', this.onAdded);
    store.off('agentRemoved', this.onRemoved);
    store.off('agentStatus', this.onStatus);
    store.off('broadcast', this.onBroadcast);
    this.watcher.dispose();
    clearInterval(this.beat);
    if (this.batch) clearTimeout(this.batch.timer);
    if (this.retireTimer) clearTimeout(this.retireTimer);
    // The next server starts at once instead of waiting for silence.
    if (this.record?.owner?.id === this.id && !ownedByAnother(readRoomsRecord(), this.id)) {
      writeRoomsRecord({ ...this.record, owner: null });
    }
  }

  // ── What moves the rooms ───────────────────────────────────

  private readonly onAdded = (_id: number, agent: AgentState): void => {
    if (agent.leadAgentId === undefined) this.reconcile();
    else this.later();
  };

  private readonly onRemoved = (): void => this.later();

  /** A turn started or ended: a /clear, a title. */
  private readonly onStatus = (): void => this.later();

  private readonly onBroadcast = (message: Record<string, unknown>): void => {
    if (this.announcing) return;
    const { type, toolName } = message;
    const starts =
      type === 'agentToolStart' &&
      typeof toolName === 'string' &&
      this.deps.provider.subagentToolNames.has(toolName);
    // An agent became a Teammate; an agent's layout edit, or its undo.
    if (starts || type === 'agentTeamInfo' || type === 'layoutLoaded') this.later();
  };

  private onBeat(): void {
    if (this.passive) this.reconcile();
    else if (this.record?.owner?.id === this.id) {
      if (ownedByAnother(readRoomsRecord(), this.id)) this.reconcile();
      else touchRoomsRecord();
    }
  }

  /** Reconcile once whatever is starting has started (ROOM_BATCH_MS). */
  private later(): void {
    if (!this.enabled() && !this.record) return;
    const now = Date.now();
    const since = this.batch?.since ?? now;
    if (this.batch) clearTimeout(this.batch.timer);
    const wait = Math.max(0, Math.min(ROOM_BATCH_MS, since + ROOM_BATCH_MAX_MS - now));
    this.batch = { since, timer: setTimeout(() => this.reconcile(), wait) };
  }

  private enabled(): boolean {
    return this.deps.store.getAdapter()?.getSetting(KEY_CONVERSATION_ROOMS, false) ?? false;
  }

  // ── Reconciling ────────────────────────────────────────────

  /** Bring the layout and what offices know in line with the open conversations. */
  private reconcile(): void {
    if (this.batch) clearTimeout(this.batch.timer);
    this.batch = null;
    const enabled = this.enabled();
    const saved = readRoomsRecord();
    if (!enabled && !saved) {
      this.forget();
      this.announce(null, null);
      return;
    }
    this.passive = ownedByAnother(saved, this.id);
    if (this.passive) {
      this.forget();
      this.announce(null, null);
      return;
    }
    const catalog = catalogOf(this.deps.places.catalog());
    const layout = layoutFromJson(this.deps.places.layout());
    if (!catalog || !layout) return;
    this.otherDesign = !!saved?.state && hasOtherDesign(saved.state, layout);
    if (this.otherDesign) {
      this.forget();
      this.announce(null, null);
      return;
    }
    // Ours already, or nobody's: carry on from what is saved.
    if (!this.record) this.takeOver(saved);
    const locked = this.editing.size > 0;

    if (!enabled) {
      if (locked) return; // once the editor is clean
      const { state } = this.record!;
      const out = state ? removeRooms(catalog, layout, state) : null;
      if (out?.changed && !this.save(out.layout)) return;
      deleteRoomsRecord();
      this.forget();
      this.announce(out?.changed ? out.layout : null, out?.origin ?? null);
      return;
    }

    this.followAgents();
    if (locked) {
      this.announce(null, null);
      return;
    }
    const open = this.openConversations();
    const plan = planRooms(catalog, layout, this.record!.state, open);
    if (!plan) {
      this.plan = null;
      this.announce(null, null);
      return;
    }
    if (plan.changed) {
      if (!this.record!.state) this.backUp(layout);
      if (!this.save(plan.layout)) return;
    }
    this.plan = plan;
    const sessions: Record<string, string> = {};
    for (const { key, agentId } of this.conversations.values()) {
      const agent = agentId === null ? undefined : this.deps.store.get(agentId);
      sessions[key] = agent?.sessionId ?? this.record!.sessions[key] ?? key;
    }
    const next: RoomsRecord = {
      version: 1,
      owner: { id: this.id, pid: process.pid, host: os.hostname() },
      state: plan.state,
      sessions,
    };
    if (JSON.stringify(next) !== JSON.stringify(this.record)) writeRoomsRecord(next);
    this.record = next;
    this.announce(plan.changed ? plan.layout : null, plan.origin);
  }

  private takeOver(saved: RoomsRecord | null): void {
    this.record = saved ?? { version: 1, owner: null, state: null, sessions: {} };
    // Its rooms of another drawing are gone from the layout: start over.
    if (this.record.state?.design !== ROOM_DESIGN) this.record = { ...this.record, state: null };
    this.conversations.clear();
    for (const room of this.record.state?.rooms ?? []) {
      if (room.key === null) continue;
      this.conversations.set(room.key, { key: room.key, agentId: null, closedAt: Date.now() });
    }
  }

  private forget(): void {
    this.record = null;
    this.plan = null;
    this.conversations.clear();
    if (this.retireTimer) clearTimeout(this.retireTimer);
    this.retireTimer = null;
  }

  /** Match the open conversations to the main agents there are now. */
  private followAgents(): void {
    const { store } = this.deps;
    const now = Date.now();
    const isMain = (id: number) => {
      const agent = store.get(id);
      return agent !== undefined && agent.leadAgentId === undefined;
    };
    for (const [key, conversation] of this.conversations) {
      const { agentId } = conversation;
      if (agentId !== null && !isMain(agentId)) {
        // Found to be a Teammate: it never was a conversation.
        if (store.has(agentId)) {
          this.conversations.delete(key);
          continue;
        }
        conversation.agentId = null;
        conversation.closedAt = now;
      }
    }
    const followed = new Set([...this.conversations.values()].map((c) => c.agentId));
    for (const [id, agent] of store) {
      if (followed.has(id) || !isMain(id)) continue;
      const back = [...this.conversations.values()].find(
        (c) => c.agentId === null && this.record!.sessions[c.key] === agent.sessionId,
      );
      if (back) {
        back.agentId = id;
        back.closedAt = null;
        continue;
      }
      let key = agent.sessionId;
      if (this.conversations.has(key)) key = `${key}#${randomUUID()}`;
      this.conversations.set(key, { key, agentId: id, closedAt: null });
    }

    // Let go of the ones closed for good.
    let next = Infinity;
    for (const [key, c] of this.conversations) {
      if (c.closedAt === null) continue;
      if (this.awaited.has(this.record!.sessions[key] ?? key)) continue;
      const due = c.closedAt + ROOM_RETIRE_DELAY_MS;
      const hasRoom = this.record!.state?.rooms.some((r) => r.key === key);
      if (due <= now || !hasRoom) this.conversations.delete(key);
      else next = Math.min(next, due);
    }
    if (this.retireTimer) clearTimeout(this.retireTimer);
    this.retireTimer =
      next === Infinity ? null : setTimeout(() => this.reconcile(), Math.max(1, next - now));
  }

  private openConversations(): OpenConversation[] {
    const members = this.countMembers();
    return [...this.conversations.values()].map(({ key, agentId }) => ({
      key,
      directory: this.directoryOf(agentId),
      members: agentId === null ? 0 : (members.get(agentId) ?? 1),
    }));
  }

  private directoryOf(agentId: number | null): string {
    const agent = agentId === null ? undefined : this.deps.store.get(agentId);
    return agent?.directoryName || 'Claude';
  }

  /** Main agent → the agents of its conversation: it, its Teammates, and the
   *  Sub-agents of them all. */
  private countMembers(): Map<number, number> {
    const { store, provider } = this.deps;
    const counts = new Map<number, number>();
    for (const [id, agent] of store) {
      let main = agent;
      let mainId = id;
      const seen = new Set<number>();
      while (main.leadAgentId !== undefined && !seen.has(mainId)) {
        seen.add(mainId);
        const lead = store.get(main.leadAgentId);
        if (!lead) break;
        mainId = main.leadAgentId;
        main = lead;
      }
      const spawns = new Set(agent.backgroundSpawns.keys());
      for (const [toolId, name] of agent.activeToolNames) {
        if (provider.subagentToolNames.has(name)) spawns.add(toolId);
      }
      let own = 1;
      for (const toolId of spawns) if (!hasPromotedBackgroundAgent(id, toolId, store)) own++;
      counts.set(mainId, (counts.get(mainId) ?? 0) + own);
    }
    return counts;
  }

  // ── Writing and telling ────────────────────────────────────

  private save(layout: OfficeLayout): boolean {
    const json = JSON.parse(JSON.stringify(layout)) as Record<string, unknown>;
    writeLayoutToFile(json);
    // A failed write is logged there: nothing is claimed, the next try starts over.
    return JSON.stringify(this.deps.places.layout()) === JSON.stringify(json);
  }

  /** The office as the user drew it, before the first room. */
  private backUp(layout: OfficeLayout): void {
    if (layout.furniture.some((f) => f.uid.startsWith(ROOM_UID_PREFIX))) return;
    writeJsonAtomic(path.join(os.homedir(), PIXEL_AGENTS_DIR, ROOMS_LAYOUT_BACKUP_NAME), layout);
  }

  /** Tell every office, when there is something new: the layout, or whose room is whose. */
  private announce(layout: OfficeLayout | null, origin: { col: number; row: number } | null): void {
    this.facts = this.currentFacts();
    const facts = JSON.stringify(this.facts);
    if (!layout && facts === this.sentFacts) return;
    this.sentFacts = facts;
    const message: LayoutLoaded = {
      type: 'layoutLoaded',
      layout: (layout ?? this.deps.places.layout()) as LayoutLoaded['layout'],
      // Built by the office itself: no agent leaves its desk for it.
      ...(layout && origin ? { buildout: { agentId: 0, origin } } : {}),
      conversationRooms: this.facts,
    };
    this.announcing = true;
    try {
      this.deps.store.broadcast({ ...message });
    } finally {
      this.announcing = false;
    }
  }

  private currentFacts(): RoomsFacts {
    if (this.otherDesign && !this.passive && this.enabled()) {
      return { ...OFF, notice: 'otherDesign' };
    }
    if (!this.record || this.passive || !this.enabled()) return OFF;
    if (!this.plan && !this.record.state) {
      // Nothing could be built: agents are seated as usual, and the user told.
      return this.editing.size > 0 ? OFF : { ...OFF, notice: 'full' };
    }
    const { state } = this.record;
    const locked = this.editing.size > 0;
    const rooms: ConversationRoom[] = [];
    for (const { key, agentId } of this.conversations.values()) {
      const agent = agentId === null ? undefined : this.deps.store.get(agentId);
      if (agentId === null || !agent) continue;
      const area = state?.rooms.find((r) => r.key === key)?.label;
      const directory = this.directoryOf(agentId);
      const title = agent.nickname ? undefined : this.titleOf(agent);
      rooms.push({
        agentId,
        ...(area !== undefined ? { area } : {}),
        name: agent.nickname ? `${directory} · ${agent.nickname}` : (area ?? directory),
        ...(title ? { title: `${directory} · ${title}` } : {}),
        canGrow: !locked && (this.plan?.canGrow.has(key) ?? false),
      });
    }
    const notice =
      this.plan && !this.plan.linked ? 'closed' : this.plan?.unplaced.length ? 'full' : undefined;
    return {
      active: true,
      ...(state?.meeting ? { meeting: state.meeting.label } : {}),
      rooms,
      ...(notice ? { notice } : {}),
    };
  }

  private titleOf(agent: AgentState): string | undefined {
    try {
      const { size } = fs.statSync(agent.jsonlFile);
      const known = this.titles.get(agent.jsonlFile);
      if (known?.size === size) return known.title;
      const title = this.deps.provider.conversationTitle?.(agent.jsonlFile);
      this.titles.set(agent.jsonlFile, { size, title });
      return title;
    } catch {
      return undefined; // no transcript yet
    }
  }
}

/** The facts for an office that may only watch: a title may quote the user. */
function withoutTitles(facts: RoomsFacts): RoomsFacts {
  return { ...facts, rooms: facts.rooms.map(({ title: _title, ...room }) => room) };
}

/** A broadcast as an office that may only watch hears it. */
export function forViewOnly(message: Record<string, unknown>): Record<string, unknown> {
  const facts = message.conversationRooms as RoomsFacts | undefined;
  if (message.type !== 'layoutLoaded' || !facts) return message;
  return { ...message, conversationRooms: withoutTitles(facts) };
}
