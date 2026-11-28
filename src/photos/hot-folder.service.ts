import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { FSWatcher, watch } from 'chokidar';
import { promises as fs, existsSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { PhotosService } from './photos.service';

/**
 * DSLR support: point your tethering software (Canon EOS Utility,
 * Nikon Camera Control, digiCamControl, Lightroom tether...) at HOT_FOLDER.
 * Every new JPEG that lands there is shown on the 5 screens automatically.
 */
@Injectable()
export class HotFolderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HotFolderService.name);
  private watcher?: FSWatcher;

  constructor(private readonly photos: PhotosService) {}

  onModuleInit() {
    const folder = process.env.HOT_FOLDER ?? './hotfolder';
    if (!folder) return;
    const dir = resolve(folder);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

    this.watcher = watch(dir, {
      ignoreInitial: true,
      depth: 0,
      // Wait until the camera has finished writing the file.
      awaitWriteFinish: { stabilityThreshold: 800, pollInterval: 100 },
    });

    this.watcher.on('add', async (path) => {
      if (!/\.(jpe?g|png|webp|heic)$/i.test(path)) return; // RAW files are skipped; shoot RAW+JPEG
      try {
        const buf = await fs.readFile(path);
        await this.photos.ingest(buf, 'dslr');
      } catch (e) {
        this.logger.error(`Could not process ${path}: ${(e as Error).message}`);
      }
    });

    this.logger.log(`Watching DSLR hot folder: ${dir}`);
  }

  async onModuleDestroy() {
    await this.watcher?.close();
  }
}
