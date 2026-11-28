import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { FramesService, SCREEN_IDS } from './frames.service';
import { PhotosService } from './photos.service';
import { PrintService } from './print.service';
import { AdminGuard } from '../auth/admin-auth';

function checkScreen(screen: string) {
  if (!SCREEN_IDS.includes(screen)) throw new BadRequestException('Screen must be 1 to 5');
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
      return { url: f.url, width: f.width, height: f.height };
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

  /** Print the live photo (or `photoId`) inside screen N's frame, then clear the screens. */
  @Post('print/:screen')
  async print(@Param('screen') screen: string, @Body() body: { photoId?: string }) {
    checkScreen(screen);
    const photo = body?.photoId ? this.photos.get(body.photoId) : this.photos.latest();
    if (!photo) throw new BadRequestException('There is no photo to print yet.');
    try {
      const result = await this.printer.print(photo, screen);
      // Printed: take the photo off the screens so they show only the empty frames for the next guest.
      this.photos.clear();
      return result;
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
