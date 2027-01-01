// ui.js — DOM overlays + HUD. Builds its own markup into a root element and
// reads Game state. main.js drives updateHud/updateDash/setMode each frame and
// calls showGameOver on death. Browser-only.

import { fmtTime } from './util.js';
import { CFG } from './config.js';
import { DEEP_CARDS, MUTATIONS } from './mutations.js';
import { cardFlavor, placeName } from './flavor.js';
import { TITLES } from './scores.js';

export function createUI(root, game) {
  root.innerHTML = `
  <div id="bossbar" class="hidden"><div class="bosslabel">WARDEN</div><div class="bosstrack"><div class="bossfill"></div><div class="bossticks"></div></div></div>
  <div id="hud" class="hidden">
    <div class="hud-left">
      <!-- b59.33 Simulacrum (PLAYER CALL): the bar splits in TWO — the left
           half is the LEFT body's pool, the right half the RIGHT body's. Both
           the same red (equally real — no "real" vs "echo"); the wounded half
           flashes white. No second body: one full half, exactly the old bar. -->
      <div class="hpbar">
        <div class="hp-half hpl"><div class="hplfill"></div><span class="hpltext"></span></div>
        <div class="hp-half hpr hidden"><div class="hprfill"></div><span class="hprtext"></span></div>
       <!-- b59.157 (player): the Remembered card's extra lives, shown as hearts
            next to the HP bar. Two hearts appear when you take the card; each
            one disappears as you spend a shatter. Hidden unless you hold it
            and still have a shatter left. -->
       <div class="shatter-hearts hidden"></div>
      </div>
      <div class="glowbar"><div class="glowfill"></div><span class="glowtext"></span></div>
      <div class="odtag hidden">OVERDRIVE — +20% damage</div>
      <div class="hud-sub"><span class="lv"></span><span class="xpb"></span></div>
      <div class="beacon hidden">BEACON <span class="beacon-m"></span></div>
    </div>
    <div class="hud-right">
      <!-- b59.125 (player: "Completely remove the concept of score"):
           the SCORE and BEST stats are gone — the HUD's whole read is
           TIME + DEPTH, the ledger's two axes. -->
      <div class="time"></div>
      <div class="stat"><label>DEPTH</label><span class="depth"></span></div>
    </div>
    <div class="mute-tag hidden">MUTED</div>
  </div>
  <!-- b59.34 (player): no labeled PHASE bar — the dash pad itself wears the
       indicator: a ring around the button that TICKS DOWN (full when a dash
       lands, burning to empty). Gold = the Afterstep free-dash deadline,
       cyan = the normal cooldown, nothing = ready. Painted in updateDash. -->
  <div id="dashbtn" class="dash-btn hidden"></div>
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
    <!-- R46 identity: the campaign name is a two-line lockup — DEEP big,
         DIMENSIONS a wide-tracked subline. R47 PLAYER CALL (device): "the
         title screen is messy, way too much text." b57 PLAYER CALL (device):
         the tagline and the debug line are gone, and the two groups spread
         to opposite thirds (the .overlay auto-margin rule splits the free
         space between them) instead of squashing in the middle. -->
    <div class="t-top">
      <h1><span class="h1a">DEEP</span><span class="h1b">DIMENSIONS</span></h1>
      <!-- b59.125: the BEST score line is retired with the score — the
           ledger (HIGH SCORES) carries the best run now. -->
    </div>
    <!-- b59.47 (player flow): the title screen is a MENU — the run's
         ledger got its own page (HIGH SCORES), and after a run the
         player lands on that page, not back on the menu. -->
    <div class="t-mid">
      <button id="btn-play" class="menu-btn primary">PLAY</button>
      <button id="btn-scores" class="menu-btn">HIGH SCORES</button>
    </div>
    <div class="t-bottom">
      <p class="hint touch-only">drag to move &middot; tap right to dash</p>
      <p class="hint hint-keys">WASD move &middot; SPACE dash</p>
      <div class="cta">PLAY or press <b>ENTER</b> to descend</div>
      <button id="fs-btn-title" class="fs-btn">&#9974; FULLSCREEN</button>
      <!-- R58 (device): the build tag came back. b57's cleanup removed it,
           which hid the stale-build problem — the device ran the old music
           engine and nobody could tell. The tag is the verification.
           b59.91 (device: "the page still says b59.67"): the tag sat
           hardcoded at b59.67 through b59.68-b59.90 — every build after
           it was a lying tag. Bump it to the build number on EVERY ship
           (it is the device's stale-build check; a stale tag hides it). -->
      <div class="build-tag">b59.177</div>
    </div>
  </div>

  <!-- b59.47 (player flow): the LEDGER page — the top 5 named runs by
       depth, then time (b59.125: the score is gone), the title worn by
       the name. Reached from the menu's HIGH
       SCORES button AND as the destination of a finished run (CONTINUE
       on the end screen); BACK (or Esc) returns to the menu. -->
  <div id="highscores" class="overlay hidden">
    <h2 class="scores-head">THE DEEP REMEMBERS</h2>
    <div class="scorelist scorelist-page">
      <ol class="scorelist-rows" id="score-rows"></ol>
      <div class="lsub scores-empty hidden" id="scores-empty">no names yet — the deep is waiting</div>
    </div>
    <button id="btn-back" class="menu-btn">BACK</button>
  </div>

  <div id="pause" class="overlay hidden">
    <h2>PAUSED</h2>
    <p class="lsub">P / Esc to resume &middot; M to mute</p>
    <p class="lsub touch-only">tap anywhere to resume</p>
    <button id="btn-quit" class="menu-btn quit-btn">QUIT RUN</button>
    <button id="fs-btn-pause" class="fs-btn">&#9974; FULLSCREEN</button>
    <!-- b59.113 (player): the quit ASK — an in-place second state of the
         pause overlay (no second overlay: the tap-anywhere-to-resume
         contract stays one surface). Any tap outside the buttons cancels
         back to PAUSED; QUIT is the only door that leaves. -->
    <div id="quit-confirm" class="quit-confirm hidden">
      <p class="qc-title">LEAVE THE DESCENT?</p>
      <p class="lsub">progress since the last portal is lost</p>
      <div class="qc-row">
        <button id="qc-quit" class="menu-btn danger">QUIT TO MENU</button>
        <button id="qc-stay" class="menu-btn">STAY</button>
      </div>
    </div>
  </div>

  <!-- b59.113 (player): the in-progress descent. PLAY with a save open
       asks the question the player owns: continue it, delete it and start
       new — or back, keeping it. Sits over the title like the ledger page
       (the sim is idle at 'title' behind it). -->
  <div id="continue-choice" class="overlay hidden">
    <h2>STILL IN THE DEEP</h2>
    <p class="lsub" id="cc-sub">a descent is waiting</p>
    <button id="cc-continue" class="menu-btn primary">CONTINUE</button>
    <button id="cc-new" class="menu-btn">DELETE &amp; START NEW</button>
    <button id="cc-back" class="menu-btn">BACK</button>
  </div>

  <div id="levelup" class="overlay hidden">
    <h2 id="lv-title">EVOLVE</h2>
    <p class="lsub" id="lv-sub">choose a mutation <span class="keys">[1&nbsp;/&nbsp;2&nbsp;/&nbsp;3]</span></p>
    <div class="cards"></div>
  </div>

  <!-- THE DEEP OFFERS (R37, b59.31 recurring): every 4th Warden kill —
       three of the not-yet-held deep cards, or a pass. Different voice
       from EVOLVE — the cave's gift, not your growth. -->
  <!-- b59.41 (player): THE DEEP OFFERS is an EVENT, not a card screen —
       dark and gothic and bold: a near-black violet field, one pale
               heavy title, cards that are the brightest things on screen, and
        the deep's own minor-third voice when it speaks (audio 'deep').
       Nothing on it looks like EVOLVE. -->
  <div id="deepchoice" class="overlay hidden">
    <div class="deep-veil"><div class="deep-halo"></div></div>
    <h2 class="deep-title">THE DEEP OFFERS</h2>
    <p class="lsub deep-sub">the deep opens its hand — take one, or pass <span class="keys hint-keys">[1&nbsp;/&nbsp;2&nbsp;/&nbsp;3&nbsp;/&nbsp;4]</span></p>
    <div class="cards deepcards"></div>
  </div>

  <div id="gameover" class="overlay hidden">
    <h2 id="go-title">You faded into the dark</h2>
    <div id="go-cause" class="go-cause"></div>
    <div id="go-dims" class="go-dims"></div>
    <div id="go-path" class="go-path"></div>
    <div class="stats"></div>
    <!-- b59.41 (device: a tap in the death's middle skipped the end
         screen): the end screen is a MOMENT, not a door — it waits out
         the death, and the retry is its own button. b59.67 (player):
         ENTER is GONE from the death screen — REMEMBER is the only
         door (the name stays prefilled from the last run). -->
    <!-- b59.47 (player idea): the run gets a NAME — letters only, max 12,
         prefilled with the last name (one tap confirms). b59.57: main.js
         commits it on the REMEMBER tap — the screen's only door. -->
    <!-- b59.57 (device): the end screen is ONE door — REMEMBER. The
         CONTINUE button and the fullscreen button are gone; the name box
         and REMEMBER are a v-stack, bigger. REMEMBER tap = commit the run's
         name → (the ceremony, if a title is owed) → the HIGH SCORES page;
         the menu's PLAY takes it from there. -->
    <div class="namerow">
      <input id="go-name" class="goname" type="text" maxlength="12" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="YOUR NAME">
      <button id="go-confirm" class="goname-confirm">REMEMBER</button>
    </div>
    <div id="go-titlehint" class="go-titlehint hidden">confirm your name — the deep has a title for you</div>
  </div>

  <!-- b59.47: THE TITLE CEREMONY — plays every time a run earns a title
       (b59.110: the moment belongs to the run, not the ledger — the
       once-per-device gate is cut). A moment: the screen goes dark,
       the recognition
       lands in two lines (3s / 4s), the title reveals (7s), and CONTINUE
       becomes the door (b59.108: the moment now hands it over; the
       auto-advance stays as the safety net). -->
  <div id="ceremony" class="overlay ceremony hidden">
    <div class="cer-line cer-l1" id="cer-l1"></div>
    <div class="cer-line cer-l2" id="cer-l2"></div>
    <div class="cer-title" id="cer-title"></div>
    <button id="cer-continue" class="menu-btn cer-continue">CONTINUE</button>
  </div>
  `;

  const q = (s) => root.querySelector(s);
  const el = {
    hud: q('#hud'),
    // b59.33 Simulacrum: the split HP bar — left half (hpl) / right half (hpr)
    hpl: q('.hpl'), hplfill: q('.hplfill'), hpltext: q('.hpltext'),
    hpr: q('.hpr'), hprfill: q('.hprfill'), hprtext: q('.hprtext'),
    lv: q('.lv'), xpb: q('.xpb'), beacon: q('.beacon'), beaconM: q('.beacon-m'),
    time: q('.time'),
    depth: q('.depth'), muteTag: q('.mute-tag'),
    dashbtn: q('#dashbtn'),
    bossbar: q('#bossbar'), bossfill: q('.bossfill'), bossticks: q('.bossticks'),
    pauseBtn: q('#pause-btn'),
    title: q('#title'),
    glowfill: q('.glowfill'), glowtext: q('.glowtext'), odtag: q('.odtag'),
    pause: q('#pause'), levelup: q('#levelup'), cards: q('.cards'),
    lvTitle: q('#lv-title'), lvSub: q('#lv-sub'),
    deepchoice: q('#deepchoice'), deepcards: q('.deepcards'),
    gameover: q('#gameover'), goTitle: q('#go-title'), goCause: q('#go-cause'), goDims: q('#go-dims'), goPath: q('#go-path'), stats: q('.stats'),
    toast: q('#depth-toast'), zoneHint: q('#zone-hint'),
    // b59.47: the name prompt, the title ceremony, the ledger page.
    goName: q('#go-name'), goConfirm: q('#go-confirm'), goTitleHint: q('#go-titlehint'),
    ceremony: q('#ceremony'), cerL1: q('#cer-l1'), cerL2: q('#cer-l2'), cerTitle: q('#cer-title'), cerContinue: q('#cer-continue'),
    highscores: q('#highscores'), scoresEmpty: q('#scores-empty'), scoreRows: q('#score-rows'),
    // b59.113: the in-progress descent's choice + the pause's quit ask.
    continueChoice: q('#continue-choice'), ccSub: q('#cc-sub'), quitConfirm: q('#quit-confirm'),
    // b59.157: the Remembered card's extra-life hearts (next to the HP bar).
    shatterHearts: q('.shatter-hearts'),
  };
  // b59.47: the ledger page's open state (it is NOT a game mode — the sim
  // is idle at 'title' behind it; setMode just mirrors the flag).
  let scoresOpen = false;
  const openScores = () => { scoresOpen = true; el.highscores.classList.remove('hidden'); };
  const closeScores = () => { scoresOpen = false; el.highscores.classList.add('hidden'); };
  const isScoresOpen = () => scoresOpen;
  // b59.113: the continue choice — the same UI-layer pattern (NOT a game
  // mode; the sim is idle at 'title' behind it, setMode mirrors the flag).
  let choiceOpen = false;
  const openContinueChoice = (depth) => {
    choiceOpen = true;
    el.ccSub.textContent = 'a descent is waiting — depth ' + depth;
    // b59.116 (device: "I have a saved game but when I press play nothing
    // happens"): openScores unhides directly — openContinueChoice must too.
    // setMode early-returns when the mode is unchanged (it is still 'title'),
    // so the flag alone never painted the overlay: PLAY on a device with a
    // save looked dead, and startGame's intercept blocked every new run.
    el.continueChoice.classList.remove('hidden');
  };
  const closeContinueChoice = () => { choiceOpen = false; el.continueChoice.classList.add('hidden'); };
  const isContinueOpen = () => choiceOpen;
  // The quit ask — an IN-PLACE second state of the pause overlay.
  let quitArmed = false;
  const armQuit = () => { if (game.mode === 'paused') { quitArmed = true; el.quitConfirm.classList.remove('hidden'); } };
  const disarmQuit = () => { quitArmed = false; el.quitConfirm.classList.add('hidden'); };

  const show = (node, on) => node.classList.toggle('hidden', !on);
  let lastMode = null;
  // b50 player directive: no mid-play text lessons. The first-OVERDRIVE-exit
  // toast ("THE LIGHT FADED — …") fired as a 1.8 s flash during combat and
  // read as noise ("too fast to read"). The HUD carries the state instead:
  // the drive bar + the OVERDRIVE tag already name the threshold and the bonus.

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
  game.on('start', () => { zhRunSeen = false; });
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
    const inRun = m === 'playing' || m === 'paused' || m === 'levelup' || m === 'deepchoice' || m === 'apex';
    show(el.hud, inRun);
    show(el.dashbtn, m === 'playing');
    show(el.pauseBtn, m === 'playing' || m === 'paused');
    show(el.title, m === 'title');
    show(el.pause, m === 'paused');
    // b59.113: the quit ask dies with the pause (a resume via P/Esc must
    // not leave the confirm floating over a live game).
    if (m !== 'paused') disarmQuit();
    show(el.levelup, m === 'levelup' || m === 'apex'); // the apex branch reuses the EVOLVE frame
    show(el.deepchoice, m === 'deepchoice');
    show(el.gameover, m === 'gameover');
    // b59.47: the ledger page sits over the title screen. QA B3: the
    // mirror is mode-conditional — a future run-start path with the page
    // open must not be able to paint it over a live game.
    show(el.highscores, m === 'title' && scoresOpen);
    // b59.113: the continue choice — the same conditional mirror.
    show(el.continueChoice, m === 'title' && choiceOpen);
    // The hold itself is set synchronously in game.start() (main.js); here
    // we only show the line. Gated on the same static touch check so the
    // line and the hold always agree.
    if (m === 'playing' && !zhRunSeen && game.holdOnStart) {
      zhRunSeen = true;
      show(el.zoneHint, true);
    }
  }

  function updateHud() {
    const p = game.player;
    const ec = p.echo;
    const split = !!(ec && ec.alive);
    // b59.33 Simulacrum (PLAYER CALL): the HP bar splits in two — the left
    // half is the LEFT body, the right half the RIGHT body. Same red for both
    // (equally real — no "real" vs "echo"); the wounded half flashes white.
    // No second body: the right half hides and the left half takes the full
    // bar (exactly the old single-bar look).
    const mFrac = Math.max(0, p.hp / p.maxHp);
    el.hplfill.style.width = (mFrac * 100) + '%';
    // Absent (shattered) reads steel, not alarm red (R37 QA M2). b57 device
    // call: HP is ALWAYS red — the low-HP signal moved to the screen-edge pulse.
    // b59.35 QA MAJOR: the wounded-half white flash lives in the inline color —
    // the old `.hurt` class lost to this per-frame inline write, and the
    // "which half paid" readout never actually showed.
    el.hplfill.style.background = p.absentT > 0 ? '#5b6b8c' : (p.hurtT > 0 ? '#ffffff' : '#ff5252');
    // b59.136 (player, device: "HP bar numbers don't fit when split for
    // simulacrum — just show current value, not /max"): the read is the
    // NUMBER, the bar is the fraction (it's right there, filled).
    el.hpltext.textContent = String(Math.ceil(Math.max(0, p.hp)));
    if (split) {
      show(el.hpr, true);
      el.hprfill.style.width = (Math.max(0, ec.hp / ec.maxHp) * 100) + '%';
      el.hprfill.style.background = ec.hurtT > 0 ? '#ffffff' : '#ff5252';
      el.hprtext.textContent = String(Math.ceil(Math.max(0, ec.hp))); // b59.136: current value only (the bar carries the fraction)
    } else show(el.hpr, false);
    // b59.157 (player): the Remembered card's extra lives as hearts. Shown only
    // while you hold the card AND still have a shatter left; each spent shatter
    // drops a heart. The hearts are the "how many lives left" the shatter's
    // death frame used to hide (b59.157 also removed the 20-drive floor).
    if (p.stats.remembered && p.shattersLeft > 0) {
      el.shatterHearts.textContent = '♥'.repeat(p.shattersLeft);
      show(el.shatterHearts, true);
    } else show(el.shatterHearts, false);
    // GLOW bar (R37, R48): the core resource has a readout, and the bar is
    // the meter — gold when OVERDRIVE (60+), plain below. No dim state exists
    // to bind to (R48: the pale dim fill + the DIM/RELIGHTED tags are gone;
    // the tag now names the bonus, not a penalty).
    const gf = Math.max(0, game.glow / game.glowCap()); // b59.31: Bank apex grows the cap
    el.glowfill.style.width = (gf * 100) + '%';
    el.glowtext.textContent = String(Math.ceil(game.glow));
    el.glowfill.classList.toggle('overdrive', game.overdrive);
    el.odtag.classList.toggle('overdrive', game.overdrive);
    el.odtag.classList.toggle('hidden', !game.overdrive);

    el.lv.textContent = 'LV ' + p.level;
    el.xpb.textContent = `${Math.floor(p.xp)}/${p.xpNext}`;
    el.time.textContent = fmtTime(game.time);
    el.depth.textContent = String(game.depth);

    const sm = game.streakMult;
    if (sm > 0.05 && game.mode === 'playing') {
      el.beacon.classList.remove('hidden');
      el.beaconM.textContent = '×' + (1 + sm * CFG.combo.maxDamageBonus).toFixed(1);
      el.beacon.classList.toggle('hot', sm >= 0.99);
      // b53: the build-identity tint the streak ring carried now tints the
      // label — your dominant card's hue; no build = the CSS gold.
      el.beacon.style.color = game.beaconTint() || '';
    } else {
      el.beacon.classList.add('hidden');
      el.beacon.style.color = '';
    }

    // Pinned Warden bar (small screens: the floating canvas bar is unreadable).
    const w = game.enemies.find((e) => e.boss && !e.dead);
    const showBoss = !!w && (game.mode === 'playing' || game.mode === 'levelup' || game.mode === 'paused');
    el.bossbar.classList.toggle('hidden', !showBoss);
    if (showBoss) {
      el.bossfill.style.width = (Math.max(0, w.hp / w.maxHp) * 100) + '%';
      // b59.117 (device): THE PHASE TICKS — the standing "which phase"
      // state on the boss bar (one per threshold; 1-phase Wardens have
      // none). b59.130 (player: "the notches hard to see, make them
      // black"): the ticks are BLACK cuts in the red fill — visible only
      // while the HP still covers them (the phase still ahead), gone on
      // the dark track once the fill drains past.
      const ths = w.phaseThs || [];
      if (el.bossticks.dataset.pc !== String(ths.length)) {
        el.bossticks.dataset.pc = String(ths.length);
        el.bossticks.innerHTML = ths.map((th) => '<i class="bosstick" style="left:' + (th * 100) + '%"></i>').join('');
      }
    }
  }

  let dashPrevReady = true; // b59.35: the ready-pulse fires on the crossing, not every frame
  function updateDash() {
    const p = game.player;
    const pad = el.dashbtn;
    if (!pad) return;
    // b59.34 (player): the arc TICKS DOWN — a full ring the moment a dash
    // lands, burning to empty as the time runs out.
    //   gold — the Afterstep window: the free dash is available NOW; the ring
    //          is its deadline (1.0 s) and chaining it consumes it.
    //   cyan — the normal cooldown, once the window has closed.
    //   none — ready (the pad's faint static border IS the ready state).
    const chain = p.dashChainT > 0;
    const deg = chain
      ? Math.max(0, Math.min(1, p.dashChainT / CFG.afterstep.window)) * 360
      : (Math.max(0, p.dashCd) / p.stats.dashCdMax) * 360;
    pad.classList.toggle('chain', chain);
    pad.style.setProperty('--arc', deg.toFixed(0));
    // b59.35 FE P2: "ready" is a signal, not an absence — the moment the ring
    // hits 0, the pad's border does one ~200 ms warm-gold pulse, so "empty"
    // is felt instead of deduced ("is dash broken?").
    const ready = !chain && p.dashCd <= 0;
    if (ready && !dashPrevReady) {
      pad.classList.remove('ready-pulse');
      void pad.offsetWidth; // restart the animation on back-to-back ready beats
      pad.classList.add('ready-pulse');
    }
    dashPrevReady = ready;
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
    // b59.31 (player): the body text is UNIVERSAL and mechanical — the
    // themed NAME is the only per-world bit (R41), the world's vocabulary
    // (neon has no table — the base name IS neon's word for it).
    el.lvTitle.textContent = 'EVOLVE';
    el.lvSub.innerHTML = 'choose a mutation <span class="keys">[1&nbsp;/&nbsp;2&nbsp;/&nbsp;3]</span>';
    el.cards.innerHTML = '';
    options.forEach((m, i) => {
      const taken = game.mutCount[m.id] || 0;
      const fl = cardFlavor(game.theme, m.id);
      // A repeat pick shows WHAT CHANGES at this level, not the effect
      // again (b59.28). The 8th pick (b59.96: was the 10th) shows the
      // branch itself. b59.130 (player): `up` may be a function of the
      // level the pick REACHES (taken + 1, the LV badge) — Chain Arc says
      // "+1 hop" only on the levels the hop actually lands (4 and 7).
      const up = typeof m.up === 'function' ? m.up(taken + 1) : m.up;
      const desc = taken === 7 && m.max === 8
        ? 'LEVEL 8 — choose its final form.'
        : (taken > 0 && up) ? up : m.desc;
      const card = document.createElement('button');
      card.className = 'card';
      card.innerHTML = `
        <div class="card-icon">${m.icon}</div>
        <div class="card-name">${fl ? fl.name : m.name}${m.passive ? ' <span class="passive-tag">PASSIVE</span>' : ''}${taken && isFinite(m.max) ? ` <span class="lvbadge">LV ${taken + 1}</span>` : ''}</div>
        <div class="card-desc">${desc}</div>
        <div class="card-key">${i + 1}</div>`;
      card.addEventListener('click', () => game.chooseMutation(i));
      el.cards.appendChild(card);
    });
  }

  // b59.31 (player): the Level-10 branch. The card sat at level 9; its three
  // mutually-exclusive APEX upgrades are the choice. One pick, the card is
  // maxed for the run.
  function showApex(card) {
    const fl = cardFlavor(game.theme, card.id);
    el.lvTitle.textContent = 'ASCEND';
    // b59.31 FE: the permanence said out loud — the weight of the pick is
    // the point of a roguelite commit.
    el.lvSub.innerHTML = `your <b>${fl ? fl.name : card.name}</b> reaches its apex — choose its final form. <span class="finalform">final: this card won't be offered again.</span> <span class="keys">[1&nbsp;/&nbsp;2&nbsp;/&nbsp;3]</span>`;
    el.cards.innerHTML = '';
    card.apex.forEach((a, i) => {
      // b59.31 FE: an apex whose partner card you DON'T own is dimmed and
      // tagged — a dependency trap becomes an informed choice about the
      // build's future (the apex still works if you pick the card later).
      // QA: dim only when unowned — a dimmed-but-usable apex reads as broken.
      const need = a.needs ? MUTATIONS.find((c) => c.id === a.needs) : null;
      const dim = need && !(game.mutCount[need.id] || 0);
      const node = document.createElement('button');
      node.className = 'card' + (dim ? ' card-dim' : '');
      node.innerHTML = `
        <div class="card-icon">${a.icon || card.icon}</div>
        <div class="card-name">${a.name} <span class="lvbadge">APEX</span></div>
        <div class="card-desc">${a.desc}${dim ? ` <span class="lvbadge">needs ${need.name}</span>` : ''}</div>
        <div class="card-key">${i + 1}</div>`;
      node.addEventListener('click', () => game.chooseApex(i));
      el.cards.appendChild(node);
    });
  }

  // b59.125: the signature is (stats, newBest, top, info) — the score is
  // gone; the headline is the run's TIME, and the best line reads the
  // ledger's top row (depth + its time-to-reach).
  function showGameOver(stats, newBest, top, info) {
    // b59.170: a surfaced run loads the name screen OVER the frozen surface
    // landscape (the canvas holds the walk's last frame behind this overlay) —
    // so its wash is a warm translucent veil, not the dark tomb a death wears.
    el.gameover.classList.toggle('surfaced', !!stats.surfaced);
    // b59.103: a surfaced run ends the same screen — but the moment is a
    // door opening upward, not a body falling (the sim's flash + chime
    // carry the tone; the text carries the read).
    el.goTitle.textContent = stats.surfaced ? 'You surfaced' : (newBest ? 'A new record in the deep' : 'You faded into the dark');
    el.goCause.textContent = stats.surfaced ? '— the deep is behind you' : (stats.cause ? '— ' + stats.cause : '');
    // b59.47: the name prompt — prefilled with the last name (one tap
    // confirms). When a title is owed, the REMEMBER button pulses: the
    // ceremony waits for the name, and the retry stays dead until it's
    // been claimed (main.js owns the commit + the ceremony gate).
    // FE (b59.47), PROTECT: never auto-focus this field — a keyboard
    // slapping open on a landscape death screen turns the signature
    // into a tax in one commit. The player taps the field only if they
    // want to sign.
    el.goName.value = (info && info.lastName) || '';
    el.goTitleHint.classList.toggle('hidden', !info || !info.owed);
    el.goConfirm.classList.toggle('owed', !!(info && info.owed));
    // The world-path line (R41 FE): name the route you fell through, last
    // entry = where you died. "the Neon Cave → the Ember Deep → the Inkwell".
    const path = stats.path && stats.path.length ? stats.path : [game.theme];
    // R46 identity: the campaign's headline stat — how far down you got.
    // b59.103: The Surface is the route's END, not a dimension — a surfaced
    // run counts the worlds descended, not the door out (the path line
    // still ends on "… → The Surface").
    const dims = stats.surfaced ? path.length - 1 : path.length;
    el.goDims.textContent = dims + (dims === 1 ? ' DIMENSION DEEP' : ' DIMENSIONS DEEP');
    el.goPath.textContent = path.map(placeName).join('  →  ');
    el.stats.innerHTML = `
      <div class="big">${fmtTime(stats.time)}</div>
      <div class="newbest ${newBest ? 'on' : ''}">${newBest ? 'NEW BEST RUN' : (top ? 'BEST — depth ' + top.depth + ' · ' + fmtTime(top.time) : '')}</div>
      <div class="grid">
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
  // number keys pick an apex (the Level-10 branch)
  window.addEventListener('keydown', (e) => {
    if (game.mode !== 'apex' || e.repeat) return;
    if (e.code === 'Digit1') game.chooseApex(0);
    else if (e.code === 'Digit2') game.chooseApex(1);
    else if (e.code === 'Digit3') game.chooseApex(2);
  });
  // number keys answer the deep (b59.148: 3 offered cards, no decline — one is taken)
  window.addEventListener('keydown', (e) => {
    if (game.mode !== 'deepchoice' || e.repeat) return;
    const m = /^Digit([1-3])$/.exec(e.code);
    if (m) game.chooseDeep(Number(m[1]) - 1);
  });

  // Phone: pause button, and tap-anywhere-to-resume on the pause overlay.
  el.pauseBtn.addEventListener('pointerdown', (e) => e.stopPropagation()); // don't fire the right-half dash zone
  el.pauseBtn.addEventListener('click', (e) => { e.stopPropagation(); game.togglePause(); });
  el.pause.addEventListener('click', () => {
    if (game.mode !== 'paused') return;
    // b59.113: with the quit ask up, a stray tap CANCELS it (back to
    // PAUSED) — it must not resume the game on a near-miss of QUIT.
    if (quitArmed) { disarmQuit(); return; }
    game.togglePause();
  });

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
  // b59.57 (device): the game-over screen keeps no fullscreen button — the
  // title and pause screens do.
  const fsBtns = [q('#fs-btn-title'), q('#fs-btn-pause')];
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

  // (R48: the re-light beat is gone with the dim — there is no 'dim' event.)

  // THE DEEP OFFERS (R37, b59.31 recurring): this moment's 3 cards (drawn
  // from the not-yet-held only). b59.148 (player): the decline slot is
  // gone — the deep's word is a commitment, one of the three is taken.
  function showDeepChoice() {
    el.deepcards.innerHTML = '';
    (game.deepOffer || []).forEach((c, i) => {
      const card = document.createElement('button');
      card.className = 'card';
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
  game.on('apex', showApex); // b59.31: the Level-10 branch

  game.on('levelup', showLevelUp);
  // Portal acts (R39): depth advances through the portal, not the old 90s
  // tick — the toast now announces the descent + the new world.
  game.on('descend', ({ depth, theme }) => toast('DEPTH ' + depth + ' — ' + CFG.themes.names[theme]));
  game.on('start', setMode);

  // --- b59.47: the run list (title screen) ---------------------------------
  // Top-5 named runs by DEPTH, then TIME (b59.125: the score is gone —
  // the ledger's axes are how far and how fast). A row wears the title
  // the run earned ("Depths Dweller Arthu"); a run with no title shows
  // the name alone. Hidden until the first saved run.
  function updateScores(list) {
    el.scoreRows.innerHTML = '';
    if (!list || !list.length) { el.scoresEmpty.classList.remove('hidden'); return; }
    el.scoresEmpty.classList.add('hidden');
    for (const e of list) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'sc-name';
      if (e.title) {
        const t = document.createElement('span');
        t.className = 'sc-title';
        // b59.167 (player, on the b59.166 frames: "No only the reaper should
        // be red, the other 2 titles stay yellow"): the summit title wears
        // the amber→red fade; Dweller/Master keep their yellow.
        if (e.title === TITLES[0].name) t.classList.add('reaper');
        t.textContent = e.title + ' ';
        name.appendChild(t);
      }
      name.appendChild(document.createTextNode(e.name));
      const meta = document.createElement('span');
      meta.className = 'sc-meta';
      // QA B3 (b59.47): a hand-edited entry without ts renders no date,
      // not "Invalid Date".
      const date = e.ts ? new Date(e.ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
      // b59.125: depth + the time to first reach it (e.time), not score.
      meta.textContent = `depth ${e.depth} · ${fmtTime(e.time)}${date ? ' · ' + date : ''}`;
      li.appendChild(name); li.appendChild(meta);
      el.scoreRows.appendChild(li);
    }
  }

  // --- b59.47: the title ceremony -------------------------------------------
  // The player's script, on the beats they set: the screen goes dark,
  // "In recognition of your brave venture through {N} depths", 3s,
  // "we award you the title of", 4s, the title. A moment with a door:
  // CONTINUE appears after the reveal (b59.108), the auto-advance is the
  // safety net. main.js drives tick() each frame and pays the voice
  // through the hooks (cer.hooks — b59.108 fixed the scope crash).
  // b59.108 (device): the lines sat at the BOTTOM until the title's
  // auto-margin re-centered the group, and once the text was in there was
  // no door. Both fixed: (1) every line keeps its layout box — opacity
  // fades only, space reserved — so the block never moves as lines land;
  // (2) CONTINUE is the door at the 8.5s mark (the title's fade has just
  // settled), the auto-advance (now 14s) is only the safety net.
  const CER = { l2: 3000, reveal: 7000, btn: 8500, out: 14000 };
  let cer = null;
  function startCeremony({ n, title, name }, hooks) {
    cer = { t0: performance.now(), hooks, shownL2: false, shownTitle: false, shownBtn: false, done: false };
    el.cerL1.textContent = `In recognition of your brave venture through ${n} depths`; // b59.166 (player): "depths"
    el.cerL2.textContent = 'we award you the title of';
    el.cerTitle.textContent = `${title} ${name}`;
    el.cerL1.classList.remove('on');
    el.cerL2.classList.remove('on');
    el.cerTitle.classList.remove('on');
    el.cerContinue.classList.remove('on'); // invisible + untappable until its beat
    el.ceremony.classList.remove('hidden');
    void el.ceremony.offsetWidth; // reflow: the first fade needs a start frame
    el.cerL1.classList.add('on');
    hooks.onStart && hooks.onStart();
  }
  function finishCeremony() {
    if (!cer || cer.done) return;
    cer.done = true;
    el.ceremony.classList.add('hidden');
    cer.hooks.onDone && cer.hooks.onDone();
  }
  el.cerContinue.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.cerContinue.addEventListener('click', (e) => { e.stopPropagation(); finishCeremony(); });
  function tick(now) {
    if (!cer || cer.done) return;
    const t = now - cer.t0;
    if (t >= CER.l2 && !cer.shownL2) {
      cer.shownL2 = true;
      el.cerL2.classList.add('on');
    }
    if (t >= CER.reveal && !cer.shownTitle) {
      cer.shownTitle = true;
      el.cerTitle.classList.add('on');
      cer.hooks.onReveal && cer.hooks.onReveal();
    }
    if (t >= CER.btn && !cer.shownBtn) {
      cer.shownBtn = true;
      el.cerContinue.classList.add('on');
    }
    if (t >= CER.out) finishCeremony();
  }

  return { setMode, updateHud, updateDash, showGameOver, setMuted, updateScores, startCeremony, tick, openScores, closeScores, isScoresOpen, openContinueChoice, closeContinueChoice, isContinueOpen, armQuit, disarmQuit };
}
