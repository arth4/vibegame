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
- Move: WASD / Arrow keys (8-way)
- Dash: Space / Shift (short burst + brief invulnerability, on a cooldown)
- Pause: P / Esc
- Mute: M
- Start / Retry: Enter or click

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
   the arena breathes for a few seconds. The heartbeat of the run.
5. Die → game over with stats + best score (localStorage). Retry in one tap.

## Systems
- **Player**: HP, move, dash (i-frames + cooldown), auto-weapon, magnet, regen.
- **Creatures**: mote (chaser), dart (fast), husk (tank), spitter (ranged),
  Warden (boss, each depth).
- **Beacon**: a rolling kill-streak (kills within 2.6 s) swells your glow and
  grants up to +50% damage; any hit breaks it. Good play should feel like power.
- **Dash** damages and scatters the creatures you phase through (1.5× your
  weapon damage), so dashing is a tool, not just an escape.
- **Projectiles**: speed, size, damage, pierce, lifetime.
- **Mutations** (~14): damage, fire rate, +projectile, pierce, projectile
  speed/size, move speed, dash cooldown, magnet radius, max HP, regen,
  lifesteal, crit, homing motes, aoe-on-kill, thorns.
- **Juice**: particles, screen shake, hit-stop, hit flash, additive glow,
  vignette, drifting background motes, procedural music that intensifies.

## Art direction
Deep indigo/black cavern. Additive neon glow everywhere. Player = warm amber
with a bright head and a fading trail. Creatures = cyan/teal/violet/magenta.
Motes = pale green. Everything rendered procedurally on canvas (no image
assets) → fully static, fast, cohesive.

## Non-goals (deliberate)
- No mobile/touch (desktop keyboard game; canvas is responsive).
- No backend, no builds, no external CDNs beyond optional fonts (system fonts
  used instead). Pure static site for GitHub Pages.
