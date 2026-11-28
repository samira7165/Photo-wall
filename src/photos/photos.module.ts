import { Module } from '@nestjs/common';
import { PhotosController } from './photos.controller';
import { PhotosService } from './photos.service';
import { PhotosGateway } from './photos.gateway';
import { HotFolderService } from './hot-folder.service';
import { FramesService } from './frames.service';
import { PrintService } from './print.service';
import { PrintAgentGateway } from './print-agent.gateway';
import { FramesController } from './frames.controller';
import { AdminAuthController } from '../auth/admin-auth';

@Module({
  controllers: [PhotosController, FramesController, AdminAuthController],
  providers: [PhotosService, PhotosGateway, HotFolderService, FramesService, PrintService, PrintAgentGateway],
})
export class PhotosModule {}
