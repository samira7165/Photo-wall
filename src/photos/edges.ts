/**
 * Frame exports often have a hairline of white or see-through pixels (1-5 px) outside their
 * coloured edge.
 * On screen and on paper it shows as a white line, and the print's bleed would stretch it.
 * Each such sliver is painted with the line of colour just inside it. A design that is
 * genuinely white at the edge (white for more than a few px) is left as it is.
 * Works on raw pixels in place (RGB or RGBA); returns true if anything changed.
 */
export function fixEdgeSlivers(data: Buffer, W: number, H: number, C: number): boolean {
  const MAX = 6;
  // Blank = white, or (with alpha) mostly see-through: both print and show as white.
  const isWhite = (x: number, y: number) => {
    const i = (y * W + x) * C;
    if (C === 4 && data[i + 3] < 200) return true;
    return data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235;
  };
  const sides = [
    { len: H, at: (k: number, t: number) => [k, t] }, // left
    { len: H, at: (k: number, t: number) => [W - 1 - k, t] }, // right
    { len: W, at: (k: number, t: number) => [t, k] }, // top
    { len: W, at: (k: number, t: number) => [t, H - 1 - k] }, // bottom
  ];
  let changed = false;
  for (const side of sides) {
    const whiteShare = (k: number) => {
      let n = 0;
      for (let t = 0; t < side.len; t++) {
        const [x, y] = side.at(k, t);
        if (isWhite(x, y)) n++;
      }
      return n / side.len;
    };
    let k = 0;
    while (k < MAX && whiteShare(k) >= 0.9) k++;
    if (k === 0 || k === MAX || whiteShare(k) >= 0.5) continue;
    for (let t = 0; t < side.len; t++) {
      const [sx, sy] = side.at(k, t);
      const src = (sy * W + sx) * C;
      for (let j = 0; j < k; j++) {
        const [dx, dy] = side.at(j, t);
        data.copy(data, (dy * W + dx) * C, src, src + C);
      }
    }
    changed = true;
  }
  return changed;
}
