import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { createHash, timingSafeEqual } from 'crypto';
import { Namespace, Socket } from 'socket.io';
import { PhotosGateway } from './photos.gateway';

/** Set on the server (e.g. Hostinger / Render) to send prints to the print helper instead of a local printer. */
/** Spaces and wrapping quotes are almost always pasting mistakes: ignore them. */
export const cleanKey = (v: unknown) => String(v ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
/** First 2 characters + length, safe to show in logs so both sides can be compared. */
export const maskKey = (k: string) => (k ? `${k.slice(0, 2)}${'•'.repeat(Math.max(0, k.length - 2))} (${k.length} characters)` : '(not set)');
export const AGENT_KEY = cleanKey(process.env.PRINT_AGENT_KEY);
export const agentMode = () => AGENT_KEY.length > 0;

export interface AgentInfo {
  id: string;
  name: string;
  printers: string[];
  default: string;
  since: string;
}

export interface PrinterStatus {
  mode: 'agent' | 'local';
  online: boolean;
  agent: string | null;
}

export interface AgentJob {
  id: string;
  screen: string;
  printer: string;
  filename: string;
  adjust: { scale: number; offsetX: number; offsetY: number };
  image: Buffer;
}

const same = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/**
 * The print helper (scripts/print-agent.js) runs on the computer the photo printer is plugged
 * into and connects here with the secret key. Print jobs are pushed to it and it answers with
 * the result.
 */
@WebSocketGateway({ namespace: 'print-agent', cors: { origin: '*' } })
export class PrintAgentGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger('PrintHelper');
  private readonly agents = new Map<string, { socket: Socket; info: AgentInfo }>();

  @WebSocketServer()
  ns!: Namespace;

  constructor(private readonly screens: PhotosGateway) {}

  afterInit(ns: Namespace) {
    ns.use((socket, next) => {
      const key = String(socket.handshake.auth?.key ?? '');
      if (!agentMode()) return next(new Error('Print helper is not enabled on this server (PRINT_AGENT_KEY is not set).'));
      if (!key || !same(cleanKey(key), AGENT_KEY)) return next(new Error('Wrong print helper key.'));
      next();
    });
  }

  handleConnection(socket: Socket) {
    const a = socket.handshake.auth ?? {};
    const info: AgentInfo = {
      id: socket.id,
      name: String(a.name || 'Print helper').slice(0, 80),
      printers: Array.isArray(a.printers) ? a.printers.map(String).slice(0, 50) : [],
      default: String(a.default || ''),
      since: new Date().toISOString(),
    };
    this.agents.set(socket.id, { socket, info });
    // The helper can refresh its printer list at any time.
    socket.on('printers', (p: { printers?: string[]; default?: string }) => {
      info.printers = Array.isArray(p?.printers) ? p.printers.map(String).slice(0, 50) : info.printers;
      info.default = String(p?.default ?? info.default);
    });
    this.logger.log(`Connected: ${info.name} (${info.printers.length} printers)`);
    this.screens.broadcastPrinter(this.status());
  }

  handleDisconnect(socket: Socket) {
    const a = this.agents.get(socket.id);
    this.agents.delete(socket.id);
    if (a) this.logger.warn(`Disconnected: ${a.info.name}`);
    this.screens.broadcastPrinter(this.status());
  }

  /** The most recently connected helper handles the prints. */
  private current() {
    return [...this.agents.values()].pop() ?? null;
  }

  info(): AgentInfo | null {
    return this.current()?.info ?? null;
  }

  status(): PrinterStatus {
    if (!agentMode()) return { mode: 'local', online: true, agent: null };
    const a = this.current();
    return { mode: 'agent', online: !!a, agent: a?.info.name ?? null };
  }

  /** Ask the helper for a fresh printer list (falls back to the one it sent when connecting). */
  async printers(): Promise<{ printers: string[]; default: string }> {
    const a = this.current();
    if (!a) return { printers: [], default: '' };
    try {
      const r = await a.socket.timeout(15000).emitWithAck('list-printers');
      if (r && Array.isArray(r.printers)) {
        a.info.printers = r.printers.map(String);
        a.info.default = String(r.default ?? '');
      }
    } catch {
      /* use the cached list */
    }
    return { printers: a.info.printers, default: a.info.default };
  }

  async send(job: AgentJob): Promise<{ printer: string; detail: string }> {
    const a = this.current();
    if (!a) {
      throw new Error('Printer offline: the print helper is not connected. Start it on the computer the printer is plugged into.');
    }
    let res: { ok?: boolean; error?: string; printer?: string; detail?: string };
    try {
      res = await a.socket.timeout(120000).emitWithAck('job', job);
    } catch {
      throw new Error('The print helper did not answer in time. Check the printer computer.');
    }
    if (!res?.ok) throw new Error(res?.error || 'Printing failed on the printer computer.');
    return { printer: res.printer || job.printer || 'default printer', detail: res.detail || '' };
  }
}
