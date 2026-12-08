/*
 * The 5 screen templates. Each one is a function that gets the photo URL
 * (or null when idle) plus its text from config/wall.config.json and
 * returns HTML. Styling lives in templates.css.
 *
 * To add a template: write a new function here, add its CSS, and set
 * "template": "<name>" for a screen in wall.config.json.
 */
(function () {
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const photoOrIdle = (url) =>
    url
      ? `<img class="photo" src="${esc(url)}" alt="">`
      : `<div class="idle"><div class="idle-icon">📸</div><div>Strike a pose!</div></div>`;

  const today = () =>
    new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
  const now = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  const TEMPLATES = {
    /* 1 ── Classic poster: big headline, framed photo, tagline */
    poster: (url, s, cfg) => `
      <div class="t-poster">
        <div class="shape shape-a"></div><div class="shape shape-b"></div>
        <div class="brand">${esc(cfg.brandName)}</div>
        <h1>${esc(s.headline)}</h1>
        <div class="frame">${photoOrIdle(url)}</div>
        <p class="tagline">${esc(s.tagline)}</p>
        <div class="footer"><span>${esc(cfg.eventName)}</span><span>${esc(cfg.hashtag)}</span></div>
      </div>`,

    /* 2 ── Magazine cover: full-bleed photo, masthead, cover lines */
    magazine: (url, s, cfg) => `
      <div class="t-magazine">
        <div class="bleed">${photoOrIdle(url)}</div>
        <div class="shade"></div>
        <div class="top">
          <div class="issue">${esc(cfg.brandName)} · ${today()}</div>
          <h1>${esc(s.headline)}</h1>
        </div>
        <ul class="lines">${(s.coverLines || []).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
        <div class="bottom">
          <p class="tagline">${esc(s.tagline)}</p>
          <div class="barcode"></div>
          <div class="tag">${esc(cfg.hashtag)}</div>
        </div>
      </div>`,

    /* 3 ── Polaroid: tilted instant photo with handwritten caption */
    polaroid: (url, s, cfg) => `
      <div class="t-polaroid">
        <div class="dots"></div>
        <h1>${esc(s.headline)}</h1>
        <div class="pol">
          <div class="tape"></div>
          <div class="pic">${photoOrIdle(url)}</div>
          <div class="caption">${esc(cfg.eventName)} ♥</div>
        </div>
        <p class="tagline">${esc(s.tagline)}</p>
        <div class="brand">${esc(cfg.brandName)}</div>
      </div>`,

    /* 4 ── Neon: dark stage, glowing animated border */
    neon: (url, s, cfg) => `
      <div class="t-neon">
        <div class="glow g1"></div><div class="glow g2"></div>
        <div class="brand">${esc(cfg.brandName)}</div>
        <h1>${esc(s.headline)}</h1>
        <div class="ring"><div class="inner">${photoOrIdle(url)}</div></div>
        <p class="tagline">${esc(s.tagline)}</p>
        <div class="footer">${esc(cfg.hashtag)}</div>
      </div>`,

    /* 5 ── Boarding pass / ticket */
    ticket: (url, s, cfg) => `
      <div class="t-ticket">
        <div class="brand">${esc(cfg.brandName)}</div>
        <div class="card">
          <div class="head"><span>${esc(s.headline)}</span><span>✈</span></div>
          <div class="pic">${photoOrIdle(url)}</div>
          <div class="grid">
            <div><label>Passenger</label><b>Guest Star</b></div>
            <div><label>Seat</label><b>1A</b></div>
            <div><label>From</label><b>HERE</b></div>
            <div><label>To</label><b>ANYWHERE</b></div>
            <div><label>Date</label><b>${today()}</b></div>
            <div><label>Boarding</label><b>${now()}</b></div>
          </div>
          <div class="perf"></div>
          <div class="stub">
            <div class="barcode"></div>
            <div class="dest">${esc(s.tagline)}</div>
          </div>
        </div>
        <div class="footer">${esc(cfg.eventName)} · ${esc(cfg.hashtag)}</div>
      </div>`,
  };

  function applyColors(el, colors) {
    for (const [k, v] of Object.entries(colors || {})) el.style.setProperty(`--${k}`, v);
  }

  /* Uploaded frame from the admin page. Sized to the frame's own shape and
     centred in the 9:16 stage. The photo is cropped to fill it, the same way the print is.
     With no photo (after a print or Clear) only the empty frame shows. */
  const framed = (url, frame) => {
    const w = Number(frame.width) || 9, h = Number(frame.height) || 16;
    const win = frame.window;
    // Solid frame: photo cropped into the frame's photo box, on top, border left uncovered.
    const photo = !url ? '' : win
      ? `<img class="photo in-window" src="${esc(url)}" alt="" style="left:${(win.left / w) * 100}%;top:${(win.top / h) * 100}%;width:${(win.width / w) * 100}%;height:${(win.height / h) * 100}%">`
      : `<img class="photo" src="${esc(url)}" alt="">`;
    return `
      <div class="t-frame">
        <div class="fbox" style="aspect-ratio:${w} / ${h};width:min(100cqw, 100cqh * ${w} / ${h})">
          ${win ? '' : photo}
          <img class="overlay" src="${esc(frame.url)}" alt="">
          ${win ? photo : ''}
        </div>
      </div>`;
  };

  window.PhotoWall = {
    render(el, screenId, cfg, photoUrl, frames) {
      const frame = frames && frames[String(screenId)];
      if (frame) {
        applyColors(el, cfg.colors);
        el.innerHTML = framed(photoUrl, frame);
        return;
      }
      const s = cfg.screens[String(screenId)] || cfg.screens['1'];
      const fn = TEMPLATES[s.template] || TEMPLATES.poster;
      applyColors(el, cfg.colors);
      el.innerHTML = fn(photoUrl, s, cfg);
    },
    templates: Object.keys(TEMPLATES),
  };
})();
