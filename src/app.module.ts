import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { PhotosModule } from './photos/photos.module';

@Module({
  imports: [
    // Processed photos -> /uploads/<file>.jpg
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'uploads'),
      serveRoot: '/uploads',
    }),
    // Frame overlays uploaded from the admin page -> /frames/screen-<n>.png
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'frames'),
      serveRoot: '/frames',
    }),
    // Finished print files (photo + frame) -> /prints/<file>.jpg
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'prints'),
      serveRoot: '/prints',
    }),
    // Capture page, admin page, screen pages, templates
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'public'),
      exclude: ['/api/(.*)', '/uploads/(.*)', '/frames/(.*)', '/prints/(.*)'],
      // Clean URLs: /admin, /wall, /screen?id=1 (the .html versions still work)
      serveStaticOptions: { extensions: ['html'] },
    }),
    PhotosModule,
  ],
})
export class AppModule {}
