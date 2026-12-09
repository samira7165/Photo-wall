export interface SafeBorderPlan {
  /** Size the image is shrunk to before padding back to the original size. */
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Photo printers cut a borderless print with about 1 mm of play, so a thin border drawn at the
 * very edge of a frame (e.g. a 3 px blue line) gets cut off on one side. This measures the
 * plain-colour border on each side and, if any side is thinner than `safePx`, returns how to
 * shrink the image and pad it (by repeating the edge pixels) so every bordered side ends up the
 * same, safe width. Sides without a thin, even border (photo or artwork to the edge) are left
 * alone. Returns null when nothing needs to change.
 */
export function planSafeBorder(data: Buffer, W: number, H: number, C: number, safePx: number): SafeBorderPlan | null {
  const THICK = Math.max(safePx * 1.6, 40); // a border this wide survives the cut anyway
  const close = (i: number, j: number, tol: number) =>
    Math.abs(data[i] - data[j]) < tol && Math.abs(data[i + 1] - data[j + 1]) < tol && Math.abs(data[i + 2] - data[j + 2]) < tol;
  const near = (i: number, j: number) => close(i, j, 40);
  const at = (x: number, y: number) => (y * W + x) * C;
  const sides = [
    { len: H, depth: W, p: (k: number, t: number) => at(k, t) }, // left
    { len: H, depth: W, p: (k: number, t: number) => at(W - 1 - k, t) }, // right
    { len: W, depth: H, p: (k: number, t: number) => at(t, k) }, // top
    { len: W, depth: H, p: (k: number, t: number) => at(t, H - 1 - k) }, // bottom
  ];
  /** Thickness of an even, plain-colour border on a side; null if there is none (or it is already thick). */
  const border = (s: (typeof sides)[number]): number | null => {
    const lines: { run: number; edge: number }[] = [];
    for (let f = 0.15; f <= 0.851; f += 0.05) {
      const t = Math.round(f * (s.len - 1));
      const edge = s.p(0, t);
      let k = 1;
      while (k < THICK && k < s.depth / 4 && near(s.p(k, t), edge)) k++;
      lines.push({ run: k, edge });
    }
    const runs = lines.map((l) => l.run).sort((a, b) => a - b);
    const med = runs[runs.length >> 1];
    if (med >= THICK) return null;
    const ref = lines.find((l) => l.run === med)!.edge;
    const even = lines.filter((l) => Math.abs(l.run - med) <= 3 && near(l.edge, ref)).length;
    return even >= lines.length * 0.7 ? med : null;
  };
  const found = sides.map(border);
  const thinAt = found.findIndex((b) => b !== null);
  if (thinAt < 0) return null;
  // A side whose edge is the border colour but runs into artwork of a similar shade (e.g. a
  // thin blue line under a dark-blue wave) still has that border: measure it strictly, so it
  // gets the same width as the other sides instead of being treated as artwork to the edge.
  const ref = sides[thinAt].p(0, Math.round(0.5 * (sides[thinAt].len - 1)));
  const [L, R, T, B] = found.map((b, n) => {
    if (b !== null) return b;
    const s = sides[n];
    const runs: number[] = [];
    for (let f = 0.15; f <= 0.851; f += 0.05) {
      const t = Math.round(f * (s.len - 1));
      if (!close(s.p(0, t), ref, 20)) continue;
      let k = 1;
      while (k < THICK && close(s.p(k, t), s.p(0, t), 14)) k++;
      runs.push(k);
    }
    if (runs.length < 11) return null; // edge isn't the border colour along most of the side
    runs.sort((a, c) => a - c);
    const med = runs[runs.length >> 1];
    return med < THICK ? med : null;
  });
  const thin = [L, R, T, B].filter((b): b is number => b !== null);
  if (Math.min(...thin) >= safePx) return null;
  const F = Math.max(safePx, ...thin); // every bordered side ends up this wide

  // Largest scale that leaves room for the target border on each axis. The two axes may differ
  // by up to 1.5% (invisible) so every border comes out exactly the same width.
  const axisScale = (len: number, a: number | null, b: number | null) =>
    a !== null && b !== null ? (len - 2 * F) / (len - a - b) : a !== null ? (len - F) / (len - a) : b !== null ? (len - F) / (len - b) : 1;
  const ax = Math.min(1, axisScale(W, L, R));
  const ay = Math.min(1, axisScale(H, T, B));
  const base = Math.min(ax, ay);
  const sx = Math.min(ax, base * 1.015);
  const sy = Math.min(ay, base * 1.015);
  const pads = (len: number, a: number | null, b: number | null, s: number): [number, number] => {
    const free = len - Math.round(len * s);
    const need = (v: number | null) => (v === null ? 0 : Math.max(0, F - v * s));
    const slack = Math.max(0, free - need(a) - need(b));
    // Extra room goes to the side without a border, or is shared when both (or neither) have one.
    const pa = (a === null) === (b === null) ? need(a) + slack / 2 : a !== null ? need(a) : free - need(b);
    const first = Math.max(0, Math.min(free, Math.round(pa)));
    return [first, free - first];
  };
  const [left, right] = pads(W, L, R, sx);
  const [top, bottom] = pads(H, T, B, sy);
  return { width: W - left - right, height: H - top - bottom, left, right, top, bottom };
}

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
