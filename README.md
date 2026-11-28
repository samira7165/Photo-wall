# 📸 Photo Wall (NestJS)

![Preview](docs/preview.png)

Take a photo with a phone, upload one, or shoot with a DSLR. The photo shows up right away on **5 screens**, and each screen puts it in a **different template**.

| Screen | Template | Look |
|---|---|---|
| 1 | `poster`   | Big headline, framed photo, tagline |
| 2 | `magazine` | Full-bleed cover with masthead, cover lines and barcode |
| 3 | `polaroid` | Tilted instant photo with tape and a handwritten caption |
| 4 | `neon`     | Dark stage with a glowing, spinning border |
| 5 | `ticket`   | Boarding pass with passenger fields and barcode stub |

All text and colours are placeholders ("YOUR BRAND"). No client branding is included.

## Run it

```bash
npm install
npm run build
npm run start:prod        # or: npm run start:dev  (auto-reload while coding)
```

When it starts, the terminal prints links using your computer's Wi-Fi IP, for example:

```
Capture / upload : http://192.168.0.10:3000/
Preview all 5    : http://192.168.0.10:3000/wall.html
Screen 1..5      : http://192.168.0.10:3000/screen.html?id=1 ... id=5
```

## Event setup

1. **Server laptop**: run the app. Keep everything on the same Wi-Fi or router.
2. **5 screens**: on each screen's PC, mini-PC or smart-TV browser, open `screen.html?id=1` through `id=5`. Click once to go full screen. The templates are portrait (9:16), so mount the TVs vertically. On a landscape display the template is letterboxed.
   - Tip: Chrome kiosk mode → `chrome --kiosk "http://SERVER-IP:3000/screen.html?id=3"`
   - One PC driving several monitors: open one kiosk window per monitor with `--window-position`.
3. **Phone**: open `http://SERVER-IP:3000/` → **Take photo** (opens the camera) → **Show on screens**.
4. **DSLR**: tether the camera to the server laptop (Canon EOS Utility, Nikon Camera Control / NX Tether, digiCamControl, or Lightroom tethered capture). Set the software's save folder to `./hotfolder`. Each new JPEG goes to the screens automatically.
   - Shoot **JPEG** or **RAW+JPEG**. RAW files are skipped.
   - To use a different folder, set `HOT_FOLDER=/path/to/folder`.

From the capture page you can also tap any **recent photo** to put it back on the screens, or press **Clear screens** to show the idle "Strike a pose!" state.

## Frames and printing

1. Open **`http://SERVER-IP:3000/admin`**. Upload one frame per screen: a **PNG with a transparent window** where the photo goes. Prints are always **1200 × 1800 px (4×6" at 300 dpi)**, so design frames at exactly that size; other sizes are resized and cropped to fit, and a landscape frame becomes 1800 × 1200. The print picks the printer's 4×6" paper by size (on the HiTi P525L that is "6x4 / 152x100mm", which includes bleed), skips split and combo media, and fills the sheet edge to edge. Dye-sub printers like the HiTi are always borderless; on an inkjet, turn on borderless in the printer's Windows settings. The frame shows on that screen right away. A screen with no frame keeps its built-in template.
2. On the same page, pick the printer (**HiTi P525** for the photo printer, or leave it on the system default) and press **Save printer**. To check which paper a printer would use without printing: `powershell -ExecutionPolicy Bypass -File scripts\print-image.ps1 -Path frames\screen-1.png -Printer "HiTi P525" -DryRun`.
3. On the capture page, the **Print 1–5** buttons print the live photo inside that screen's frame. Printing runs on the server laptop with no print dialog. The buttons are not shown on the screens.

The photo is cropped to fill the frame, the same way on screen and on paper. Each printed image is also saved in `prints/`.

## Printing when the site is hosted online (print helper)

A hosted server (Hostinger, Render, ...) can't reach a printer plugged into a laptop at the venue. The print helper fixes that: it runs on the laptop with the printer, stays connected to the website, and prints every job from the capture page's **Print** buttons.

1. **On the server**, set the environment variable `PRINT_AGENT_KEY` to a long random value. With it set, the server sends prints to the helper instead of printing itself. Leave it unset when the app runs on the printer laptop.
2. **On the printer laptop** (Node.js and this project folder with `npm install` done), double-click **`Start print helper.bat`** or run `npm run print-agent`. The first time, it asks for the website address and the key and saves them in `print-agent.config.json`. Keep the window open during the event; it reconnects by itself if the internet drops.
3. On the admin page, the Printer section shows **Print helper connected** and lists the laptop's printers. Pick **HiTi P525** and press **Save printer**.

The capture page shows **Printer online / Printer offline** next to Print, and the Print buttons are disabled while the helper is offline.

Test without paper: `npm run print-agent -- --dry-run` receives jobs and picks the paper but prints nothing. To force a printer on the laptop side, add `--printer "HiTi P525"`.

## Customise

**Text and colours**: edit `config/wall.config.json` and refresh the screens. You don't need to restart.

```json
"brandName": "YOUR BRAND",
"colors": { "primary": "#3b2bd9", "secondary": "#8a5cff", "accent": "#ffd23f" },
"screens": { "1": { "template": "poster", "headline": "READY. SET. GO!", "tagline": "..." } }
```

You can switch which template a screen uses with `"template"`. For example, two screens can both use `neon`.

**New template**: add a function to `TEMPLATES` in `public/templates.js` and its CSS to `public/templates.css`, then set `"template": "yourName"` in the config. Size everything in `cqw`/`cqh` (percent of the 9:16 stage) so it scales to any display.

## How it works

```
Phone / laptop ──POST /api/photos──┐
DSLR → hotfolder ──(chokidar)──────┤
                                   ▼
                     PhotosService (sharp: fix rotation, resize to 1800px, save JPEG)
                                   │
                          PhotosGateway (socket.io) ── emit "photo" ──► Screens 1–5
```

- `src/photos/photos.controller.ts`: REST API (upload, list, re-show, clear, config)
- `src/photos/photos.service.ts`: image processing and history (`uploads/history.json`)
- `src/photos/photos.gateway.ts`: WebSocket broadcast. A screen that reconnects gets the current photo.
- `src/photos/hot-folder.service.ts`: DSLR folder watcher
- `public/`: capture page, screen page, preview wall, templates, bundled fonts

### API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/photos` | multipart, field `photo` (max 60 MB) |
| GET | `/api/photos` | history, newest first |
| GET | `/api/photos/latest` | current photo |
| POST | `/api/photos/:id/show` | put an older photo back on screen |
| POST | `/api/screens/clear` | idle state |
| GET | `/api/config` | template config |

## Notes

- Big DSLR files are resized on the server, so the screens load the photo instantly and all five change at the same moment.
- Fonts (Anton, Caveat, Inter, all SIL Open Font License) are bundled in `public/fonts`, so it works with **no internet**.
- There's no login. Run it on a private event network, not the public internet.
