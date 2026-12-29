/**
 * How a generated room is drawn: every piece and rug of a conversation's room
 * and of the meeting room, from the room's top-left corner, walls included.
 *
 * A conversation's room is drawn with its door on the left; one with its door on
 * the right is its mirror image. Posts are numbered: 0 is the main agent's desk,
 * set apart at the top, then the tables' seats, table after table, so agents
 * given them in order fill a table before the next.
 *
 * Change anything here and ROOM_DESIGN goes up.
 */

import type { CarpetTile, ColorValue } from '../layout/types.js';
import {
  MAIN_DESK_COLOR,
  MAIN_RUG_COLOR,
  ROOM_POSTS_MAX,
  ROOM_POSTS_SMALL,
  ROOM_POSTS_START,
  ROOM_POSTS_STEPS,
} from './constants.js';

/** A piece, placed from the room's corner. `name` ends its uid. */
export interface DrawnPiece {
  name: string;
  type: string;
  col: number;
  row: number;
  color?: ColorValue;
}

export interface DrawnRug {
  col: number;
  row: number;
  cols: number;
  rows: number;
  carpet: CarpetTile;
}

interface Drawing {
  pieces: DrawnPiece[];
  rugs: DrawnRug[];
}

export const ROOM_COLS = 14;
const ROOM_ROWS = 11;
const ROOM_ROWS_GROWN = 16;
export const MEETING_COLS = 17;
export const MEETING_ROWS = 11;

export function roomRows(posts: number): number {
  return posts > ROOM_POSTS_SMALL ? ROOM_ROWS_GROWN : ROOM_ROWS;
}

/** The smallest size with a post for `members` agents, or the biggest there is. */
export function postsFor(members: number): number {
  return ROOM_POSTS_STEPS.find((posts) => posts >= members) ?? ROOM_POSTS_MAX;
}

/** Where the tables of four stand, in the order they are added. */
const TABLES = [
  { col: 2, row: 5 },
  { col: 8, row: 5 },
  { col: 2, row: 10 },
  { col: 8, row: 10 },
];
/** A table's seats, from its corner: the chair and the PC it faces. */
const TABLE_SEATS = [
  { chair: 0, pc: 1, row: 0, left: false },
  { chair: 4, pc: 3, row: 0, left: true },
  { chair: 0, pc: 1, row: 2, left: false },
  { chair: 4, pc: 3, row: 2, left: true },
];

/** What changes from one room to the next, by its number: same places, same sizes. */
const DECOR = [
  { painting: 'SMALL_PAINTING', plant: 'PLANT', corner: 'PLANT_2' },
  { painting: 'SMALL_PAINTING_2', plant: 'PLANT_2', corner: 'CACTUS' },
  { painting: 'HANGING_PLANT', plant: 'CACTUS', corner: 'PLANT' },
  { painting: 'SMALL_PAINTING_2', plant: 'PLANT', corner: 'PLANT_2' },
  { painting: 'SMALL_PAINTING', plant: 'PLANT_2', corner: 'PLANT' },
];

/** The width, in tiles, of the pieces that have more than one (for the mirror). */
const WIDTHS: Record<string, number> = {
  DESK_FRONT: 3,
  TABLE_FRONT: 3,
  BOOKSHELF: 2,
  LARGE_PLANT: 2,
};

const side = (type: string, left: boolean): string => (left ? `${type}:left` : type);

