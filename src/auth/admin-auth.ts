import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';

/**
 * Password-only protection for the admin page and admin API.
 * Set ADMIN_PASSWORD to change it (default: admin123). Changing it logs everyone out.
 */
export const ADMIN_COOKIE = 'pw_admin';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // stay logged in for 7 days

const password = () => process.env.ADMIN_PASSWORD || 'admin123';
const token = () => createHmac('sha256', password()).update('photo-wall-admin-session').digest('hex');
const sha = (s: string) => createHash('sha256').update(s).digest();

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function isAdmin(req: Request): boolean {
  const value = readCookie(req, ADMIN_COOKIE);
  return !!value && timingSafeEqual(sha(value), sha(token()));
}

export function checkPassword(input: string): boolean {
  return timingSafeEqual(sha(String(input ?? '')), sha(password()));
}

/** Put on any route that only the admin may call. */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    if (!isAdmin(ctx.switchToHttp().getRequest<Request>())) {
      throw new UnauthorizedException('Admin password required');
    }
    return true;
  }
}

@Controller('api/admin')
export class AdminAuthController {
  @Post('login')
  @HttpCode(200)
  login(@Body() body: { password?: string }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!body?.password) throw new BadRequestException('Enter the password');
    if (!checkPassword(body.password)) throw new UnauthorizedException('Wrong password');
    const https = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie(ADMIN_COOKIE, token(), { httpOnly: true, sameSite: 'lax', secure: https, maxAge: MAX_AGE_MS, path: '/' });
    return { ok: true };
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(ADMIN_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  me(@Req() req: Request) {
    return { admin: isAdmin(req) };
  }
}
