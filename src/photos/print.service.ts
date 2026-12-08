import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { execFile } from 'child_process';
import { promises as fs, existsSync, mkdirSync } from 'fs';
import { basename, join } from 'path';
import { promisify } from 'util';
import sharp from 'sharp';
import { FramesService } from './frames.service';
import { Photo, UPLOAD_DIR } from './photos.service';
import { PhotosGateway } from './photos.gateway';
import { PrintAgentGateway, agentMode } from './print-agent.gateway';

const run = promisify(execFile);
const PRINTS_DIR = join(process.cwd(), 'prints');
const SETTINGS_FILE = join(process.cwd(), 'config', 'print.json');
const PS_SCRIPT = join(process.cwd(), 'scripts', 'print-image.ps1');
const isWindows = process.platform === 'win32';

export interface PrintSettings {
  printer: string; // '' = system default printer
  /** Fine-tune for printers that trim unevenly: size in %, offsets in mm (+ = right / down). */
  scale: number;
  offsetX: number;
  offsetY: number;
}

const num = (v: unknown, def: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

const NO_PRINTER_HERE =
  'This server has no printer. Set PRINT_AGENT_KEY on the server and run the print helper ' +
  '(npm run print-agent) on the computer the printer is plugged into.';

/**
 * Puts a photo behind a screen's frame and prints it with no dialog.
 * - Local mode (default): prints on this computer's printer.
 * - Helper mode (PRINT_AGENT_KEY set, e.g. on Hostinger): sends the print to the print helper
 *   running on the computer the printer is plugged into.
 */
@Injectable()
export class PrintService implements OnModuleInit {
  private readonly logger = new Logger(PrintService.name);
  private settings: PrintSettings = { printer: '', scale: 100, offsetX: 0, offsetY: 0 };

  constructor(
    private readonly frames: FramesService,
    private readonly agent: PrintAgentGateway,
    private readonly screens: PhotosGateway,
  ) {}

  async onModuleInit() {
    this.screens.printerProvider = () => this.agent.status();
    this.logger.log(agentMode() ? 'Printing via the print helper (PRINT_AGENT_KEY is set)' : 'Printing on this computer');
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
    const cur = this.settings;
    this.settings = {
      printer: s.printer !== undefined ? String(s.printer) : cur.printer,
      scale: s.scale !== undefined ? num(s.scale, 100, 80, 120) : cur.scale,
      offsetX: s.offsetX !== undefined ? num(s.offsetX, 0, -20, 20) : cur.offsetX,
      offsetY: s.offsetY !== undefined ? num(s.offsetY, 0, -20, 20) : cur.offsetY,
    };
    await fs.writeFile(SETTINGS_FILE, JSON.stringify(this.settings, null, 2));
    return this.settings;
  }

  status() {
    return this.agent.status();
  }

  async listPrinters(): Promise<{ printers: string[]; default: string; helper?: { online: boolean; name: string | null } }> {
    if (agentMode()) {
      const info = this.agent.info();
      const list = await this.agent.printers();
      return { ...list, helper: { online: !!info, name: info?.name ?? null } };
    }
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

  /**
   * Photo in screen N's frame, as a full-size JPEG (1200 x 1800 for portrait frames).
   * Solid frame: photo cropped to the frame's photo box and laid on top of it, so the border
   * stays uncovered. Transparent-window frame: photo fills the frame, frame on top.
   */
  async render(photo: Photo, screen: string): Promise<Buffer> {
    const frame = this.frames.get(screen);
    if (!frame) throw new Error(`Screen ${screen} has no frame yet. Upload one on the admin page.`);

    const photoPath = join(UPLOAD_DIR, basename(photo.url));
    const win = frame.window;
    if (win) {
      const pic = await sharp(photoPath)
        .rotate()
        .resize(win.width, win.height, { fit: 'cover', position: 'centre' })
        .toBuffer();
      return fillEdgeSlivers(
        sharp(frame.file).composite([{ input: pic, left: win.left, top: win.top }]).flatten({ background: '#ffffff' }),
      );
    }
    const bg = await sharp(photoPath).resize(frame.width, frame.height, { fit: 'cover', position: 'centre' }).toBuffer();
    return fillEdgeSlivers(sharp(bg).composite([{ input: frame.file }]).flatten({ background: '#ffffff' }));
  }

  /** Saves the framed photo in prints/ for the printer. */
  async compose(photo: Photo, screen: string): Promise<string> {
    const out = join(PRINTS_DIR, `${Date.now()}-screen${screen}-${photo.id.slice(0, 8)}.jpg`);
    await fs.writeFile(out, await this.render(photo, screen));
    return out;
  }

  async print(photo: Photo, screen: string) {
    if (agentMode() && !this.agent.status().online) {
      throw new Error('Printer offline: the print helper is not connected. Start it on the computer the printer is plugged into.');
    }
    const file = await this.compose(photo, screen);
    const { printer, scale, offsetX, offsetY } = this.settings;
    const adjust = { scale: scale ?? 100, offsetX: offsetX ?? 0, offsetY: offsetY ?? 0 };
    let detail = '';
    let usedPrinter = printer || 'default printer';

    if (agentMode()) {
      const r = await this.agent.send({
        id: `${photo.id}-${screen}-${Date.now()}`,
        screen,
        printer,
        filename: basename(file),
        adjust,
        image: await fs.readFile(file),
      });
      detail = r.detail;
      usedPrinter = r.printer;
    } else if (isWindows) {
      const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS_SCRIPT, '-Path', file];
      if (printer) args.push('-Printer', printer);
      args.push('-Scale', String(adjust.scale), '-OffsetX', String(adjust.offsetX), '-OffsetY', String(adjust.offsetY));
      try {
        const { stdout } = await run('powershell.exe', args, { timeout: 60000 });
        detail = stdout.trim();
      } catch (e) {
        const err = e as { stderr?: string; message: string };
        const msg = (err.stderr || err.message).split('\n').find((l) => l.trim()) || 'Printing failed';
        throw new Error(msg.replace(PS_SCRIPT, '').replace(/^\s*:\s*/, '').trim() || 'Printing failed');
      }
    } else {
      try {
        await run('lp', [...(printer ? ['-d', printer] : []), '-o', 'media=4x6', '-o', 'fit-to-page', file], { timeout: 60000 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(NO_PRINTER_HERE);
        throw new Error(((e as { stderr?: string }).stderr || (e as Error).message).trim() || 'Printing failed');
      }
    }
    this.logger.log(`Printed screen ${screen} (${basename(file)}): ${detail || usedPrinter}`);
    return { ok: true, screen, printer: usedPrinter, detail, file: `/prints/${basename(file)}` };
  }
}

/**
 * Frame exports often have a hairline of white (1-5 px) outside their coloured edge.
 * On paper that shows as a white line, and the print's bleed would stretch it further.
 * Each such sliver is painted with the line of colour just inside it. A design that is
 * genuinely white at the edge (white for more than a few px) is left as it is.
 */
async function fillEdgeSlivers(img: sharp.Sharp): Promise<Buffer> {
  const { data, info } = await img.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const MAX = 6;
  const isWhite = (x: number, y: number) => {
    const i = (y * W + x) * C;
    return data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235;
  };
  // Side = how to walk line k (0 = outermost) and its pixels.
  const sides = [
    { len: H, at: (k: number, t: number) => [k, t] }, // left
    { len: H, at: (k: number, t: number) => [W - 1 - k, t] }, // right
    { len: W, at: (k: number, t: number) => [t, k] }, // top
    { len: W, at: (k: number, t: number) => [t, H - 1 - k] }, // bottom
  ];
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
  }
  return sharp(data, { raw: { width: W, height: H, channels: C } }).jpeg({ quality: 95 }).toBuffer();
}