export function drawRoom(posts: number, variant: number, mirrored: boolean): Drawing {
  const decor = DECOR[variant % DECOR.length];
  const pieces: DrawnPiece[] = [
    { name: 'desk', type: 'DESK_FRONT', col: 6, row: 1, color: MAIN_DESK_COLOR },
    { name: 'pc-0', type: 'PC_FRONT_OFF', col: 7, row: 1 },
    { name: 'chair-0', type: 'CUSHIONED_BENCH', col: 7, row: 3, color: MAIN_DESK_COLOR },
  ];
  for (let post = 1; post < posts; post++) {
    const table = Math.floor((post - 1) / TABLE_SEATS.length);
    const at = TABLES[table];
    const seat = TABLE_SEATS[(post - 1) % TABLE_SEATS.length];
    if ((post - 1) % TABLE_SEATS.length === 0) {
      pieces.push({ name: `table-${table}`, type: 'TABLE_FRONT', col: at.col + 1, row: at.row });
    }
    const row = at.row + seat.row;
    pieces.push(
      { name: `pc-${post}`, type: side('PC_SIDE', seat.left), col: at.col + seat.pc, row },
      {
        name: `chair-${post}`,
        type: side('WOODEN_CHAIR_SIDE', seat.left),
        col: at.col + seat.chair,
        row,
      },
    );
  }
  pieces.push(
    { name: 'shelf', type: 'BOOKSHELF', col: 3, row: 0 },
    { name: 'clock', type: 'CLOCK', col: 7, row: -1 },
    { name: 'painting', type: decor.painting, col: 11, row: -1 },
    { name: 'plant', type: decor.plant, col: 12, row: 0 },
    // A row clear of the bottom wall, which hides the floor right above it.
    { name: 'corner', type: decor.corner, col: 1, row: roomRows(posts) - 4 },
  );
  const rugs: DrawnRug[] = [
    { col: 5, row: 2, cols: 5, rows: 3, carpet: { variant: 1, color: MAIN_RUG_COLOR } },
  ];
  // Where the second table will stand.
  if (posts === ROOM_POSTS_START) {
    pieces.push({ name: 'big-plant', type: 'LARGE_PLANT', col: 9, row: 5 });
    rugs.push({ col: 8, row: 6, cols: 4, rows: 3, carpet: { variant: 0 } });
  }
  return mirrored ? mirror({ pieces, rugs }) : { pieces, rugs };
}

function mirror({ pieces, rugs }: Drawing): Drawing {
  const flip = (type: string): string => {
    if (type.endsWith(':left')) return type.slice(0, -':left'.length);
    return type.endsWith('_SIDE') ? `${type}:left` : type;
  };
  return {
    pieces: pieces.map((p) => ({
      ...p,
      type: flip(p.type),
      col: ROOM_COLS - p.col - (WIDTHS[p.type] ?? 1),
    })),
    rugs: rugs.map((r) => ({ ...r, col: ROOM_COLS - r.col - r.cols })),
  };
}

/** One table, its seats numbered round it from the top left. */
export function drawMeetingRoom(): Drawing {
  const pieces: DrawnPiece[] = [{ name: 'table', type: 'MEETING_TABLE', col: 3, row: 3 }];
  const seat = (
    pc: { type: string; col: number; row: number },
    chair: { type: string; col: number; row: number },
  ) => {
    const post = (pieces.length - 1) / 2;
    pieces.push({ name: `pc-${post}`, ...pc }, { name: `chair-${post}`, ...chair });
  };
  const along = [5, 7, 9, 11];
  for (const col of along) {
    seat({ type: 'PC_BACK', col, row: 3 }, { type: 'CUSHIONED_CHAIR_FRONT', col, row: 2 });
  }
  for (const row of [3, 5]) {
    seat(
      { type: 'PC_SIDE:left', col: 13, row },
      { type: 'CUSHIONED_CHAIR_SIDE:left', col: 14, row: row + 1 },
    );
  }
  for (const col of along) {
    seat({ type: 'PC_FRONT_OFF', col, row: 5 }, { type: 'CUSHIONED_CHAIR_BACK', col, row: 7 });
  }
  for (const row of [3, 5]) {
    seat({ type: 'PC_SIDE', col: 3, row }, { type: 'CUSHIONED_CHAIR_SIDE', col: 2, row: row + 1 });
  }
  pieces.push(
    { name: 'clock', type: 'CLOCK', col: 4, row: -1 },
    { name: 'board', type: 'WHITEBOARD', col: 7, row: -1 },
    { name: 'painting', type: 'LARGE_PAINTING', col: 11, row: -1 },
    { name: 'plant', type: 'PLANT', col: 1, row: 0 },
    { name: 'plant-2', type: 'PLANT_2', col: 15, row: 0 },
  );
  return { pieces, rugs: [{ col: 2, row: 2, cols: 13, rows: 7, carpet: { variant: 2 } }] };
}
