/** The names over the rooms, on the strip above what hangs on their top wall. */

import {
  ROOM_LABEL_COLOR,
  ROOM_LABEL_FONT_SIZE_PX,
  ROOM_LABEL_MIN_BORDER_PX,
  ROOM_LABEL_MIN_FONT_SIZE_PX,
  ROOM_LABEL_OUTLINE_COLOR,
  ROOM_LABEL_PADDING,
  ROOM_LABEL_PLATE_COLOR,
} from '../../constants.js';
import { TILE_SIZE, TileType, type TileType as TileTypeVal } from '../types.js';
import type { ZDrawable } from './renderer.js';
import type { RoomLabel } from './roomsController.js';

/** Rows above the room's top wall row that what hangs on it reaches into. */
const WALL_DECOR_ROWS = 1;

/** `text` cut to `width` with an ellipsis, by what `measure` says it takes. */
export function fitText(text: string, width: number, measure: (t: string) => number): string {
  if (measure(text) <= width) return text;
  const chars = [...text];
  while (chars.length > 1 && measure(`${chars.join('')}…`) > width) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

/** A label's size on screen: its font, and one border's thickness (it has two). */
export function labelSize(zoom: number): { font: number; border: number } {
  return {
    font: Math.max(ROOM_LABEL_FONT_SIZE_PX * zoom, ROOM_LABEL_MIN_FONT_SIZE_PX),
    border: Math.max(ROOM_LABEL_MIN_BORDER_PX, zoom),
  };
}

/** A label's words and its box, borders included, in device pixels from the
 *  map's corner: no wider than its room, standing on top of the wall's decor. */
export function labelBox(
  label: RoomLabel,
  zoom: number,
  measure: (t: string) => number,
): { text: string; x: number; y: number; width: number; height: number } {
  const s = TILE_SIZE * zoom;
  const { font, border } = labelSize(zoom);
  const sides = 2 * (2 * border + Math.round(font * ROOM_LABEL_PADDING));
  const text = fitText(label.text, label.cols * s - sides, measure);
  const width = Math.min(Math.ceil(measure(text)) + sides, label.cols * s);
  // One sprite pixel over and under the text: a tile high in all, from 2x up.
  const height = font + 2 * zoom + 4 * border;
  return {
    text,
    x: Math.round((label.col + label.cols / 2) * s - width / 2),
    y: (label.row - WALL_DECOR_ROWS) * s - height,
    width,
    height,
  };
}

/**
 * The labels as pieces of the scene: on the floor, under whoever walks by, and
 * once more on each wall that would cover them (a room right above), so that they
 * hide no one and no wall hides them.
 */
export function roomLabelDrawables(
  ctx: CanvasRenderingContext2D,
  labels: readonly RoomLabel[],
  tileMap: readonly (readonly TileTypeVal[])[],
  offsetX: number,
  offsetY: number,
  zoom: number,
): ZDrawable[] {
  const s = TILE_SIZE * zoom;
  const { font, border } = labelSize(zoom);
  const family = `${font}px 'FS Pixel Sans'`;
  ctx.save();
  ctx.font = family;
  const drawables = labels.flatMap((label): ZDrawable[] => {
    const box = labelBox(label, zoom, (t) => ctx.measureText(t).width);
    const draw = (c: CanvasRenderingContext2D) => {
      const x = offsetX + box.x;
      const y = offsetY + box.y;
      const colors = [ROOM_LABEL_OUTLINE_COLOR, label.color, ROOM_LABEL_PLATE_COLOR];
      colors.forEach((color, i) => {
        const inset = i * border;
        c.fillStyle = color;
        c.fillRect(x + inset, y + inset, box.width - 2 * inset, box.height - 2 * inset);
      });
      c.font = family;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = ROOM_LABEL_COLOR;
      c.fillText(box.text, Math.round(x + box.width / 2), Math.round(y + box.height / 2));
    };
    const out: ZDrawable[] = [
      {
        zY: -Infinity,
        draw: (c) => {
          c.save();
          draw(c);
          c.restore();
        },
      },
    ];
    // A wall is drawn two tiles high: its own and the one above.
    const left = Math.floor(box.x / s);
    const right = Math.ceil((box.x + box.width) / s) - 1;
    for (let row = Math.floor(box.y / s); row <= label.row - WALL_DECOR_ROWS; row++) {
      const walls: number[] = [];
      for (let col = left; col <= right; col++) {
        if (tileMap[row]?.[col] === TileType.WALL) walls.push(col);
      }
      if (walls.length === 0) continue;
      out.push({
        zY: (row + 1) * TILE_SIZE,
        draw: (c) => {
          c.save();
          c.beginPath();
          for (const col of walls) c.rect(offsetX + col * s, offsetY + (row - 1) * s, s, 2 * s);
          c.clip();
          draw(c);
          c.restore();
        },
      });
    }
    return out;
  });
  ctx.restore();
  return drawables;
}
