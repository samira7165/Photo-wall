import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { FramesService, SCREEN_IDS } from './frames.service';
import { PhotosService } from './photos.service';
import { PrintService } from './print.service';
import { AdminGuard } from '../auth/admin-auth';

function checkScreen(screen: string) {
  if (!SCREEN_IDS.includes(screen)) throw new BadRequestException(`Screen must be 1 to ${SCREEN_IDS.length}`);
}

@Controller('api')
export class FramesController {
  constructor(
    private readonly frames: FramesService,
    private readonly photos: PhotosService,
    private readonly printer: PrintService,
  ) {}

  @Get('frames')
  list() {
    return this.frames.publicList();
  }

  /** multipart/form-data with field `frame` (PNG with a transparent window). */
  @UseGuards(AdminGuard)
  @Post('frames/:screen')
  @UseInterceptors(
    FileInterceptor('frame', {
      storage: memoryStorage(),
      limits: { fileSize: 40 * 1024 * 1024 },
      fileFilter: (_req, file, cb) =>
        file.mimetype.startsWith('image/')
          ? cb(null, true)
          : cb(new BadRequestException('Only image files are allowed'), false),
    }),
  )
  async upload(@Param('screen') screen: string, @UploadedFile() file: Express.Multer.File) {
    checkScreen(screen);
    if (!file) throw new BadRequestException('No frame received (field name must be "frame")');
    try {
      const f = await this.frames.save(screen, file.buffer);
      return { url: f.url, width: f.width, height: f.height, window: f.window ?? null };
    } catch {
      throw new BadRequestException('Could not read that image. Use a PNG.');
    }
  }

  @UseGuards(AdminGuard)
  @Delete('frames/:screen')
  async remove(@Param('screen') screen: string) {
    checkScreen(screen);
    await this.frames.remove(screen);
    return { ok: true };
  }

  /** Is printing available right now? (always yes locally; with the helper, only while it is connected) */
  @Get('print/status')
  printStatus() {
    return this.printer.status();
  }

  @UseGuards(AdminGuard)
  @Get('printers')
  printers() {
    return this.printer.listPrinters();
  }

  @UseGuards(AdminGuard)
  @Get('print/settings')
  printSettings() {
    return this.printer.getSettings();
  }

  @UseGuards(AdminGuard)
  @Put('print/settings')
  savePrintSettings(@Body() body: { printer?: string }) {
    return this.printer.setSettings(body ?? {});
  }

  /**
   * Admin: a photo in screen N's frame, full size, made on request (nothing extra is stored).
   * Downloads as a file; add ?view=1 to open it in the browser instead.
   */
  @UseGuards(AdminGuard)
  @Get('photos/:id/framed/:screen')
  async framed(
    @Param('id') id: string,
    @Param('screen') screen: string,
    @Query('view') view: string | undefined,
    @Res() res: Response,
  ) {
    checkScreen(screen);
    const photo = this.photos.get(id);
    if (!photo) throw new NotFoundException('That photo no longer exists.');
    let jpg: Buffer;
    try {
      jpg = await this.printer.render(photo, screen);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const stamp = photo.createdAt.slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
    const name = `photo-${stamp}-${photo.id.slice(0, 8)}-frame${screen}.jpg`;
    res.set({
      'Content-Type': 'image/jpeg',
      'Content-Disposition': `${view ? 'inline' : 'attachment'}; filename="${name}"`,
      'Cache-Control': 'no-store',
    });
    res.send(jpg);
  }

  /** Print the live photo (or `photoId`) inside screen N's frame. The photo stays on the screens. */
  @Post('print/:screen')
  async print(@Param('screen') screen: string, @Body() body: { photoId?: string }) {
    checkScreen(screen);
    const photo = body?.photoId ? this.photos.get(body.photoId) : this.photos.latest();
    if (!photo) throw new BadRequestException('There is no photo to print yet.');
    try {
      return await this.printer.print(photo, screen);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
