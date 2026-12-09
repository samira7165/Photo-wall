#!/usr/bin/env node
/**
 * Builds "release/XR Print Helper.exe": the print helper as one Windows program that needs
 * nothing installed (no Node.js, no project folder). Copy it to the computer the printer is
 * plugged into and double-click it.
 *
 *   npm run build:helper
 *
 * How: esbuild bundles scripts/print-agent.js and socket.io-client into one file, Node's
 * single-executable-application feature packs it (plus print-image.ps1) into a blob, and
 * postject injects the blob into a copy of node.exe.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'build', 'helper');
const OUT_DIR = path.join(ROOT, 'release');
const EXE = path.join(OUT_DIR, 'XR Print Helper.exe');

if (process.platform !== 'win32') {
  console.error('Build this on Windows: the helper prints through Windows (PowerShell).');
  process.exit(1);
}
const step = (msg) => console.log(`\n▶ ${msg}`);
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });

fs.rmSync(BUILD, { recursive: true, force: true });
fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

step('Bundling the helper and socket.io-client');
const bundle = path.join(BUILD, 'print-agent.bundle.js');
require('esbuild').buildSync({
  entryPoints: [path.join(ROOT, 'scripts', 'print-agent.js')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  // Optional speed-ups of the websocket library; it works without them.
  external: ['bufferutil', 'utf-8-validate'],
  outfile: bundle,
  logLevel: 'warning',
});

step('Packing the bundle and the print script');
const blob = path.join(BUILD, 'sea-prep.blob');
const seaConfig = path.join(BUILD, 'sea-config.json');
fs.writeFileSync(
  seaConfig,
  JSON.stringify(
    {
      main: bundle,
      output: blob,
      disableExperimentalSEAWarning: true,
      useCodeCache: false,
      assets: { 'print-image.ps1': path.join(ROOT, 'scripts', 'print-image.ps1') },
    },
    null,
    2,
  ),
);
run(process.execPath, ['--experimental-sea-config', seaConfig]);

step('Making the .exe');
fs.rmSync(EXE, { force: true });
fs.copyFileSync(process.execPath, EXE);
// Through node itself (not the .cmd shim) so the space in the file name is passed intact.
// The two V8 flags stop postject's WebAssembly from running out of memory on Node 22+.
run(process.execPath, [
  '--no-wasm-dynamic-tiering',
  '--liftoff-only',
  path.join(ROOT, 'node_modules', 'postject', 'dist', 'cli.js'),
  EXE,
  'NODE_SEA_BLOB',
  blob,
  '--sentinel-fuse',
  'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
]);

fs.writeFileSync(
  path.join(OUT_DIR, 'README.txt'),
  [
    'XR Interactive - print helper',
    '',
    '1. Copy "XR Print Helper.exe" to the computer the photo printer is plugged into.',
    '2. Switch the printer on, then double-click "XR Print Helper.exe".',
    '   If Windows says "Windows protected your PC", click "More info" > "Run anyway".',
    '3. The first time it asks for:',
    '     Website address   e.g. https://livebeats.online',
    '     Print helper key  the same value as PRINT_AGENT_KEY on the server',
    '   They are saved in print-agent.config.json next to the .exe.',
    '   Typed a wrong key? The helper says "Wrong print helper key" and asks for it again.',
    '   To change the website, close the helper, delete that file and start it again.',
    '4. Keep the window open during the event. It reconnects by itself if the internet drops.',
    '',
  ].join('\r\n'),
);

const mb = (fs.statSync(EXE).size / 1024 / 1024).toFixed(0);
console.log(`\n✅ Built ${path.relative(ROOT, EXE)} (${mb} MB)\n`);
