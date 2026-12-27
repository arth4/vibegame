# Future Ideas — unimplemented seeds

> Player-supplied inspiration seeds, recorded **not** to be built on sight. Names are
> not final. Each seed lists the design questions it raises for the committee
> (FE / GD / AC / Audio) so a future round can start from the tensions, not the
> title. Nothing here is a commitment; the campaign ships 20 worlds at a time.

## New worlds

### 1. "Pixeltech" — a pixely, virtual, techy land

- A brand-new FORM axis: chunky pixel/sprite rendering (no-AA blocks) against a
  campaign that is otherwise vector + glow + faceted. Strong R42 candidate —
  "pixel" is the one form family the 20 current worlds don't use.
- Tensions: the legibility grammar (enemy / projectile / pickup / descent) has to
  survive at low resolution; the enemy-size floor and ink floor are measured in
  logical radius — a pixel sprite's "ink" is block coverage, and the Case N gate
  needs to stay honest for it. Parallax depth rule (Case T) unchanged.
- Audio: needs its own `MUSIC_THEMES` entry — square-wave plucks are the obvious
  material; must not blur with circuit (wired square) or mecha (iron square).
- Watch the collision with **circuit** (the existing tech world): "virtual techy
  land" has to be a different *place*, not a re-skin.

### 2. "Pirate"

- Material: wood, rope, sailcloth, brass, water. Enemy family candidates:
  cutlasses, harpoons, sea creatures, parrots — the AC's referent test applies
  (a drawn hook must read as a hook).
- Cool/warm channel contract: ocean-worlds already own the deep blues; pirate
  needs its own threat channel (rust-red? bone-white?) without stealing ocean's.
- Beat candidates: swinging rigging, creaking plank, barnacle drip.
- Audio: fife/brass character — a pluck voice the campaign hasn't used; tempo
  should sit between pantry's skitter and storm's drive.

### 3. "Food"

- **Overlap warning:** pantry ("the Larder") is already a food world. This seed
  either replaces/retires pantry or must be a clearly different *place*
  (e.g. pantry = stored/preserved food, this one = something else — the player's
  intent should be clarified before a design round).
- If it survives the overlap check: the AC must keep the pickup channel distinct
  (berry/confetti/coin are all taken — the pickup-ring escape hatch exists).
- Candy already owns sweet/toy; this world would need salt/savory/bakery ground
  truth to not blur.

### 4. "Pacman" — you are the ghost; all enemies are pacman-like

- The campaign's first **role inversion**: the player is the hunted-thing's
  opposite (a ghost), the swarm is a family of eaters with distinct chomp
  behaviors. The Warden becomes the one Pacman that can't be eaten (or the
  Pac-Man himself, closing the room).
- Tensions: the cool=warm channel contract (warm = you, cool = threat) needs a
  worked-out palette for a yellow-ghost player on a maze-like ground; the
  "you are the ghost" read must survive the ladybug's three-segment body
  (segShape is per-world, so a ghost shape is feasible).
- Ground: a maze is a regular-grid risk under the no-lockable-tile rule (R44) —
  the maze would need the irregularity tools (variable corridor width, breaks,
  aperiodic noise) to pass the flip/tiling gate.
- Audio: the power-pellet / eaten / chomp vocabulary is the whole identity —
  a distinct `MUSIC_THEMES` entry with a walk pattern that "chases" (repeating
  4-bar chase loops are a new form for the composer machinery).

## Process notes

- When a seed is promoted: it goes through the normal committee loop (design →
  playable slice → FE/QA in parallel → art critic roster frame → AC beauty +
  distinctness verdicts), and every standing gate must pass for it (enemy-size
  floor, dart ink floor, parallax depth contract, music invariants, torus-exact
  tiles).
- The 20-world roster is a moving target: promoting a seed may retire or
  re-work an existing world (see the Food/pantry overlap above).
