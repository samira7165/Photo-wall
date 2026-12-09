#!/usr/bin/env node
/**
 * XR Interactive – print helper
 *
 * Run this on the computer the photo printer (e.g. HiTi P525L) is plugged into, when the
 * website runs somewhere else (Hostinger, Render, ...). It stays connected to the website and
 * prints every job sent from the capture page's Print buttons, with no dialog.
 *
 *   npm run print-agent                     (asks for the website address and key the first time)
 *   npm run print-agent -- --server https://photowall.example.com --key YOUR_KEY [--printer "HiTi P525"]
 *   npm run print-agent -- --dry-run       (test: receives jobs and picks the paper, but prints nothing)
 *
 * Or, on a computer without this project: double-click "XR Print Helper.exe"
 * (built with `npm run build:helper`; needs nothing installed).
 *
 * Settings are saved in print-agent.config.json next to package.json.
 * The key must match PRINT_AGENT_KEY on the server.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { io } = require('socket.io-client');

// Packaged as a single .exe? Then settings live next to the .exe and the print script is inside it.
let sea = null;
try { sea = require('node:sea'); } catch { /* older Node: not packaged */ }
const PACKAGED = !!(sea && sea.isSea && sea.isSea());

const ROOT = PACKAGED ? path.dirname(process.execPath) : path.join(__dirname, '..');
const CONFIG_FILE = path.join(ROOT, 'print-agent.config.json');
const JOB_DIR = path.join(os.tmpdir(), 'xr-print-helper');
const PS_SCRIPT = PACKAGED ? path.join(JOB_DIR, 'print-image.ps1') : path.join(__dirname, 'print-image.ps1');
const isWindows = process.platform === 'win32';
const DRY_RUN = process.argv.includes('--dry-run');

const time = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const log = (...a) => console.log(`[${time()}]`, ...a);

function run(cmd, args, timeout = 90000) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stdout, stderr })) : resolve({ stdout, stderr }),
    ),
  );
}

// ── Settings ──────────────────────────────────────────────
function argsConfig() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    const m = a[i].match(/^--(server|key|printer|name)(?:=(.*))?$/);
    if (m) out[m[1]] = m[2] !== undefined ? m[2] : a[++i];
  }
  return out;
}

/** Spaces and wrapping quotes are almost always pasting mistakes (same rule as the server). */
const cleanKey = (v) => String(v || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((r) => rl.question(q, (ans) => { rl.close(); r(ans.trim()); }));
}

async function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* first run */ }
  const fromArgs = argsConfig();
  cfg = { ...cfg, ...fromArgs };
  if (process.env.PRINT_SERVER) cfg.server = cfg.server || process.env.PRINT_SERVER;
  if (process.env.PRINT_AGENT_KEY) cfg.key = cfg.key || process.env.PRINT_AGENT_KEY;

  let changed = Object.keys(fromArgs).length > 0;
  if (!cfg.server) { cfg.server = await ask('Website address (e.g. https://photowall.example.com): '); changed = true; }
  if (!cfg.key) { cfg.key = await ask('Print helper key (PRINT_AGENT_KEY on the server): '); changed = true; }
  cfg.key = cleanKey(cfg.key);
  cfg.server = String(cfg.server || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(cfg.server)) cfg.server = 'https://' + cfg.server;
  cfg.name = cfg.name || os.hostname();
  if (!cfg.key) await fatal('A key is required.');
  if (changed) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
    log(`Saved settings to ${path.basename(CONFIG_FILE)}`);
  }
  return cfg;
}

// ── Printers ──────────────────────────────────────────────
async function listPrinters() {
  try {
    if (isWindows) {
      const ps =
        'Add-Type -AssemblyName System.Drawing;' +
        '$d=(New-Object System.Drawing.Printing.PrinterSettings).PrinterName;' +
        '@{printers=@([System.Drawing.Printing.PrinterSettings]::InstalledPrinters);default=$d}|ConvertTo-Json -Compress';
      const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 20000);
      const j = JSON.parse(stdout);
      return { printers: [].concat(j.printers || []), default: j.default || '' };
    }
    const { stdout } = await run('lpstat', ['-e'], 20000);
    const def = await run('lpstat', ['-d'], 20000).catch(() => ({ stdout: '' }));
    return {
      printers: stdout.split('\n').map((s) => s.trim()).filter(Boolean),
      default: (def.stdout.split(':')[1] || '').trim(),
    };
  } catch (e) {
    log('Could not list printers:', e.message);
    return { printers: [], default: '' };
  }
}

