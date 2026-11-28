import { Module } from '@nestjs/common';
import { PhotosController } from './photos.controller';
import { PhotosService } from './photos.service';
import { PhotosGateway } from './photos.gateway';
import { HotFolderService } from './hot-folder.service';
import { FramesService } from './frames.service';
import { PrintService } from './print.service';
import { FramesController } from './frames.controller';

@Module({
  controllers: [PhotosController, FramesController],
  providers: [PhotosService, PhotosGateway, HotFolderService, FramesService, PrintService],
})
export class PhotosModule {}
