/**
 * An office with a room per conversation: the bundled default layout and its real
 * furniture, the server's half played by core's planRooms over the characters.
 */

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { ConversationRooms } from '../../../core/src/messages.js';
import { planRooms, postOf, removeRooms, type RoomsPlan } from '../../../core/src/rooms/index.js';
import { loadFurnitureAssets } from '../../../server/src/assetLoader.js';
import { OfficeState } from '../../src/office/engine/officeState.js';
import {
  activeCatalog,
  buildDynamicCatalog,
  type LoadedAssetData,
} from '../../src/office/layout/furnitureCatalog.js';
import { migrateLayoutColors } from '../../src/office/layout/layoutSerializer.js';
import type { Character, OfficeLayout } from '../../src/office/types.js';

const PUBLIC = path.resolve(__dirname, '../../public');

let drawn: OfficeLayout;

export async function loadOffice(): Promise<void> {
  const loaded = await loadFurnitureAssets(PUBLIC);
  const sprites = Object.fromEntries(loaded!.sprites);
  assert.ok(buildDynamicCatalog({ catalog: loaded!.catalog, sprites } as LoadedAssetData));
  drawn = migrateLayoutColors(
    JSON.parse(
      fs.readFileSync(path.join(PUBLIC, 'assets', 'default-layout-1.json'), 'utf-8'),
    ) as OfficeLayout,
  );
}

export class RoomsOffice {
  readonly os: OfficeState;
  /** Layouts the server saved. */
  writes = 0;
  private plan: RoomsPlan | null = null;
  private facts: ConversationRooms | null = null;

  constructor(layout: OfficeLayout = drawn) {
    this.os = new OfficeState(layout);
  }

  /** The same office in a page just opened: its rooms, and no one in yet. */
  reload(): RoomsOffice {
    const page = new RoomsOffice(this.os.getLayout());
    page.plan = this.plan;
    page.os.setRooms(this.facts!);
    return page;
  }

  /** Bring the rooms in line with the characters, as the server does. */
  sync(opts: { canGrow?: boolean; on?: boolean } = {}): void {
    const { os } = this;
    const before = os.getLayout();
    if (opts.on === false) {
      const out = removeRooms(activeCatalog()!, before, this.plan!.state);
      this.plan = null;
      os.setRooms({ active: false, rooms: [] });
      os.startBuildout(out.layout, { agentId: 0, origin: out.origin ?? { col: 0, row: 0 } });
      return;
    }
    const mains = [...os.characters.values()].filter((ch) => this.isMain(ch));
    this.applyPlan(
      mains.map((ch) => ch.id),
      opts.canGrow,
    );
  }

  private isMain(ch: Character): boolean {
    return !ch.isSubagent && ch.leadAgentId === undefined && ch.matrixEffect !== 'despawn';
  }

  private applyPlan(mains: number[], canGrow?: boolean): void {
    const { os } = this;
    const before = os.getLayout();
    const plan = planRooms(
      activeCatalog()!,
      before,
      this.plan?.state ?? null,
      mains.map((id) => ({
        key: String(id),
        directory: 'app',
        members: Math.max(1, this.members(id).length),
      })),
    )!;
    this.plan = plan;
    const facts: ConversationRooms = {
      active: true,
      meeting: plan.state.meeting!.label,
      rooms: mains.map((id) => {
        const area = plan.state.rooms.find((r) => r.key === String(id))?.label;
        return {
          agentId: id,
          ...(area ? { area } : {}),
          name: area ?? 'app',
          canGrow: canGrow ?? plan.canGrow.has(String(id)),
        };
      }),
    };
    this.facts = facts;
    os.setRooms(facts);
    if (plan.changed) {
      this.writes++;
      os.startBuildout(plan.layout, { agentId: 0, origin: plan.origin! });
    }
  }

  /** Open a conversation: its room first, then its agent, as on the wire. */
  open(id: number): void {
    const mains = [...this.os.characters.values()].filter((ch) => this.isMain(ch));
    this.applyPlan([...mains.map((ch) => ch.id), id]);
    this.os.addAgent(id, 0, 0, undefined, true);
  }

  spawn(parent: number, count: number, prefix = 't'): number[] {
    return Array.from({ length: count }, (_, i) => {
      const sub = this.os.addSubagent(parent, `${prefix}${i}`);
      this.os.setAgentActive(sub, true);
      return sub;
    });
  }

  run(seconds: number): void {
    for (let t = 0; t < seconds; t += 0.1) this.os.update(0.1);
  }

  ch(id: number): Character {
    return this.os.characters.get(id)!;
  }

  area(id: number): string | undefined {
    return this.plan!.state.rooms.find((r) => r.key === String(id))?.label;
  }

  posts(id: number): number | undefined {
    return this.plan!.state.rooms.find((r) => r.key === String(id))?.posts;
  }

  members(main: number): Character[] {
    return [...this.os.characters.values()].filter(
      (ch) => ch.matrixEffect !== 'despawn' && this.os.rooms.mainOf(ch) === main,
    );
  }

  /** Which post of its room a character has (0 = the main agent's desk). */
  post(id: number): number | null {
    const { seatId } = this.ch(id);
    return seatId ? postOf(seatId) : null;
  }

  /** The Area of a character's seat; null when it has none. */
  zone(ch: Character): string | null {
    return ch.seatId ? this.os.seatZone(ch.seatId) : null;
  }

  /** The Area of the tile a character is on. */
  standsIn(ch: Character): string | null {
    const { areaTiles, cols } = this.os.getLayout();
    return areaTiles?.[ch.tileRow * cols + ch.tileCol] ?? null;
  }

  /** Everyone with a seat is in it, alone, at a PC. */
  checkSeats(): void {
    const { os } = this;
    const held = [...os.characters.values()].flatMap((ch) => (ch.seatId ? [ch.seatId] : []));
    assert.equal(new Set(held).size, held.length, 'a seat given twice');
    const marked = [...os.seats].flatMap(([uid, seat]) => (seat.assigned ? [uid] : []));
    assert.deepEqual(marked.sort(), held.sort());
    for (const uid of held) assert.ok(os.seatWorkstations.has(uid), `${uid} has no PC`);
  }

  isSeated(ch: Character): boolean {
    const seat = ch.seatId ? this.os.seats.get(ch.seatId) : undefined;
    return !!seat && ch.tileCol === seat.seatCol && ch.tileRow === seat.seatRow;
  }
}