async function printFile(file, printer, adjust = {}) {
  if (isWindows) {
    const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS_SCRIPT, '-Path', file];
    if (printer) args.push('-Printer', printer);
    const n = (v, d) => (Number.isFinite(Number(v)) ? String(Number(v)) : d);
    args.push('-Scale', n(adjust.scale, '100'), '-OffsetX', n(adjust.offsetX, '0'), '-OffsetY', n(adjust.offsetY, '0'));
    if (DRY_RUN) args.push('-DryRun');
    try {
      const { stdout } = await run('powershell.exe', args);
      return (DRY_RUN ? '[dry run, nothing printed] ' : '') + stdout.split(String.fromCharCode(10)).map((l) => l.trim()).filter(Boolean).join(' · ');
    } catch (e) {
      const msg = String(e.stderr || e.message).split('\n').find((l) => l.trim()) || 'Printing failed';
      throw new Error(msg.replace(PS_SCRIPT, '').replace(/^\s*:\s*/, '').trim() || 'Printing failed');
    }
  }
  if (DRY_RUN) return `[dry run] would send to ${printer || 'default printer'}`;
  await run('lp', [...(printer ? ['-d', printer] : []), '-o', 'media=4x6', '-o', 'fit-to-page', file]);
  return `Sent to ${printer || 'default printer'}`;
}

/** Stop with a message. A double-clicked .exe would close its window at once, so wait for Enter. */
async function fatal(msg) {
  console.error('');
  console.error(`❌ ${msg}`);
  if (PACKAGED) {
    console.error('');
    await ask('Press Enter to close.');
  }
  process.exit(1);
}

/**
 * Windows only, for as long as the helper runs:
 * - turns off "QuickEdit" in this window: otherwise a click inside it starts a text selection
 *   that freezes the helper, the website stops hearing from it and drops it ("ping timeout");
 * - keeps the computer from going to sleep (the screen may still turn off).
 * A small hidden PowerShell attached to this window does both and quits when the helper quits.
 */
