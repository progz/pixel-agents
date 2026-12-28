/** Conversation rooms: how big they are and how they look (see planRooms.ts). */

import { type ColorValue, TileType } from '../layout/types.js';

/** Posts (a desk, a PC, a chair) a conversation's room opens with. */
export const ROOM_POSTS_START = 6;
/** Posts a conversation's room may grow to, its main agent's included. */
export const ROOM_POSTS_MAX = 15;
/** Posts in the meeting room. */
export const MEETING_POSTS = 10;

/** Posts side by side in one row of a conversation's room, and of the meeting room. */
export const ROOM_POSTS_PER_ROW = 3;
export const MEETING_POSTS_PER_ROW = 5;

/** Corridor width, in tiles. */
export const CORRIDOR_WIDTH = 2;

/** Every uid the office generates starts so: `room-<room id>-<piece>`. */
export const ROOM_UID_PREFIX = 'room-';
export const MEETING_ROOM_ID = 'meeting';
export const MEETING_ROOM_LABEL = 'Meeting room';

/** The furniture a post and a room are made of. */
export const POST_DESK = 'DESK_FRONT';
export const POST_PC = 'PC_FRONT_OFF';
export const POST_CHAIR = 'CUSHIONED_BENCH';
export const ROOM_SHELF = 'BOOKSHELF';
export const MEETING_BOARD = 'WHITEBOARD';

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
