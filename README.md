<img src="public/favicon.svg" width="64" height="64" alt="Waters Rising lantern icon">

# Waters Rising

Real-time atmospheric zero-HUD roguelike Progressive Web App (PWA) set inside a sunlit, flooded Sea-of-Thieves-inspired stone temple. Guide a lantern-bearing corsair across turquoise lagoons, puzzle chambers, and rising tides using one-thumb gestures, procedural Web Audio synthesis, and a Three.js PBR + Bloom + depth-aware ocean rendering pipeline.

Live PWA: `https://waldo51.github.io/water-s-rising/`

## Architecture

- **`src/game/`** — Pure headless TypeScript simulation (`PRNG.ts`, `State.ts`, `RoomGen.ts`, `EnemyAI.ts`, `World.ts`, `Events.ts`). Contains **zero Three.js**, DOM, IndexedDB, or browser-global imports (strictly enforced by ESLint) so Vitest runs fast headless unit, replay, and 10,000-tick soak tests. Includes 5 distinct chamber archetypes (`courtyard_sanctuary`, `tide_crossing`, `prism_puzzle`, `cursed_arena`, `sun_dial_puzzle`) with Resonance Crystals, Sun Obelisks, Rune Shrines, and 1,000-seed connectivity verification.
- **`src/engine/`** — Fixed 60 Hz simulation accumulator (`Loop.ts`), one-thumb touch/pointer & keyboard gesture classifier (`Input.ts`), procedural Web Audio synthesizer (`Audio.ts`), and versioned IndexedDB auto-save (`Save.ts`).
- **`src/render/`** — Three.js showcase renderer (`Scene.ts`) featuring procedural tropical sky PMREM IBL, soft directional sun shadows (`PCFSoftShadowMap`), HDR `EffectComposer` + `UnrealBloomPass` + ACES `OutputPass`, 512×512 multi-map PBR stonework (albedo, Sobel normal, roughness), curved vaulted archways, sculpted boulders, coastal foliage (`Assets.ts`), depth-aware shoreline-foam ocean water with a 16-slot ripple ring buffer (`Water.ts`), and PBR shadow-casting Corsair & enemy meshes (`Entities.ts`).
- **`src/main.ts`** — Zero-HUD bootstrap, seamless tap-to-ignite AudioContext unlock, lifecycle auto-save, and deterministic `?qa=1` visual QA mode.

## One-Thumb Controls

- **Tap** — Ignite the lantern / emit a directional Lantern Pulse to ring Resonance Crystals and stun or banish enemies.
- **Floating Drag** — Touch anywhere and drag to move across temple platforms and lagoons.
- **Quick Swipe** — Rapid flick (within 80 ms) to dash with 250 ms invulnerability frames.
- **Press & Hold** — Raise the lantern to expand safe light, reveal whirlpools, stun nearby threats, and rapidly charge Sun Obelisks.
- *(Desktop fallback: `WASD`/Arrows to move, `Space` to dash, `E`/`Enter` to pulse, `Shift` to raise lantern.)*

## Commands

```bash
npm install
npm run dev            # Start Vite dev server
npm run typecheck      # Strict TypeScript check (tsc --noEmit)
npm run lint           # ESLint + src/game/ architectural boundary rules
npm run test           # Headless Vitest unit, replay, soak & integration suite
npm run test:coverage  # Vitest with >=85% coverage gate on src/game/
npm run build          # Production PWA build (Workbox SW + manifest)
npm run check:bundle   # Enforce sub-5 MB gzipped bundle budget
npm run test:e2e       # Playwright Mobile WebKit E2E & visual QA suite
```

## Deployment

`.github/workflows/deploy.yml` runs typecheck, lint, Vitest coverage, production build with `VITE_BASE_PATH="/${{ github.event.repository.name }}/"`, sub-5 MB gzipped bundle budget check, and Playwright Mobile WebKit QA before deploying to GitHub Pages on pushes to `main`.
