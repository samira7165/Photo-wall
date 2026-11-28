import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { execFile } from 'child_process';
import { promises as fs, existsSync, mkdirSync } from 'fs';
import { basename, join } from 'path';
import { promisify } from 'util';
import sharp from 'sharp';
import { FramesService } from './frames.service';
import { Photo, UPLOAD_DIR } from './photos.service';

const run = promisify(execFile);
const PRINTS_DIR = join(process.cwd(), 'prints');
const SETTINGS_FILE = join(process.cwd(), 'config', 'print.json');
const PS_SCRIPT = join(process.cwd(), 'scripts', 'print-image.ps1');
const isWindows = process.platform === 'win32';

export interface PrintSettings {
  printer: string; // '' = system default printer
}

/** Puts a photo behind a screen's frame and sends it to the printer, with no dialog. */
@Injectable()
export class PrintService implements OnModuleInit {
  private readonly logger = new Logger(PrintService.name);
  private settings: PrintSettings = { printer: '' };

  constructor(private readonly frames: FramesService) {}

  async onModuleInit() {
    if (!existsSync(PRINTS_DIR)) mkdirSync(PRINTS_DIR, { recursive: true });
    try {
      this.settings = { ...this.settings, ...JSON.parse(await fs.readFile(SETTINGS_FILE, 'utf8')) };
    } catch {
      /* defaults */
    }
  }

  getSettings() {
    return this.settings;
  }

  async setSettings(s: Partial<PrintSettings>) {
    this.settings = { ...this.settings, printer: String(s.printer ?? '') };
    await fs.writeFile(SETTINGS_FILE, JSON.stringify(this.settings, null, 2));
    return this.settings;
  }

  async listPrinters(): Promise<{ printers: string[]; default: string }> {
    try {
      if (isWindows) {
        const ps =
          'Add-Type -AssemblyName System.Drawing;' +
          '$d=(New-Object System.Drawing.Printing.PrinterSettings).PrinterName;' +
          '@{printers=@([System.Drawing.Printing.PrinterSettings]::InstalledPrinters);default=$d}|ConvertTo-Json -Compress';
        const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 20000 });
        const j = JSON.parse(stdout);
        return { printers: [].concat(j.printers ?? []), default: j.default ?? '' };
      }
      const [{ stdout: list }, def] = await Promise.all([
        run('lpstat', ['-e']),
        run('lpstat', ['-d']).catch(() => ({ stdout: '' })),
      ]);
      return {
        printers: list.split('\n').map((s) => s.trim()).filter(Boolean),
        default: (def.stdout.split(':')[1] ?? '').trim(),
      };
    } catch (e) {
      this.logger.warn(`Could not list printers: ${(e as Error).message}`);
      return { printers: [], default: '' };
    }
  }

  /** Photo cover-fitted into the frame's size, frame on top. Same crop the screen shows. */
  async compose(photo: Photo, screen: string): Promise<string> {
    const frame = this.frames.get(screen);
    if (!frame) throw new Error(`Screen ${screen} has no frame yet. Upload one on the admin page.`);

    const photoPath = join(UPLOAD_DIR, basename(photo.url));
    const out = join(PRINTS_DIR, `${Date.now()}-screen${screen}-${photo.id.slice(0, 8)}.jpg`);
    const bg = await sharp(photoPath).resize(frame.width, frame.height, { fit: 'cover', position: 'centre' }).toBuffer();
    await sharp(bg)
      .composite([{ input: frame.file }])
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 95 })
      .toFile(out);
    return out;
  }

  async print(photo: Photo, screen: string) {
    const file = await this.compose(photo, screen);
    const printer = this.settings.printer;
    let detail = '';
    if (isWindows) {
      const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS_SCRIPT, '-Path', file];
      if (printer) args.push('-Printer', printer);
      try {
        const { stdout } = await run('powershell.exe', args, { timeout: 60000 });
        detail = stdout.trim();
      } catch (e) {
        const err = e as { stderr?: string; message: string };
        const msg = (err.stderr || err.message).split('\n').find((l) => l.trim()) || 'Printing failed';
        throw new Error(msg.replace(PS_SCRIPT, '').replace(/^\s*:\s*/, '').trim() || 'Printing failed');
      }
    } else {
      await run('lp', [...(printer ? ['-d', printer] : []), '-o', 'media=4x6', '-o', 'fit-to-page', file], { timeout: 60000 });
    }
    this.logger.log(`Printed screen ${screen} (${basename(file)}): ${detail || printer || 'default printer'}`);
    return { ok: true, screen, printer: printer || 'default printer', detail, file: `/prints/${basename(file)}` };
  }
}