function keepAlive() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class XrK {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr CreateFile(string n, uint a, uint s, IntPtr sa, uint c, uint f, IntPtr t);
  [DllImport("kernel32.dll")] public static extern bool GetConsoleMode(IntPtr h, out uint m);
  [DllImport("kernel32.dll")] public static extern bool SetConsoleMode(IntPtr h, uint m);
  [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);
}
'@
$h = [XrK]::CreateFile('CONIN$', 0xC0000000, 3, [IntPtr]::Zero, 3, 0, [IntPtr]::Zero)
$m = 0
if ([XrK]::GetConsoleMode($h, [ref]$m)) { [void][XrK]::SetConsoleMode($h, ($m -band (-bnot 0x40)) -bor 0x80) }
[void][XrK]::SetThreadExecutionState([uint32]'0x80000001')
while (Get-Process -Id ${process.pid}) { Start-Sleep -Seconds 30 }
`;
  try {
    const { spawn } = require('child_process');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { stdio: 'ignore' });
    child.on('error', () => {});
    process.on('exit', () => { try { child.kill(); } catch { /* already gone */ } });
  } catch { /* optional: the helper works without it */ }
}

// ── Main ──────────────────────────────────────────────────
(async () => {
  const cfg = await loadConfig();
  fs.mkdirSync(JOB_DIR, { recursive: true });
  // Packaged: unpack the print script from the .exe (refreshed every start, so it matches the .exe).
  if (PACKAGED) fs.writeFileSync(PS_SCRIPT, sea.getAsset('print-image.ps1', 'utf8'));
  const list = await listPrinters();
  if (isWindows) keepAlive();

  console.log('\n🖨️  XR Interactive print helper');
  console.log(`   Website  : ${cfg.server}`);
  console.log(`   Key      : ${cfg.key.slice(0, 2)}${'•'.repeat(Math.max(0, cfg.key.length - 2))} (${cfg.key.length} characters)`);
  console.log(`   Settings : ${CONFIG_FILE}   (delete this file to change the website or key)`);
  console.log(`   Printer  : ${cfg.printer || '(chosen on the admin page)'}${list.default ? `   · system default: ${list.default}` : ''}`);
  console.log(`   Printers : ${list.printers.join(', ') || 'none found'}`);
  if (DRY_RUN) console.log('   DRY RUN  : jobs are received but nothing is printed');
  console.log('   Keep this window open during the event. Press Ctrl+C to stop.\n');

  const socket = io(cfg.server + '/print-agent', {
    auth: { key: cfg.key, name: cfg.name, printers: list.printers, default: list.default },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });

  let lostAt = 0;
  socket.on('connect', () => {
    const away = lostAt ? ` again after ${Math.round((Date.now() - lostAt) / 1000)} s` : '';
    lostAt = 0;
    log(`✅ Connected${away}. Waiting for prints…`);
  });
  socket.on('disconnect', (reason) => {
    lostAt = Date.now();
    log(`⚠️  Disconnected (${reason}). Reconnecting…`);
    const why = {
      'ping timeout': 'No answer for about 45 s: the internet dropped, the computer slept, or this window was paused.',
      'transport close': 'The connection was closed: the website restarted (e.g. a new deploy) or the internet dropped.',
      'transport error': 'Network error: check the internet connection.',
      'io server disconnect': 'The website closed the connection.',
    }[reason];
    if (why) log(`   ${why}`);
    // socket.io does not retry by itself when the server ended the connection: do it here.
    if (reason === 'io server disconnect') setTimeout(() => { if (!socket.connected) socket.connect(); }, 2000);
  });
  socket.on('connect_error', async (e) => {
    log(`❌ Cannot connect: ${e.message}`);
    // Wrong key: stop retrying with it and ask for the right one, then save it.
    if (/Wrong print helper key/.test(e.message)) {
      socket.disconnect();
      console.log('');
      let key = '';
      while (!key) {
        key = cleanKey(await ask('Type the correct print helper key (PRINT_AGENT_KEY on the server) and press Enter: '));
      }
      cfg.key = key;
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
      log(`Saved the new key to ${path.basename(CONFIG_FILE)} (${key.length} characters). Connecting…`);
      socket.auth = { ...socket.auth, key };
      socket.connect();
      return;
    }
    if (/not enabled/.test(e.message)) {
      log(`   The website has no PRINT_AGENT_KEY set yet. Set it on the server; this helper keeps trying.`);
    }
    // When the server turns the helper away (no key yet, wrong key, restarting), socket.io
    // gives up for good. Keep trying, so fixing the server is enough: no helper restart needed.
    if (!socket.active) {
      log('   Trying again in 10 seconds…');
      setTimeout(() => { if (!socket.connected) socket.connect(); }, 10000);
    }
  });

  socket.on('list-printers', async (ack) => ack(await listPrinters()));

  // One print at a time, in the order they arrive.
  let queue = Promise.resolve();
  socket.on('job', (job, ack) => {
    queue = queue.then(async () => {
      const printer = cfg.printer || job.printer || '';
      const name = path.basename(String(job.filename || `${Date.now()}.jpg`)).replace(/[^\w.-]/g, '_');
      const file = path.join(JOB_DIR, name);
      log(`Printing screen ${job.screen} on ${printer || 'default printer'}…`);
      try {
        fs.writeFileSync(file, Buffer.from(job.image));
        const detail = await printFile(file, printer, job.adjust);
        log(`   ${detail || 'Sent.'}`);
        ack({ ok: true, printer: printer || list.default || 'default printer', detail });
      } catch (e) {
        log(`   ❌ ${e.message}`);
        ack({ ok: false, error: e.message });
      } finally {
        setTimeout(() => fs.rm(file, { force: true }, () => {}), 60000);
      }
    });
  });
})().catch((e) => fatal(e && e.message ? e.message : String(e)));
