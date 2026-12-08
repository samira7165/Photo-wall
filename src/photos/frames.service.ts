import { Injectable, OnModuleInit } from '@nestjs/common';
import { promises as fs, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import sharp from 'sharp';
import { PhotosGateway } from './photos.gateway';
import { fixEdgeSlivers } from './edges';

export interface Frame {
  screen: string;
  url: string; // served path, with a version query so screens drop the old one
  file: string; // absolute path on disk
  width: number;
  height: number;
  /** Where the photo goes, in frame pixels. Null = transparent-window frame: photo fills it, behind. */
  window?: PhotoWindow | null;
  updatedAt: string;
}

export interface PhotoWindow {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Photo area of the 1200x1800 frame design: 112 px side margins, 612 px decorative top,
 * 944 x 887 photo. Used when the frame's photo box can't be measured from the image.
 */
const DESIGN_WINDOW: PhotoWindow = { left: 112, top: 612, width: 944, height: 887 };

export const FRAMES_DIR = join(process.cwd(), 'frames');
const META_FILE = join(FRAMES_DIR, 'frames.json');
export const SCREEN_IDS = ['1', '2', '3', '4', '5'];
/** Photo-printer output: 4x6" at 300 dpi. Landscape frames become 1800x1200. */
export const PRINT_SHORT = 1200;
export const PRINT_LONG = 1800;

/**
 * Frame overlays uploaded from the admin page, one per screen.
 * A frame is a PNG with a transparent window; the photo sits behind it.
 */
@Injectable()
export class FramesService implements OnModuleInit {
  private frames: Record<string, Frame> = {};

  constructor(private readonly gateway: PhotosGateway) {}

  async onModuleInit() {
    if (!existsSync(FRAMES_DIR)) mkdirSync(FRAMES_DIR, { recursive: true });
    try {
      this.frames = JSON.parse(await fs.readFile(META_FILE, 'utf8'));
    } catch {
      this.frames = {};
    }
    let changed = false;
    // Frames saved before the edge clean-up: paint over white slivers at their edges.
    for (const f of Object.values(this.frames)) {
      if (!existsSync(f.file) || !(await cleanEdges(f.file))) continue;
      f.url = f.url.replace(/\?v=\d+$/, '') + `?v=${Date.now()}`; // screens fetch the fixed file
      changed = true;
    }
    // Frames uploaded before photo-window detection: measure them once.
    for (const f of Object.values(this.frames)) {
      if (f.window !== undefined || !existsSync(f.file)) continue;
      f.window = await detectWindow(await fs.readFile(f.file));
      changed = true;
    }
    if (changed) await fs.writeFile(META_FILE, JSON.stringify(this.frames, null, 2));
    this.gateway.framesProvider = () => this.publicList();
  }

  get(screen: string): Frame | null {
    return this.frames[screen] ?? null;
  }

  /** What the browser needs (no disk paths). */
  publicList() {
    const out: Record<string, { url: string; width: number; height: number; window: PhotoWindow | null }> = {};
    for (const k of SCREEN_IDS) {
      const f = this.frames[k];
      if (!f) continue;
      out[k] = { url: f.url, width: f.width, height: f.height, window: f.window ?? null };
    }
    return out;
  }

  async save(screen: string, buffer: Buffer): Promise<Frame> {
    const fileName = `screen-${screen}.png`;
    const file = join(FRAMES_DIR, fileName);
    // Every frame is made exactly the print size, so screen and paper match.
    const upright = await sharp(buffer, { failOn: 'none' }).rotate().png().toBuffer();
    const meta = await sharp(upright).metadata();
    const landscape = (meta.width ?? 0) > (meta.height ?? 0);
    const info = await sharp(upright)
      .resize(landscape ? PRINT_LONG : PRINT_SHORT, landscape ? PRINT_SHORT : PRINT_LONG, {
        fit: 'cover',
        position: 'centre',
      })
      .png()
      .toFile(file);
    await cleanEdges(file);

    const frame: Frame = {
      screen,
      url: `/frames/${fileName}?v=${Date.now()}`,
      file,
      width: info.width,
      height: info.height,
      window: await detectWindow(await fs.readFile(file)),
      updatedAt: new Date().toISOString(),
    };
    this.frames[screen] = frame;
    await this.persist();
    return frame;
  }

  async remove(screen: string) {
    const f = this.frames[screen];
    if (!f) return;
    delete this.frames[screen];
    await fs.rm(f.file, { force: true });
    await this.persist();
  }

  private async persist() {
    await fs.writeFile(META_FILE, JSON.stringify(this.frames, null, 2));
    this.gateway.broadcastFrames(this.publicList());
  }
}

/**
 * Finds the photo box of a solid frame: the plain area inside the border around the
 * design's photo position. Expands from that point while the colour stays the same, so the
 * photo fills the box exactly and the border stays uncovered.
 * Transparent-window frames return null (photo goes behind and fills the frame).
 */
export async function detectWindow(png: Buffer): Promise<PhotoWindow | null> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  if (W > H) return null; // landscape: no design window
  const sx = W / PRINT_SHORT;
  const sy = H / PRINT_LONG;
  const at = (x: number, y: number) => (y * W + x) * 4;

  const cx = Math.round((DESIGN_WINDOW.left + DESIGN_WINDOW.width / 2) * sx);
  const cy = Math.round((DESIGN_WINDOW.top + DESIGN_WINDOW.height / 2) * sy);
  // See-through window anywhere in the frame: photo sits behind and fills it, as before.
  let clear = 0;
  for (let i = 3; i < data.length; i += 4 * 16) if (data[i] < 128) clear++;
  if (clear > (W * H) / 16 / 20) return null;

  const c = at(cx, cy);
  const same = (x: number, y: number) => {
    const i = at(x, y);
    return (
      data[i + 3] > 200 &&
      Math.abs(data[i] - data[c]) < 24 &&
      Math.abs(data[i + 1] - data[c + 1]) < 24 &&
      Math.abs(data[i + 2] - data[c + 2]) < 24
    );
  };
  const run = (x: number, y: number, dx: number, dy: number) => {
    while (x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H && same(x + dx, y + dy)) {
      x += dx;
      y += dy;
    }
    return dx ? x : y;
  };
  // Several scan lines; the innermost edge wins so nothing spills over the border.
  const fr = [-0.3, 0, 0.3];
  const left = Math.max(...fr.map((f) => run(cx, cy + Math.round(f * DESIGN_WINDOW.height * sy), -1, 0)));
  const right = Math.min(...fr.map((f) => run(cx, cy + Math.round(f * DESIGN_WINDOW.height * sy), 1, 0)));
  const top = Math.max(...fr.map((f) => run(cx + Math.round(f * DESIGN_WINDOW.width * sx), cy, 0, -1)));
  const bottom = Math.min(...fr.map((f) => run(cx + Math.round(f * DESIGN_WINDOW.width * sx), cy, 0, 1)));

  const w = right - left + 1;
  const h = bottom - top + 1;
  // A real photo box is large; anything else means the guess failed: use the design numbers.
  if (w < W * 0.5 || h < H * 0.3 || w >= W - 2 || h >= H - 2) {
    return {
      left: Math.round(DESIGN_WINDOW.left * sx),
      top: Math.round(DESIGN_WINDOW.top * sy),
      width: Math.round(DESIGN_WINDOW.width * sx),
      height: Math.round(DESIGN_WINDOW.height * sy),
    };
  }
  return { left, top, width: w, height: h };
}

/** Paints over white slivers at a frame's edges, in place. True if the file changed. */
async function cleanEdges(file: string): Promise<boolean> {
  const { data, info } = await sharp(await fs.readFile(file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (!fixEdgeSlivers(data, info.width, info.height, info.channels)) return false;
  await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).png().toFile(file);
  return true;
}

