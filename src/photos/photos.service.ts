import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { promises as fs, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { PhotosGateway } from './photos.gateway';

export interface Photo {
  id: string;
  url: string;
  source: 'phone' | 'upload' | 'dslr';
  createdAt: string;
  width: number;
  height: number;
}

export const UPLOAD_DIR = join(process.cwd(), 'uploads');
const HISTORY_FILE = join(UPLOAD_DIR, 'history.json');
const MAX_EDGE = 1800; // big enough for a portrait screen, small enough to load instantly

@Injectable()
export class PhotosService implements OnModuleInit {
  private readonly logger = new Logger(PhotosService.name);
  private history: Photo[] = [];

  constructor(private readonly gateway: PhotosGateway) {}

  async onModuleInit() {
    if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });
    try {
      this.history = JSON.parse(await fs.readFile(HISTORY_FILE, 'utf8'));
    } catch {
      this.history = [];
    }
    this.gateway.latestProvider = () => this.latest();
  }

  latest(): Photo | null {
    return this.history[0] ?? null;
  }

  get(id: string): Photo | null {
    return this.history.find((p) => p.id === id) ?? null;
  }

  list(): Photo[] {
    return this.history;
  }

  /**
   * Takes raw bytes from a phone camera, file upload, or DSLR,
   * fixes EXIF rotation, shrinks huge DSLR files, saves a JPEG,
   * and pushes it to every screen.
   */
  async ingest(buffer: Buffer, source: Photo['source']): Promise<Photo> {
    const id = randomUUID();
    const fileName = `${Date.now()}-${id.slice(0, 8)}.jpg`;
    const outPath = join(UPLOAD_DIR, fileName);

    const info = await sharp(buffer, { failOn: 'none' })
      .rotate() // respect EXIF orientation (phones + DSLRs held vertically)
      .resize(MAX_EDGE, MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88, mozjpeg: true })
      .toFile(outPath);

    const photo: Photo = {
      id,
      url: `/uploads/${fileName}`,
      source,
      createdAt: new Date().toISOString(),
      width: info.width,
      height: info.height,
    };

    this.history.unshift(photo);
    this.history = this.history.slice(0, 200);
    await fs.writeFile(HISTORY_FILE, JSON.stringify(this.history, null, 2));

    this.logger.log(`New ${source} photo ${fileName} (${info.width}x${info.height})`);
    this.gateway.broadcastPhoto(photo);
    return photo;
  }

  /** Re-show an older photo on all screens. */
  show(id: string): Photo | null {
    const photo = this.history.find((p) => p.id === id);
    if (!photo) return null;
    this.history = [photo, ...this.history.filter((p) => p.id !== id)];
    void fs.writeFile(HISTORY_FILE, JSON.stringify(this.history, null, 2));
    this.gateway.broadcastPhoto(photo);
    return photo;
  }

  /** Put the screens back on their idle "Strike a pose" state. */
  clear() {
    this.gateway.broadcastClear();
  }
}
