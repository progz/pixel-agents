/** The names drawn over the conversations' rooms, above their top wall. */

import {
  ROOM_LABEL_COLOR,
  ROOM_LABEL_FONT_SIZE_PX,
  ROOM_LABEL_MIN_FONT_SIZE_PX,
  ROOM_LABEL_PADDING,
  ROOM_LABEL_PLATE_COLOR,
} from '../../constants.js';
import { TILE_SIZE } from '../types.js';
import type { RoomLabel } from './roomsController.js';

/** `text` cut to `width` with an ellipsis, by what `measure` says it takes. */
export function fitText(text: string, width: number, measure: (t: string) => number): string {
  if (measure(text) <= width) return text;
  const chars = [...text];
  while (chars.length > 1 && measure(`${chars.join('')}…`) > width) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

export function renderRoomLabels(
  ctx: CanvasRenderingContext2D,
  labels: readonly RoomLabel[],
  offsetX: number,
  offsetY: number,
  zoom: number,
): void {
  const s = TILE_SIZE * zoom;
  const size = Math.max(ROOM_LABEL_FONT_SIZE_PX * zoom, ROOM_LABEL_MIN_FONT_SIZE_PX);
  const pad = Math.round(size * ROOM_LABEL_PADDING);
  ctx.save();
  ctx.font = `${size}px 'FS Pixel Sans'`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { text, col, row, cols } of labels) {
    const measure = (t: string) => ctx.measureText(t).width;
    const shown = fitText(text, cols * s - 2 * pad, measure);
    const width = Math.ceil(measure(shown)) + 2 * pad;
    const height = Math.round(size) + pad;
    const x = Math.round(offsetX + (col + cols / 2) * s);
    const y = Math.round(offsetY + (row - 1.75) * s);
    ctx.fillStyle = ROOM_LABEL_PLATE_COLOR;
    ctx.fillRect(Math.round(x - width / 2), Math.round(y - height / 2), width, height);
    ctx.fillStyle = ROOM_LABEL_COLOR;
    ctx.fillText(shown, x, y);
  }
  ctx.restore();
}
