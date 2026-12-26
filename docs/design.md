# GLOWWORM — Design Brief

> "Feed. Glow. Survive."

A top-down, auto-attacking arena roguelite. You are a tiny bioluminescent
glowworm trapped in a lightless cavern. Steer, dash, and let your light do
the fighting. Feed on light-motes, evolve through mutations, and survive
escalating waves of cave-creatures.

## Core fantasy
You are small and fragile, but your glow is a weapon. The more you feed and
evolve, the brighter and more terrifying you become. Staying in flow (keeping
the combo) makes you a beacon — and everything wants to reach the light.

## Controls
- Move: WASD / Arrow keys (8-way) — or the left-half virtual stick on touch
- Dash: Space / Shift (short burst + brief invulnerability, on a cooldown)
  — or, on touch, a tap anywhere on the right half of the screen
- Pause: P / Esc — or the pause button on touch (tap the screen to resume)
- Mute: M
- Start / Retry: Enter or click (any tap)

Combat is automatic: your light fires at the nearest creature. The player's
only jobs are *positioning* and *dashing*. Comfortable and accessible, but
skill still matters (kiting, saving the dash, baiting packs).

## Loop
1. Wave director spawns creatures from the edges, scaling with time ("depth").
2. Kills drop light-motes → magnet pulls them in → level up.
3. On level up: the world freezes; pick 1 of 3 **mutations**.
4. Every 90 seconds the depth rises: palette shifts, pressure up, and a
   **Warden** appears. The cave falls quiet — normal spawns pause while the
   Warden lives; when it dies, the whole field bursts into light-motes and
   the arena breathes for a few seconds. The heartbeat of the run. (If a
   Warden is still alive when the next tick lands, that tick's Warden is
   skipped — the live one is the heartbeat; the depth still rises.)
5. Die → game over with stats + best score (localStorage). Retry in one tap.

## Systems
- **Player**: HP, move, dash (i-frames + cooldown), auto-weapon, magnet, regen.
- **Glow — the identity**: your light is fuel. It decays constantly; kills,
  motes, and Warden kills feed it. When it fails you **fade to dim**: you heal,
  the swarm loses you (far enemies drift to your last-sighted spot), and the
  Warden goes blind, sweeping an arc and homing in on you in the dark. Flaring
  back scatters everything close and snaps the swarm back to you. While dim,
  your range halves and your light strikes softer. The halo *is* the meter.
- **Creatures**: mote (chaser), dart (fast), husk (tank), spitter (ranged),
  Warden (boss, each depth — hunts you, and hunts your *light*).
- **Beacon**: a rolling kill-streak (kills within 2.6 s) swells your glow and
  grants up to +50% damage; any hit breaks it. Good play should feel like power.
- **Dash** damages and scatters the creatures you phase through (1.5× your
  weapon damage), so dashing is a tool, not just an escape.
- **The Deck**: 20 mutation cards, all available from run 1 (R36 removed
  the Lumen gate that had locked 13 of them — the "always the same cards"
  report was the 5-card starter pool, not broken RNG). Level-up offers 3;
  a card you already own rolls at 1.5×, so a build leans toward coherence
  without railroading. Several cards invert the rules (the dim economy,
  the kill as a beat, death as a resource) rather than scale stats — the
  fork is the fun. Radiance pads a roll when most paths are maxed.
- **Projectiles**: speed, size, damage, pierce, lifetime.
- **Mutations** (20): damage, fire rate, +projectile, pierce, projectile
  size, dash cooldown, max HP, lifesteal, crit, homing bolts, aoe-on-kill,
  thorns — and the novel set: dim-veil (Hollow), flare dash, kill-hitstop
  rhythm (Slow Light), dim double-glow (Dark Drink), re-light 2× kill
  (First Light), kill-cost damage (Black Feast), one-shot revive (Last
  Light), re-light fever.
- **Touch**: left-half virtual stick (analog), right-half dash zone (tap
  anywhere to dash; a faint see-through marker shows the cooldown), pause
  button; the game targets any screen size and zooms out on small ones.
  A fullscreen button (title + game-over + pause) puts Android phones into
  landscape fullscreen: the browser bar is hidden and the screen locks
  landscape after entry (the lock is only legal in fullscreen; released on
  exit). Two guards make this safe on Androids whose viewport jumps on
  fullscreen entry: the layout viewport is pinned to its pre-fullscreen
  short edge via the viewport meta (main.js pinViewport), and the camera
  zoom may only zoom out from the first view (render.js vsBase). On iOS the
  platform forbids document fullscreen, so the button hides and the rotate
  hint stands in. A fresh touch run starts HELD under the MOVE/DASH hint
  line until the first touch.
- **Juice**: particles, screen shake, hit-stop, hit flash, additive glow,
  vignette, drifting background motes, procedural music that intensifies.

## Art direction
Deep indigo/black cavern. Additive neon glow everywhere. Player = warm amber
with a bright head and a fading trail. Creatures = cyan/teal/violet/magenta.
Motes = pale green. Everything rendered procedurally on canvas (no image
assets) → fully static, fast, cohesive.

## Non-goals (deliberate)
- No backend, no builds, no external CDNs beyond optional fonts (system fonts
  used instead). Pure static site for GitHub Pages.
- No forced orientation on phones: portrait works (zoomed out), landscape reads
  better; a gentle hint, not a wall.
