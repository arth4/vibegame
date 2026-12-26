// ui.js — DOM overlays + HUD. Builds its own markup into a root element and
// reads Game state. main.js drives updateHud/updateDash/setMode each frame and
// calls showGameOver on death. Browser-only.

import { fmtTime } from './util.js';
import { CFG } from './config.js';
import { MUTATIONS, DEEP_CARDS } from './mutations.js';
import { cardFlavor, placeName } from './flavor.js';

export function createUI(root, game) {
  root.innerHTML = `
  <div id="bossbar" class="hidden"><div class="bosslabel">WARDEN</div><div class="bosstrack"><div class="bossfill"></div></div></div>
  <div id="hud" class="hidden">
    <div class="hud-left">
      <div class="hpbar"><div class="hpfill"></div><span class="hptext"></span></div>
      <div class="glowbar"><div class="glowfill"></div><span class="glowtext"></span></div>
      <div class="dimgtag hidden">DIM — healing · weak light · re-light at 40</div>
      <div class="hud-sub"><span class="lv"></span><span class="xpb"></span></div>
      <div class="beacon hidden">BEACON <span class="beacon-m"></span></div>
    </div>
    <div class="hud-right">
      <div class="time"></div>
      <div class="stat"><label>SCORE</label><span class="score"></span></div>
      <div class="stat beststat"><label>BEST</label><span class="best"></span></div>
      <div class="stat"><label>DEPTH</label><span class="depth"></span></div>
    </div>
    <div class="mute-tag hidden">MUTED</div>
  </div>
  <div id="dash" class="hidden"><div class="dashlabel">PHASE</div><div class="dashbar"><div class="dashfill"></div></div></div>
  <button id="pause-btn" class="hidden">&#10074;&#10074;</button>
  <div id="depth-toast"></div>

  <!-- Zone tutorial (touch only): shown at the start of a run, gone on the
       first touch. Behind the overlays (DOM order) so a card pick covers it. -->
  <div id="zone-hint" class="hidden">
    <div class="zh-line"></div>
    <span class="zh-label zh-move">MOVE</span>
    <span class="zh-label zh-dash">DASH</span>
  </div>

  <div id="title" class="overlay">
    <h1>GLOWWORM</h1>
    <p class="tag">Feed&nbsp;&middot;&nbsp;Glow&nbsp;&middot;&nbsp;Survive</p>
    <div class="best-title">BEST <span class="tb"></span></div>
    <div id="strand" class="hidden"></div>
    <div class="controls">
      <div><b>MOVE</b> WASD / Arrows</div>
      <div><b>DASH</b> Space / Shift</div>
      <div><b>PAUSE</b> P&nbsp;&nbsp;<b>MUTE</b> M</div>
      <div class="touch-only"><b>MOVE</b> drag on the left &nbsp;·&nbsp; <b>DASH</b> tap anywhere on the right</div>
    </div>
    <p class="deepdims">The deep dims — kills feed your light; in the dark you heal but strike weak</p>
    <div class="cta">CLICK or press <b>ENTER</b> to descend</div>
    <button id="fs-btn-title" class="fs-btn">&#9974; FULLSCREEN</button>
    <div class="build-tag">b42 · <span class="vinfo">–</span></div>
  </div>

  <div id="pause" class="overlay hidden">
    <h2>PAUSED</h2>
    <p class="lsub">P / Esc to resume &middot; M to mute</p>
    <p class="lsub touch-only">tap anywhere to resume</p>
    <button id="fs-btn-pause" class="fs-btn">&#9974; FULLSCREEN</button>
    <div class="vinfo">–</div>
  </div>

  <div id="levelup" class="overlay hidden">
    <h2>EVOLVE</h2>
    <p class="lsub">choose a mutation <span class="keys">[1&nbsp;/&nbsp;2&nbsp;/&nbsp;3]</span></p>
    <div class="cards"></div>
  </div>

  <!-- THE DEEP OFFERS (R37): the 5th Warden kill, once per run. Different
       voice from EVOLVE — the cave's gift, not your growth. -->
  <div id="deepchoice" class="overlay hidden">
    <h2>THE DEEP OFFERS</h2>
    <p class="lsub">take one — or keep your light <span class="keys">[1&nbsp;/&nbsp;2&nbsp;/&nbsp;3&nbsp;/&nbsp;4]</span></p>
    <div class="cards deepcards"></div>
  </div>

  <div id="gameover" class="overlay hidden">
    <h2 id="go-title">You faded into the dark</h2>
    <div id="go-cause" class="go-cause"></div>
    <div id="go-path" class="go-path"></div>
    <div class="stats"></div>
    <div class="cta">CLICK or press <b>ENTER</b> to descend again</div>
    <button id="fs-btn-over" class="fs-btn">&#9974; FULLSCREEN</button>
  </div>
  `;

  const q = (s) => root.querySelector(s);
  const el = {
    hud: q('#hud'), hpfill: q('.hpfill'), hptext: q('.hptext'),
    lv: q('.lv'), xpb: q('.xpb'), beacon: q('.beacon'), beaconM: q('.beacon-m'),
    time: q('.time'), score: q('.score'),
    best: q('.best'), depth: q('.depth'), muteTag: q('.mute-tag'),
    dash: q('#dash'), dashfill: q('.dashfill'),
    bossbar: q('#bossbar'), bossfill: q('.bossfill'),
    pauseBtn: q('#pause-btn'),
    title: q('#title'), titleBest: q('.tb'), strand: q('#strand'),
    glowfill: q('.glowfill'), glowtext: q('.glowtext'), dimgtag: q('.dimgtag'),
    pause: q('#pause'), levelup: q('#levelup'), cards: q('.cards'),
    deepchoice: q('#deepchoice'), deepcards: q('.deepcards'),
    gameover: q('#gameover'), goTitle: q('#go-title'), goCause: q('#go-cause'), goPath: q('#go-path'), stats: q('.stats'),
    toast: q('#depth-toast'), zoneHint: q('#zone-hint'),
  };

  const show = (node, on) => node.classList.toggle('hidden', !on);
  let lastMode = null;
  let relightT = -1; // ms timestamp of the last re-light (the RELIGHTED beat)

  // Desktop-site-mode detector (playtest b17): a touch device whose browser
  // reports a DESKTOP user agent is in "Desktop site" mode — the page lays
  // out at ~980px and every phone rule silently stops applying. Say so,
  // plainly, and say how to fix it.
  const ua = navigator.userAgent || '';
  const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window;
  if (coarse && !/Android|iPhone|iPad|iPod|Mobile/i.test(ua) && window.innerWidth >= 800) {
    const w = document.createElement('div');
    w.className = 'ua-warn';
    w.innerHTML = '⚠ <b>DESKTOP MODE</b> — your browser is rendering this page as a desktop site, which breaks the phone layout. Menu (⋮) → turn off <b>“Desktop site”</b> → reload.';
    el.title.prepend(w);
  }

  // Zone tutorial: on a fresh run, show the center line (MOVE | DASH) until
  // the first touch of that run. The world is HELD by game.start() itself
  // (game.holdOnStart, set in main.js) — this code is display-only. Once per
  // run (a later card pick must not re-show the line).
  let zhRunSeen = false;
  // relightT reset too: a re-light ≤1s before death must not flash RELIGHTED
  // on the fresh run (R37 QA N4).
  game.on('start', () => { zhRunSeen = false; relightT = -1; });
  window.addEventListener('pointerdown', (e) => {
    if (zhRunSeen && e.pointerType === 'touch' && el.zoneHint.classList.contains('hidden') === false) {
      el.zoneHint.classList.add('hidden');
      game.setHeld(false);
    }
  }, true);

  function setMode() {
    const m = game.mode;
    if (m === lastMode) return;
    lastMode = m;
    const inRun = m === 'playing' || m === 'paused' || m === 'levelup' || m === 'deepchoice';
    show(el.hud, inRun);
    show(el.dash, m === 'playing');
    show(el.pauseBtn, m === 'playing' || m === 'paused');
    show(el.title, m === 'title');
    show(el.pause, m === 'paused');
    show(el.levelup, m === 'levelup');
    show(el.deepchoice, m === 'deepchoice');
    show(el.gameover, m === 'gameover');
    // The hold itself is set synchronously in game.start() (main.js); here
    // we only show the line. Gated on the same static touch check so the
    // line and the hold always agree.
    if (m === 'playing' && !zhRunSeen && game.holdOnStart) {
      zhRunSeen = true;
      show(el.zoneHint, true);
    }
    if (m === 'title') {
      el.titleBest.textContent = String(game.best);
      renderStrand();
    }
  }

  function updateHud() {
    const p = game.player;
    const frac = Math.max(0, p.hp / p.maxHp);
    el.hpfill.style.width = (frac * 100) + '%';
    // Absent (shattered) reads steel, not alarm red — the round's "the dark
    // holds you" hue, not the "you are dying" one (R37 QA M2).
    el.hpfill.style.background = p.absentT > 0 ? '#5b6b8c' : frac < 0.3 ? '#ff5252' : '#ffd36a';
    el.hptext.textContent = `${Math.ceil(Math.max(0, p.hp))}/${p.maxHp}`;
    // GLOW bar (R37): the core resource finally has a readout. The 25/40
    // hysteresis ticks are CSS; the pale fill binds the g.dim FLAG, so the
    // 25→40 band stays dim (the bar is the meter, the flag is the state).
    const gf = Math.max(0, game.glow / CFG.glow.max);
    el.glowfill.style.width = (gf * 100) + '%';
    el.glowtext.textContent = String(Math.ceil(game.glow));
    el.glowfill.classList.toggle('dim', game.dim);
    // Standing DIM tag + the ~1.0s RELIGHTED beat — frame-driven off one
    // timestamp, so text, flash, and visibility agree every frame (and a
    // mid-beat re-dim, e.g. Flare Dash, just reads the same clock).
    const relit = relightT >= 0 && performance.now() - relightT < 1000;
    el.dimgtag.textContent = relit ? 'RELIGHTED' : 'DIM — healing · weak light · re-light at 40';
    el.dimgtag.classList.toggle('relit', relit);
    el.dimgtag.classList.toggle('hidden', !game.dim && !relit);
    el.lv.textContent = 'LV ' + p.level;
    el.xpb.textContent = `${Math.floor(p.xp)}/${p.xpNext}`;
    el.time.textContent = fmtTime(game.time);
    el.score.textContent = String(game.score);
    el.best.textContent = String(game.best);
    el.depth.textContent = String(game.depth);

    const sm = game.streakMult;
    if (sm > 0.05 && game.mode === 'playing') {
      el.beacon.classList.remove('hidden');
      el.beaconM.textContent = '×' + (1 + sm * CFG.combo.maxDamageBonus).toFixed(1);
      // The HUD speaks your color: the beacon dims with you.
      el.beacon.classList.toggle('dim', game.dim);
      el.beacon.classList.toggle('hot', sm >= 0.99 && !game.dim);
    } else {
      el.beacon.classList.add('hidden');
    }

    // Pinned Warden bar (small screens: the floating canvas bar is unreadable).
    const w = game.enemies.find((e) => e.boss && !e.dead);
    const showBoss = !!w && (game.mode === 'playing' || game.mode === 'levelup' || game.mode === 'paused');
    el.bossbar.classList.toggle('hidden', !showBoss);
    if (showBoss) el.bossfill.style.width = (Math.max(0, w.hp / w.maxHp) * 100) + '%';
  }

  function updateDash() {
    const p = game.player;
    const ready = 1 - Math.max(0, p.dashCd) / p.stats.dashCdMax;
    el.dashfill.style.width = (Math.max(0, Math.min(1, ready)) * 100) + '%';
    el.dashfill.classList.toggle('ready', ready >= 1);
    // The dash zone has no chrome: the ring is invisible when ready and a
    // faint arc only while the cooldown runs.
    const pad = document.querySelector('.dash-btn');
    if (pad) pad.style.background = ready >= 1
      ? 'transparent'
      : `conic-gradient(rgba(95,215,255,0.4) ${(Math.max(0, Math.min(1, ready)) * 360).toFixed(0)}deg, rgba(95,215,255,0.08) 0)`;
  }

  // The STRAND: the full mutation deck as a showcase on the title screen
  // (R36: the Lumen gate is gone — all cards live from run 1, so this is a
  // menu of what you can become, not a shop).
  function renderStrand() {
    el.strand.innerHTML = `<div class="strand-head">STRAND</div><div class="strand-grid"></div>`;
    const grid = el.strand.querySelector('.strand-grid');
    for (const m of MUTATIONS) {
      const tile = document.createElement('div');
      tile.className = 'strand-tile';
      tile.innerHTML = `<span class="st-icon">${m.icon}</span><span class="st-name">${m.name}</span>`;
      tile.addEventListener('pointerdown', (e) => e.stopPropagation()); // a tile tap must not start the run
      grid.appendChild(tile);
    }
    show(el.strand, true);
  }

  function setMuted(m) { el.muteTag.classList.toggle('hidden', !m); }

  let toastTimer = null;
  function toast(text) {
    el.toast.textContent = text;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 1800);
  }

  function showLevelUp(options) {
    el.cards.innerHTML = '';
    options.forEach((m, i) => {
      const taken = game.mutCount[m.id] || 0;
      // Per-world card names (R41): same effect, the world's vocabulary
      // (neon has no table — the base name IS neon's word for it).
      const fl = cardFlavor(game.theme, m.id);
      const card = document.createElement('button');
      card.className = 'card';
      card.innerHTML = `
        <div class="card-icon">${m.icon}</div>
        <div class="card-name">${fl ? fl.name : m.name}${taken && isFinite(m.max) ? ` <span class="lvbadge">LV ${taken + 1}</span>` : ''}</div>
        <div class="card-desc">${fl ? fl.desc : m.desc}</div>
        <div class="card-key">${i + 1}</div>`;
      card.addEventListener('click', () => game.chooseMutation(i));
      el.cards.appendChild(card);
    });
  }

  function showGameOver(stats, best, newBest) {
    el.goTitle.textContent = newBest ? 'A new record in the deep' : 'You faded into the dark';
    el.goCause.textContent = stats.cause ? '— ' + stats.cause : '';
    // The world-path line (R41 FE): name the route you fell through, last
    // entry = where you died. "the Neon Cave → the Ember Deep → the Study".
    const path = stats.path && stats.path.length ? stats.path : [game.theme];
    el.goPath.textContent = path.map(placeName).join('  →  ');
    el.stats.innerHTML = `
      <div class="big">${stats.score.toLocaleString()}</div>
      <div class="newbest ${newBest ? 'on' : ''}">${newBest ? 'NEW BEST' : 'BEST ' + best.toLocaleString()}</div>
      <div class="grid">
        <div><label>TIME</label><span>${fmtTime(stats.time)}</span></div>
        <div><label>KILLS</label><span>${stats.kills.toLocaleString()}</span></div>
        <div><label>LEVEL</label><span>${stats.level}</span></div>
        <div><label>DEPTH</label><span>${stats.depth}</span></div>
      </div>`;
  }

  // number keys pick a mutation
  window.addEventListener('keydown', (e) => {
    if (game.mode !== 'levelup' || e.repeat) return;
    if (e.code === 'Digit1') game.chooseMutation(0);
    else if (e.code === 'Digit2') game.chooseMutation(1);
    else if (e.code === 'Digit3') game.chooseMutation(2);
  });
  // number keys answer the deep (4 = decline)
  window.addEventListener('keydown', (e) => {
    if (game.mode !== 'deepchoice' || e.repeat) return;
    if (e.code === 'Digit1') game.chooseDeep(0);
    else if (e.code === 'Digit2') game.chooseDeep(1);
    else if (e.code === 'Digit3') game.chooseDeep(2);
    else if (e.code === 'Digit4') game.chooseDeep(3);
  });

  // Phone: pause button, and tap-anywhere-to-resume on the pause overlay.
  el.pauseBtn.addEventListener('pointerdown', (e) => e.stopPropagation()); // don't fire the right-half dash zone
  el.pauseBtn.addEventListener('click', (e) => { e.stopPropagation(); game.togglePause(); });
  el.pause.addEventListener('click', () => { if (game.mode === 'paused') game.togglePause(); });

  // Fullscreen + AUTO-LANDSCAPE — the phone button (playtest request,
  // re-confirmed R16: "should make it auto landscape on full screen").
  // Hides the browser chrome and locks landscape (legal only while in
  // fullscreen, so the lock is requested after entry). The viewport jump
  // that fullscreen causes on some Androids is countered in main.js
  // (pinViewport) — that, not the lock, was the scaling problem (the no-lock
  // build zoomed in just as much, playtest b14). iOS Safari allows no
  // document fullscreen for web pages, so the button hides itself there.
  // Title, game-over AND pause: a mid-run fullscreen exit (Android back
  // button) must have a way back in, and pause is always reachable.
  const fsBtns = [q('#fs-btn-title'), q('#fs-btn-over'), q('#fs-btn-pause')];
  const fsSupported = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  function syncFs() {
    const on = isFs();
    fsBtns.forEach((b) => { b.textContent = (on ? '⛶ EXIT FULLSCREEN' : '⛶ FULLSCREEN'); b.classList.toggle('on', on); });
  }
  if (fsSupported) {
    fsBtns.forEach((b) => {
      b.addEventListener('pointerdown', (e) => e.stopPropagation()); // must not start the run
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        try {
          if (isFs()) {
            (document.exitFullscreen || document.webkitExitFullscreen).call(document);
            if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
          } else {
            const req = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
            const p = req.call(document.documentElement);
            if (p && p.then) p.then(() => { try { screen.orientation.lock('landscape'); } catch (e2) {} }).catch(() => {});
          }
        } catch (err) {}
      });
    });
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    syncFs();
  } else {
    fsBtns.forEach((b) => b.classList.add('hidden'));
  }

  // Re-light beat (R37 replaces the one-shot toast, which taught 72 chars
  // for 1.8s at the worst possible moment — the first dim is usually
  // mid-Warden-fight): the 'dim' event fires `false` on exactly one thing,
  // the dim→bright transition, which IS the re-light. (flareRing is not a
  // clean signal: Flare Dash and First Light kills reset it too.)
  game.on('dim', (on) => { if (!on) relightT = performance.now(); });

  // THE DEEP OFFERS (R37): three strategy cards + a decline slot.
  function showDeepChoice() {
    el.deepcards.innerHTML = '';
    const all = [...DEEP_CARDS, { id: 'decline', name: 'Keep Your Light', icon: '∅', desc: 'The deep offers nothing. Your build stands.' }];
    all.forEach((c, i) => {
      const card = document.createElement('button');
      card.className = 'card' + (c.id === 'decline' ? ' decline' : '');
      card.innerHTML = `
        <div class="card-icon">${c.icon}</div>
        <div class="card-name">${c.name}</div>
        <div class="card-desc">${c.desc}</div>
        <div class="card-key">${i + 1}</div>`;
      card.addEventListener('click', () => game.chooseDeep(i));
      el.deepcards.appendChild(card);
    });
  }
  game.on('deepchoice', showDeepChoice);

  game.on('levelup', showLevelUp);
  // Portal acts (R39): depth advances through the portal, not the old 90s
  // tick — the toast now announces the descent + the new world.
  game.on('descend', ({ depth, theme }) => toast('DEPTH ' + depth + ' — ' + CFG.themes.names[theme]));
  game.on('start', () => setMode());

  return { setMode, updateHud, updateDash, showGameOver, setMuted };
}
