<img src="public/favicon.svg" width="64" height="64" alt="Waters Rising lantern icon">

# Waters Rising

Real-time atmospheric zero-HUD roguelike Progressive Web App (PWA) set inside a submerged, decaying stone sanctum. Guide a lantern-bearing pilgrim across flooded courtyards and rising dark water using one-thumb gestures, procedural Web Audio synthesis, and stylized Three.js cel/rim/water-ripple shaders.

## Architecture

- **`src/game/`** — Pure headless TypeScript simulation (`PRNG.ts`, `State.ts`, `RoomGen.ts`, `EnemyAI.ts`, `World.ts`, `Events.ts`). Zero Three.js, DOM, IndexedDB, or browser-global imports (strictly enforced by ESLint).
- **`src/engine/`** — Fixed 60 Hz simulation accumulator (`Loop.ts`), one-thumb touch/pointer & keyboard gesture classifier (`Input.ts`), procedural Web Audio synthesizer (`Audio.ts`), and IndexedDB run auto-save (`Save.ts`).
- **`src/render/`** — Mobile-optimized Three.js renderer (`Scene.ts`) with 1.5x DPR cap, stylized cel/Fresnel rim/height-fog stonework (`Assets.ts`), 16-slot interactive water ripple ring-buffer shader (`Water.ts`), and instanced rain/entity/particle pools (`Entities.ts`).
- **`src/main.ts`** — Zero-HUD bootstrap, seamless tap-to-ignite AudioContext unlock, lifecycle auto-save, and deterministic `?qa=1` visual QA mode.

## One-Thumb Controls

- **Tap** — Ignite the lantern from darkness / emit a directional Lantern Pulse to stun and banish shadows.
- **Floating Drag** — Touch anywhere and drag to move through flooded stone courtyards.
- **Quick Swipe** — Rapid flick (within 80 ms) to dash with 250 ms invulnerability frames.
- **Press & Hold** — Raise the lantern to expand safe light, reveal submerged whirlpools, and stun nearby threats.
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
