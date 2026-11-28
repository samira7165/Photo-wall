import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PhotosService } from './photos.service';

@Controller('api')
export class PhotosController {
  constructor(private readonly photos: PhotosService) {}

  /** Template text + colours for the screens (edit config/wall.config.json). */
  @Get('config')
  config() {
    // Read on each request so edits show up after a screen refresh, no restart needed.
    return JSON.parse(
      readFileSync(join(process.cwd(), 'config', 'wall.config.json'), 'utf8'),
    );
  }

  @Get('photos/latest')
  latest() {
    return this.photos.latest();
  }

  @Get('photos')
  list() {
    return this.photos.list();
  }

  /** multipart/form-data with field `photo` (+ optional `source`). */
  @Post('photos')
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: 60 * 1024 * 1024 }, // DSLR JPEGs can be big
      fileFilter: (_req, file, cb) =>
        file.mimetype.startsWith('image/')
          ? cb(null, true)
          : cb(new BadRequestException('Only image files are allowed'), false),
    }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Body('source') source?: string,
  ) {
    if (!file) throw new BadRequestException('No photo received (field name must be "photo")');
    const src = source === 'phone' ? 'phone' : 'upload';
    try {
      return await this.photos.ingest(file.buffer, src);
    } catch {
      throw new BadRequestException('Could not read that image. Try a JPEG or PNG.');
    }
  }

  @Post('photos/:id/show')
  show(@Param('id') id: string) {
    const photo = this.photos.show(id);
    if (!photo) throw new NotFoundException();
    return photo;
  }

  @Delete('photos/:id')
  async remove(@Param('id') id: string) {
    if (!(await this.photos.remove(id))) throw new NotFoundException();
    return { ok: true };
  }

  @Post('screens/clear')
  clear() {
    this.photos.clear();
    return { ok: true };
  }
}
