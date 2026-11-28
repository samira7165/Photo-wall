import { Injectable, OnModuleInit } from '@nestjs/common';
import { promises as fs, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import sharp from 'sharp';
import { PhotosGateway } from './photos.gateway';

export interface Frame {
  screen: string;
  url: string; // served path, with a version query so screens drop the old one
  file: string; // absolute path on disk
  width: number;
  height: number;
  updatedAt: string;
}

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
    this.gateway.framesProvider = () => this.publicList();
  }

  get(screen: string): Frame | null {
    return this.frames[screen] ?? null;
  }

  /** What the browser needs (no disk paths). */
  publicList() {
    const out: Record<string, { url: string; width: number; height: number }> = {};
    for (const [k, f] of Object.entries(this.frames)) {
      out[k] = { url: f.url, width: f.width, height: f.height };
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

    const frame: Frame = {
      screen,
      url: `/frames/${fileName}?v=${Date.now()}`,
      file,
      width: info.width,
      height: info.height,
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
