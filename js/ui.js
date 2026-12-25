// ui.js — DOM overlays + HUD. Builds its own markup into a root element and
// reads Game state. main.js drives updateHud/updateDash/setMode each frame and
// calls showGameOver on death. Browser-only.

import { fmtTime } from './util.js';
import { CFG } from './config.js';

export function createUI(root, game) {
  root.innerHTML = `
  <div id="hud" class="hidden">
    <div class="hud-left">
      <div class="hpbar"><div class="hpfill"></div><span class="hptext"></span></div>
      <div class="hud-sub"><span class="lv"></span><span class="xpb"></span></div>
      <div class="beacon hidden">BEACON <span class="beacon-m"></span></div>
    </div>
    <div class="hud-right">
      <div class="time"></div>
      <div class="stat"><label>SCORE</label><span class="score"></span></div>
      <div class="stat"><label>BEST</label><span class="best"></span></div>
      <div class="stat"><label>DEPTH</label><span class="depth"></span></div>
    </div>
    <div class="mute-tag hidden">MUTED</div>
  </div>
  <div id="dash" class="hidden"><div class="dashlabel">PHASE</div><div class="dashbar"><div class="dashfill"></div></div></div>
  <div id="depth-toast"></div>

  <div id="title" class="overlay">
    <h1>GLOWWORM</h1>
    <p class="tag">Feed&nbsp;&middot;&nbsp;Glow&nbsp;&middot;&nbsp;Survive</p>
    <div class="best-title">BEST <span class="tb"></span></div>
    <div class="controls">
      <div><b>MOVE</b> WASD / Arrows</div>
      <div><b>DASH</b> Space / Shift</div>
      <div><b>PAUSE</b> P&nbsp;&nbsp;<b>MUTE</b> M</div>
    </div>
    <div class="cta">CLICK or press <b>ENTER</b> to descend</div>
  </div>

  <div id="pause" class="overlay hidden">
    <h2>PAUSED</h2>
    <p class="lsub">P / Esc to resume &middot; M to mute</p>
  </div>

  <div id="levelup" class="overlay hidden">
    <h2>EVOLVE</h2>
    <p class="lsub">choose a mutation <span class="keys">[1&nbsp;/&nbsp;2&nbsp;/&nbsp;3]</span></p>
    <div class="cards"></div>
  </div>

  <div id="gameover" class="overlay hidden">
    <h2 id="go-title">You faded into the dark</h2>
    <div class="stats"></div>
    <div class="cta">CLICK or press <b>ENTER</b> to descend again</div>
  </div>
  `;

  const q = (s) => root.querySelector(s);
  const el = {
    hud: q('#hud'), hpfill: q('.hpfill'), hptext: q('.hptext'),
    lv: q('.lv'), xpb: q('.xpb'), beacon: q('.beacon'), beaconM: q('.beacon-m'),
    time: q('.time'), score: q('.score'),
    best: q('.best'), depth: q('.depth'), muteTag: q('.mute-tag'),
    dash: q('#dash'), dashfill: q('.dashfill'),
    title: q('#title'), titleBest: q('.tb'),
    pause: q('#pause'), levelup: q('#levelup'), cards: q('.cards'),
    gameover: q('#gameover'), goTitle: q('#go-title'), stats: q('.stats'),
    toast: q('#depth-toast'),
  };

  const show = (node, on) => node.classList.toggle('hidden', !on);
  let lastMode = null;

  function setMode() {
    const m = game.mode;
    if (m === lastMode) return;
    lastMode = m;
    const inRun = m === 'playing' || m === 'paused' || m === 'levelup';
    show(el.hud, inRun);
    show(el.dash, m === 'playing');
    show(el.title, m === 'title');
    show(el.pause, m === 'paused');
    show(el.levelup, m === 'levelup');
    show(el.gameover, m === 'gameover');
    if (m === 'title') el.titleBest.textContent = String(game.best);
  }

  function updateHud() {
    const p = game.player;
    const frac = Math.max(0, p.hp / p.maxHp);
    el.hpfill.style.width = (frac * 100) + '%';
    el.hpfill.style.background = frac < 0.3 ? '#ff5252' : '#ffd36a';
    el.hptext.textContent = `${Math.ceil(Math.max(0, p.hp))}/${p.maxHp}`;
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
      el.beacon.classList.toggle('hot', sm >= 0.99);
    } else {
      el.beacon.classList.add('hidden');
    }
  }

  function updateDash() {
    const p = game.player;
    const ready = 1 - Math.max(0, p.dashCd) / p.stats.dashCdMax;
    el.dashfill.style.width = (Math.max(0, Math.min(1, ready)) * 100) + '%';
    el.dashfill.classList.toggle('ready', ready >= 1);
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
      const card = document.createElement('button');
      card.className = 'card';
      card.innerHTML = `
        <div class="card-icon">${m.icon}</div>
        <div class="card-name">${m.name}${taken && isFinite(m.max) ? ` <span class="lvbadge">LV ${taken + 1}</span>` : ''}</div>
        <div class="card-desc">${m.desc}</div>
        <div class="card-key">${i + 1}</div>`;
      card.addEventListener('click', () => game.chooseMutation(i));
      el.cards.appendChild(card);
    });
  }

  function showGameOver(stats, best, newBest) {
    el.goTitle.textContent = newBest ? 'A new record in the deep' : 'You faded into the dark';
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

  game.on('levelup', showLevelUp);
  game.on('depth', (d) => toast('DEPTH ' + d));
  game.on('start', () => setMode());

  return { setMode, updateHud, updateDash, showGameOver, setMuted };
}
