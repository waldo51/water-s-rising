import { expect, test } from '@playwright/test';

interface QASnapshot {
  phase: 'title' | 'playing' | 'extinguished';
  runSeed: number;
  tick: number;
  elapsed: number;
  chamberIndex: number;
  waterLevel: number;
  waterPressure: number;
  doorUnlocked: boolean;
  player: {
    x: number;
    z: number;
    fuel: number;
    maxFuel: number;
    dashReady: boolean;
    holdingLantern: boolean;
    iFrameTimer: number;
  };
  enemyCount: number;
  shrineCount: number;
  stats: {
    chambersCleared: number;
    shrinesLit: number;
    enemiesBanished: number;
    dashesUsed: number;
    pulsesCast: number;
  };
  audioUnlocked: boolean;
  renderer: {
    backend: 'webgl2' | 'webgl';
    webGpuSupported: boolean;
    dpr: number;
    drawCalls: number;
    triangles: number;
    contextLost: boolean;
  };
}

declare global {
  interface Window {
    __QA_STATE__?: QASnapshot;
  }
}

test.describe('Waters Rising — Mobile WebKit E2E & Visual QA', () => {
  test('boots with zero shader/console errors, strict zero-HUD, valid PWA manifest, and draw-call budget', async ({
    page,
    request,
  }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('./?qa=1&seed=42&fixedTime=1.5&phase=playing');
    await page.waitForFunction(() => Boolean(window.__QA_STATE__));

    const state = await page.evaluate(() => window.__QA_STATE__!);
    expect(state.runSeed).toBe(42);
    expect(state.phase).toBe('playing');
    expect(state.renderer.contextLost).toBe(false);
    expect(state.renderer.dpr).toBeLessThanOrEqual(1.5);
    expect(state.renderer.drawCalls).toBeGreaterThan(0);
    expect(state.renderer.drawCalls).toBeLessThan(40);

    // Strict Zero-HUD check: no UI buttons, menus, or visible text chrome.
    const uiCheck = await page.evaluate(() => {
      const visibleText = (document.body.innerText || '').trim();
      const buttons = document.querySelectorAll('button, input, nav, header, footer').length;
      const canvas = document.getElementById('sanctum-canvas');
      return {
        visibleText,
        buttons,
        hasCanvas: Boolean(canvas),
      };
    });
    expect(uiCheck.hasCanvas).toBe(true);
    expect(uiCheck.buttons).toBe(0);
    expect(uiCheck.visibleText).toBe('');

    // Verify PWA manifest and icon assets serve cleanly.
    const manifestRes = await request.get('./manifest.webmanifest');
    expect(manifestRes.ok()).toBe(true);
    const manifest = (await manifestRes.json()) as {
      display: string;
      orientation: string;
      icons: { src: string }[];
    };
    expect(manifest.display).toBe('standalone');
    expect(manifest.orientation).toBe('portrait');
    for (const icon of manifest.icons) {
      const iconRes = await request.get(`./${icon.src}`);
      expect(iconRes.ok()).toBe(true);
    }

    // Verify deterministic screenshot renders rich non-blank 3D scene.
    const shot = await page.screenshot({ path: 'test-results/qa-flooded-courtyard.png' });
    expect(shot.byteLength).toBeGreaterThan(8_000);

    expect(errors).toEqual([]);
  });

  test('handles seamless title tap ignition, floating drag movement, quick swipe dash, and tap pulse', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('./?qa=1&seed=42&phase=title');
    await page.waitForFunction(() => Boolean(window.__QA_STATE__));

    const initial = await page.evaluate(() => window.__QA_STATE__!);
    expect(initial.phase).toBe('title');

    // Tap anywhere to ignite lantern and transition directly into live gameplay.
    await page.evaluate(() => {
      const canvas = document.getElementById('sanctum-canvas')!;
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 1,
          clientX: 195,
          clientY: 500,
          bubbles: true,
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerId: 1,
          clientX: 195,
          clientY: 500,
          bubbles: true,
        }),
      );
    });

    await page.waitForFunction(() => window.__QA_STATE__?.phase === 'playing');
    const afterIgnite = await page.evaluate(() => window.__QA_STATE__!);
    expect(afterIgnite.phase).toBe('playing');

    // Floating drag north for ~350 ms and verify player translates northward.
    const startZ = afterIgnite.player.z;
    await page.evaluate(() => {
      const canvas = document.getElementById('sanctum-canvas')!;
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 2,
          clientX: 195,
          clientY: 640,
          bubbles: true,
        }),
      );
    });
    await page.waitForTimeout(120);
    await page.evaluate(() => {
      const canvas = document.getElementById('sanctum-canvas')!;
      canvas.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 2,
          clientX: 195,
          clientY: 580,
          bubbles: true,
        }),
      );
    });
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      const canvas = document.getElementById('sanctum-canvas')!;
      canvas.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerId: 2,
          clientX: 195,
          clientY: 580,
          bubbles: true,
        }),
      );
    });

    const afterDrag = await page.evaluate(() => window.__QA_STATE__!);
    expect(afterDrag.player.z).toBeLessThan(startZ - 0.3);

    // Quick swipe right within the 80 ms window -> triggers Dash with i-frames.
    // Dispatched without setTimeout between down/move so software-WebGL CI frame stalls cannot inflate dt.
    await page.evaluate(() => {
      const canvas = document.getElementById('sanctum-canvas')!;
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 3,
          clientX: 150,
          clientY: 600,
          bubbles: true,
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 3,
          clientX: 255,
          clientY: 600,
          bubbles: true,
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerId: 3,
          clientX: 255,
          clientY: 600,
          bubbles: true,
        }),
      );
    });

    await page.waitForFunction(() => (window.__QA_STATE__?.stats.dashesUsed ?? 0) >= 1);

    // Wait for dash duration to complete, then short tap -> triggers Lantern Pulse.
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const canvas = document.getElementById('sanctum-canvas')!;
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 4,
          clientX: 260,
          clientY: 360,
          bubbles: true,
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent('pointerup', {
          pointerId: 4,
          clientX: 262,
          clientY: 360,
          bubbles: true,
        }),
      );
    });

    await page.waitForFunction(() => (window.__QA_STATE__?.stats.pulsesCast ?? 0) >= 1);

    // Frame-budget & stability telemetry check over 15 frames.
    const perf = await page.evaluate(async () => {
      const deltas: number[] = [];
      let prev = performance.now();
      await new Promise<void>((resolve) => {
        let count = 0;
        const step = (now: number) => {
          deltas.push(now - prev);
          prev = now;
          count += 1;
          if (count >= 15) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      deltas.sort((a, b) => a - b);
      const p95 = deltas[Math.floor(deltas.length * 0.95)] ?? 0;
      return { frames: deltas.length, p95 };
    });

    expect(perf.frames).toBe(15);
    expect(perf.p95).toBeLessThan(process.env.CI ? 500 : 120);
    expect(errors).toEqual([]);
  });
});
