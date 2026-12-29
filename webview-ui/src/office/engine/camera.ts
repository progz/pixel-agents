/**
 * The camera's maths, pure. The pan (`panRef`) is the map's centre from the
 * canvas's centre, in device pixels (projection.ts mapOffset), so it has to be
 * scaled with the zoom for the view to stay where it is.
 */

import { ZOOM_MAX, ZOOM_MIN } from '../../constants.js';
import type { OfficeLayout } from '../types.js';
import { TILE_SIZE, TileType } from '../types.js';

export interface Point {
  x: number;
  y: number;
}

/** The pan after a zoom from `from` to `to` that leaves the point of the office
 *  under `at` (device pixels from the canvas's centre) where it is. */
export function zoomedPan(pan: Point, from: number, to: number, at: Point = { x: 0, y: 0 }): Point {
  const scale = to / from;
  return { x: at.x - (at.x - pan.x) * scale, y: at.y - (at.y - pan.y) * scale };
}

type Map = Pick<OfficeLayout, 'cols' | 'rows' | 'tiles'>;

/** The box round what is built, in tiles: the row above it too, which its walls
 *  reach into. The whole grid when nothing is. */
function builtBox({ cols, rows, tiles }: Map) {
  let [left, top, right, bottom] = [cols, rows, 0, 0];
  tiles.forEach((tile, i) => {
    if (tile === TileType.VOID) return;
    const col = i % cols;
    const row = Math.floor(i / cols);
    left = Math.min(left, col);
    right = Math.max(right, col + 1);
    top = Math.min(top, row - 1);
    bottom = Math.max(bottom, row + 1);
  });
  return right === 0
    ? { left: 0, top: 0, right: cols, bottom: rows }
    : { left, top, right, bottom };
}

/** The largest zoom that shows the whole office in a canvas (device pixels), or
 *  the smallest there is when none does. */
export function viewAllZoom(map: Map, width: number, height: number): number {
  const box = builtBox(map);
  const fits = Math.min(
    width / ((box.right - box.left) * TILE_SIZE),
    height / ((box.bottom - box.top) * TILE_SIZE),
  );
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.floor(fits)));
}

/** The pan that centres the office at `zoom`. */
export function viewAllPan(map: Map, zoom: number): Point {
  const box = builtBox(map);
  const scale = (TILE_SIZE * zoom) / 2;
  return {
    x: (map.cols - box.left - box.right) * scale,
    y: (map.rows - box.top - box.bottom) * scale,
  };
}
