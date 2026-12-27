# DEEP DIMENSIONS — Art Direction (the GLOWWORM direction, pre-R46)

> Everything is light in the dark. You are the brightest thing alive.

## 1. Art statement

A pitch-black cavern where the only light is *life* — and your warm amber glow is
the single safe, friendly light in a room full of cold hostile light. The whole
game reads in one idea: **warm = you, cold = danger, white = pain.** If a pixel
is amber it's friendly; if it's cyan/violet/magenta it wants to eat you.

## 2. Color system

### Background (keep it dark so glows pop)
- Radial gradient centered on the player: inner `#0a0e24` (deep indigo) → outer `#04050e` (near-black). Gradient radius ≈ canvas width, so the "lit pocket" moves with the player.
- Vignette: second radial overlay, transparent center → `#000000` at 55% alpha at the screen edges, drawn normally (not additive).
- **Background luminance never exceeds 10%** at the lit center, **4%** at edges.

### Player — the safe light
- Core `#fff3c4` (near-white warm cream), radius 12 px; halo `#ffd36a` (amber), radius 36 px, radial gradient alpha 0.35 → 0, drawn additive.
- Tiny 3 px "head" dot in `#fff3c4` offset toward movement direction, plus a fading amber trail (see juice #6).
- **Why amber:** amber is the only warm color on screen (the Warden's red is the exception, and it reads as *threat*, not warmth). Cool creatures recede against it; the eye instantly sorts "mine" vs "theirs" by warmth alone.
- **The unlit state (dim):** a designed exception to "warm = you." While dim the player lerps over ~300 ms from amber to a cold ghost: body `#ffd36a`→`#a9bad6` (bright slate — the target was raised a notch in R7 so the shift registers on a bright phone screen), core `#fff3c4`→`#dfe6f2` (pale ghost, *not* white — white stays for pain), head `#ffffff`→`#cfd8e6`, trail and halo follow. The screen's only warm light becomes the Warden's red, and *you* are the cold thing — "I lost my warmth" reads at a glance.

### Creatures — one hue each, one silhouette each
| Creature | Hex | Hue | Silhouette (at a glance, at distance) |
|---|---|---|---|
| mote (chaser) | `#5fd7ff` | 197° | soft **circle**, r 12, gently pulsing (±10% over 1.2 s) with a short 12 px wobble tail behind it |
| dart (fast) | `#8dff9a` | 130° | **elongated teardrop/triangle** r 9, always pointing at the player — motion is its identity |
| husk (tank) | `#b48bff` | 264° | **hexagon** r 20, rotates slowly (9°/s), cracked 5 px core |
| spitter (keeps its range) | `#ff6ad5` | 320° | **diamond** r 14, with a 4 px "mouth" node on the player-facing edge that brightens as it winds up — the windup ends in a LUNGE through the player's spot (b59.23: basic enemies are contact-only; the mouth that glowed is the threat) |
| brood (splits) | `#2fe6a8` | 160° | **cluster of 3 circles**: parent r 10 + two r 6 satellites orbiting at 24 px |
| **Warden** (boss) | `#ff5252` | 4° | **a cave-eye**: r 40 red disc, 10 px white-hot pupil, outer ring of 8 slow-rotating spikes (12 px long, 10 px gap). Roughly 4× the area of a husk — you should see it from the edge of the arena |

Hue spread check (min gap): 4° → 130° → 160° → 197° → 264° → 320° → 4°+360.
**Minimum separation 30° — clear of the 20° rule.**

**The blind Warden** (while the player is dim) is the same silhouette swallowed by the dark: body lerps 55% toward `#1a2033`, halo alpha 0.95→0.5, inner glow `#ff8a8a` at alpha 0.2 (down from 0.9), pupil `#ffffff`→`#ff9a9a`. A faint red arc (alpha 0.35 — raised from 0.22 in R7 for phone legibility at `vs` 0.75, 1 radian tail) traces its 320 px orbit so the circling reads as *sweeping the dark*, and the last-sight point — where the spore volleys fire — pulses a `#ff8a8a` ring brighter (alpha 0.15→0.5, radius 18→30 px) as each volley nears.

**Clashes found in `config.js` and the fixes (this doc is authoritative):**
1. **`creatures.warden.color '#ffd36a' is identical to `palette.player`** — the boss is dressed as the player, destroying the "you = brightest warm thing" rule. **Fix: Warden → `#ff5252`.** Red also gives us the telegraph (it redshifts toward white-hot before charging).
2. **`brood '#37f0d0' (172°) vs `mote '#5fd7ff'` (197°)** — 25° apart, a cyan/teal twin pair that will blur together in a pack. **Fix: brood → `#2fe6a8`** (160°), which opens the gap to 37° and makes the "cluster" shape the primary ID.
3. **`dart '#8dff9a' (130°) vs the light-mote pickup `palette.mote '#b6ff9e'` (107°)** — 23° apart, and worse, the *enemy* and the *reward* are the same green. Keep the hues (design fixes pickups as pale green) and resolve it by **luminance + shape**: pickups render *dim* (2 px core `#b6ff9e`, 12 px halo at alpha 0.25, never brighter than half a creature's core); darts render *bright* (8 px core, 20 px halo) and are always elongated. A dim dot can't look like a bright dart.

### Projectiles & pickups
- **Player shots:** `#fff0b0` (pale warm gold). Rendered as a **streak**: 5 px core stretched to 18 px along velocity + 14 px halo. Additive.
- **Enemy shots — the Warden's radials only** (b59.23: basic enemies are contact-only, the spitter lunges instead of spitting): **`#ff8a8a`**. Rendered as **puffs**: soft 7 px circle with a 4 px darker center dot, *no streak* — a slow, soft, wobbling blob.
- **The rule:** *yours* is warm gold, fast, sharp, streaked. *theirs* is the Warden's red, slow, soft, puffy — and the only "theirs" that flies. A player should never misread a bullet.
- **Light-motes (XP pickup):** `#b6ff9e` pale green, 2 px core + 12 px halo at 0.25 alpha (dim — see clash #3), gently bobbing (±2 px, 1.5 s).

### UI accent
- **One HUD color: `#ffd36a`** (the player's amber) — score, level bar, dash cooldown ring all amber on dark. The HUD speaks your color. The only second color allowed in the HUD is `#ff5252`, used *only* for the HP bar below 30% (the low-HP state).

## 3. Contrast & readability rules (strict)
1. The player must always be the **brightest and warmest** thing on screen (cream core, 36 px halo). Nothing else may exceed its core luminance except the Warden's pupil.
2. **No two enemy hues within 20°** (current minimum is 30° — hold that line when adding creatures).
3. Background luminance **≤ 10%** at center, **≤ 4%** at edges. Glows only pop because the cave is dark.
4. Only the player (amber) and the Warden (red) may use **warm** colors. Everything else stays cool (cyan→violet) or dim pale-green (pickups).
5. **White is reserved for pain:** hit-flashes and the level-up flash only. No idle entity may render white except the player's core and the Warden's pupil. *(Amendment: enemy **cores** may be white-hot `#ffffff` — a small white heart inside a colored silhouette reads as "living light," not as pain, and matches the player's own white heart. Long-standing doc/code drift, closed R6.)*
6. Every enemy keeps a solid visible core **≥ 8 px** even at range; only pickups may go to 2 px.
7. Enemy projectiles are always magenta/red puffs; player projectiles always warm gold streaks (see above). No exceptions, no mutations may recolor projectiles.
8. The Warden is ≥ 3× the radius of any regular creature and is the only entity with spikes.

## 4. Juice checklist (implement in this order)
1. **Additive glow** — every light source draws core + halo with `globalCompositeOperation = 'lighter'`; halos are radial gradients, radius ≈ 3× core, alpha 0.35 → 0.
2. **Screen shake** — random camera offset, exponential decay (`fx.shakeDecay 4.5`): small hit 3 px / 120 ms, kill 6 px / 180 ms, player hurt 10 px / 250 ms, Warden charge 12 px / 400 ms.
3. **Hit-stop** — timeScale 0 for 30 ms on any kill (`fx.hitStop`), 80 ms when the Warden takes a hit.
4. **Hit-flash** — damaged entity renders its core as flat `#ffffff` for 80 ms, then lerps back over 60 ms.
5. **Kill burst** — 14 particles (`fx.killBurst`) in the creature's color, radial speeds 120–320 px/s, r 6 → 0 over 400 ms, additive, slight upward bias.
6. **Dash trail** — ghost copies of the player every 8 ms (`dash.trailEvery`), amber `#ffd36a` at alpha 0.5 → 0 over 250 ms, no halo on ghosts.
7. **Mote-magnet sparkle** — when a pickup crosses the magnet radius: 2 pale-green 2 px sparks + the mote's pull accelerates (`xp.magnetPull`), and it snaps in under 40 px.
8. **Low-HP vignette** — below 30% HP, red edge vignette `#ff2244`, alpha 0.12 + 0.12·sin(2πt/600 ms) — one pulse per 600 ms.
9. **Per-depth color shift** — on depth increase, lerp `bg1` hue by +35° (indigo → violet → teal…) over 2 s; keep saturation ~60%, lightness ≤ 8%.
10. **Drifting background motes** — ~40 specks, 1–2 px, alpha 0.08–0.15, drifting 6–14 px/s, scrolling at 0.3× camera speed (parallax depth). They are *never* pickups: no bob, no sparkle, no magnet response.
11. **Level-up flash** — 150 ms freeze (timeScale 0), then a white ring expands from the player at 800 px/s over 400 ms (alpha 0.4 → 0) plus 8% white full-screen fade for 300 ms.
12. **Warden telegraph** — 800 ms before a charge: core lers `#ff5252` → `#ffd7d7`, spikes extend 12 px, 200 ms pulse; at charge start add a 2 px `#ff5252` path line along the charge direction, 150 ms long.

## 5. Motion language
The player moves with soft exponential easing (lerp ≈ 12/s) so it feels like a creature through water — except the dash, which is a snappy un-eased burst. Particles die fast (≤ 500 ms) and never linger; nothing on screen should outlive its meaning. All glows pulse *slowly* (1.2–2 s sine, amplitude ~8–10% of size) so the world breathes; fast things (darts, projectiles) never pulse — motion speed *is* the warning.
