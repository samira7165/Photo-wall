import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { networkInterfaces } from 'os';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableCors();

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
  console.log(`   Preview all 5    : http://${host}:${port}/wall`);
  for (let i = 1; i <= 5; i++) {
    console.log(`   Screen ${i}         : http://${host}:${port}/screen?id=${i}`);
  }
  console.log('');
}
bootstrap();
