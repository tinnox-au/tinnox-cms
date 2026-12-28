/** Metres right and down, as in the place editor's SVG. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The centre of the picture relative to the centre of the level, width in metres, degrees clockwise. */
export interface PlanPosition extends Point {
  readonly width: number;
  readonly rotation: number;
}

/**
 * Both pairs are picked on the same drawing, in metres. Apply the change between the two
 * segments to the picture as it stands, so a second alignment works after any turn or move.
 * The two lengths set the scale, their directions give the turn, and the first pair pins it.
 */
export function alignFloorPlan(
  position: PlanPosition,
  pictureA: Point,
  mapA: Point,
  pictureB: Point,
  mapB: Point,
  minimum: number,
): PlanPosition | null {
  const from = { x: pictureB.x - pictureA.x, y: pictureB.y - pictureA.y };
  const to = { x: mapB.x - mapA.x, y: mapB.y - mapA.y };
  const before = Math.hypot(from.x, from.y);
  const after = Math.hypot(to.x, to.y);
  if (!before || !after || before < minimum || after < minimum) return null;

  const scale = after / before;
  const turn = Math.atan2(to.y, to.x) - Math.atan2(from.y, from.x);
  const dx = position.x - pictureA.x;
  const dy = position.y - pictureA.y;
  const degrees = position.rotation + (turn * 180) / Math.PI;
  return {
    x: mapA.x + scale * (dx * Math.cos(turn) - dy * Math.sin(turn)),
    y: mapA.y + scale * (dx * Math.sin(turn) + dy * Math.cos(turn)),
    width: position.width * scale,
    rotation: degrees - 360 * Math.floor((degrees + 180) / 360),
  };
}
