import './env'; // first: loads .env before anything reads process.env
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { networkInterfaces } from 'os';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { SCREEN_IDS } from './photos/frames.service';
import { isAdmin } from './auth/admin-auth';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableCors();
  app.set('trust proxy', 1); // correct https detection behind Render / other proxies

  // Admin page needs the password; send visitors to /login first.
  app.use(['/admin', '/admin.html', '/submissions', '/submissions.html'], (req: Request, res: Response, next: NextFunction) =>
    isAdmin(req) ? next() : res.redirect('/login'),
  );
  // Already logged in? Skip the login page.
  app.use(['/login', '/login.html'], (req: Request, res: Response, next: NextFunction) =>
    isAdmin(req) ? res.redirect('/admin') : next(),
  );

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port, '0.0.0.0');

  // Print LAN addresses so phones / screen PCs on the same Wi-Fi can connect.
  const ips = Object.values(networkInterfaces())
    .flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => n!.address);
  const host = ips[0] ?? 'localhost';

  console.log('\n📸  Photo Wall is running');
  console.log(`   Capture / upload : http://${host}:${port}/`);
  console.log(`   Admin (frames)   : http://${host}:${port}/admin`);
  console.log(`   Preview all ${SCREEN_IDS.length}    : http://${host}:${port}/wall`);
  for (const i of SCREEN_IDS) {
    console.log(`   Screen ${i}         : http://${host}:${port}/screen?id=${i}`);
  }
  console.log('');
}
bootstrap();
