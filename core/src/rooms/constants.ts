/** Conversation rooms: how big they are and how they look (see planRooms.ts). */

import { type ColorValue, TileType } from '../layout/types.js';

/** Which drawing of the rooms this is (roomDrawing.ts). Raise it whenever what a
 *  room is made of changes: rooms of another one can't be told from edited ones. */
export const ROOM_DESIGN = 2;

/** The sizes a conversation's room may have, in posts (a chair and its PC): the
 *  main agent's desk and one table of four, then a table more each time. */
export const ROOM_POSTS_STEPS = [5, 9, 13, 15] as const;
/** Posts it opens with. */
export const ROOM_POSTS_START = ROOM_POSTS_STEPS[0];
/** Posts it may have before it needs more floor. */
export const ROOM_POSTS_SMALL = 9;
/** Posts it may grow to, its main agent's included. */
export const ROOM_POSTS_MAX = 15;
/** Posts round the meeting room's one table. */
export const MEETING_POSTS = 12;

/** Corridor width, in tiles. */
export const CORRIDOR_WIDTH = 2;

/** Every uid the office generates starts so: `room-<room id>-<piece>`. */
export const ROOM_UID_PREFIX = 'room-';
export const MEETING_ROOM_ID = 'meeting';
export const MEETING_ROOM_LABEL = 'Meeting room';

/** The main agent's desk and seat, and the rug under them: the same in every room. */
export const MAIN_DESK_COLOR: ColorValue = { h: 350, s: 45, b: -18, c: 10, colorize: true };
export const MAIN_RUG_COLOR: ColorValue = { h: 350, s: 40, b: -10, c: 0, colorize: true };

export const ROOM_FLOOR = TileType.FLOOR_7;
export const CORRIDOR_FLOOR = TileType.FLOOR_1;
export const CORRIDOR_COLOR: ColorValue = { h: 210, s: 8, b: -12, c: 0, colorize: true };

/** The rooms' tints, given in turn: the floor's colour, and the Area's. */
export const ROOM_TINTS: ReadonlyArray<{ floor: ColorValue; area: string }> = [
  { floor: { h: 25, s: 38, b: -8, c: 0, colorize: true }, area: '#d9925b' },
  { floor: { h: 205, s: 30, b: -10, c: 0, colorize: true }, area: '#5b9bd9' },
  { floor: { h: 140, s: 24, b: -12, c: 0, colorize: true }, area: '#5bbf7c' },
  { floor: { h: 280, s: 22, b: -10, c: 0, colorize: true }, area: '#a97bd9' },
  { floor: { h: 48, s: 36, b: -8, c: 0, colorize: true }, area: '#d9c05b' },
  { floor: { h: 350, s: 26, b: -10, c: 0, colorize: true }, area: '#d96b7d' },
];
/** The meeting room's. */
export const MEETING_TINT = {
  floor: { h: 225, s: 16, b: -14, c: 0, colorize: true } satisfies ColorValue,
  area: '#8a94b8',
};
