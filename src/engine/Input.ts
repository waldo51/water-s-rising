import { createEmptyIntent, type InputIntent } from '../game/State.ts';

export const SWIPE_WINDOW_MS = 80;
export const SWIPE_MIN_DISTANCE_PX = 28;
export const SWIPE_MIN_VELOCITY_PX_MS = 0.65;
export const TAP_MAX_DURATION_MS = 240;
export const TAP_MAX_DISTANCE_PX = 18;
export const HOLD_ACTIVATION_MS = 240;
export const DRAG_DEADZONE_PX = 12;
export const DRAG_MAX_RADIUS_PX = 58;

interface PointerSample {
  x: number;
  y: number;
  t: number;
}

export interface ViewportMetrics {
  width: number;
  height: number;
}

/**
 * Pure, DOM-free one-thumb gesture classifier implementing:
 * - Floating Drag (move)
 * - Quick Swipe within 80 ms window (directional dash)
 * - Short Tap (lantern pulse / title ignition)
 * - Press & Hold (raise lantern)
 */
export class GestureClassifier {
  private activePointerId: number | null = null;
  private startX = 0;
  private startY = 0;
  private startTime = 0;
  private currentX = 0;
  private currentY = 0;
  private maxDisplacement = 0;
  private dragging = false;
  private swiped = false;
  private samples: PointerSample[] = [];

  private moveX = 0;
  private moveZ = 0;
  private holdLantern = false;
  private pendingDash = false;
  private pendingDashDirX = 0;
  private pendingDashDirZ = -1;
  private pendingPulse = false;
  private pendingPulseDirX = 0;
  private pendingPulseDirZ = -1;
  private pendingTapIgnite = false;
  private pendingTouchAnchor = false;
  private touchAnchorNormX = 0;
  private touchAnchorNormY = 0;

  onPointerDown(
    pointerId: number,
    x: number,
    y: number,
    timeMs: number,
    viewport: ViewportMetrics,
  ): void {
    if (this.activePointerId !== null) return;
    this.activePointerId = pointerId;
    this.startX = x;
    this.startY = y;
    this.currentX = x;
    this.currentY = y;
    this.startTime = timeMs;
    this.maxDisplacement = 0;
    this.dragging = false;
    this.swiped = false;
    this.holdLantern = false;
    this.samples = [{ x, y, t: timeMs }];

    this.touchAnchorNormX = viewport.width > 0 ? (x / viewport.width) * 2 - 1 : 0;
    this.touchAnchorNormY = viewport.height > 0 ? (y / viewport.height) * 2 - 1 : 0;
  }

  onPointerMove(pointerId: number, x: number, y: number, timeMs: number): void {
    if (this.activePointerId !== pointerId) return;
    this.currentX = x;
    this.currentY = y;

    const dx = x - this.startX;
    const dy = y - this.startY;
    const disp = Math.hypot(dx, dy);
    if (disp > this.maxDisplacement) {
      this.maxDisplacement = disp;
    }

    this.samples.push({ x, y, t: timeMs });
    while (this.samples.length > 2 && timeMs - this.samples[0]!.t > SWIPE_WINDOW_MS) {
      this.samples.shift();
    }

    // Check quick swipe within the tuned 80 ms velocity window.
    if (!this.swiped && this.samples.length >= 2) {
      const oldest = this.samples[0]!;
      const dt = Math.max(1, timeMs - oldest.t);
      const sdx = x - oldest.x;
      const sdy = y - oldest.y;
      const sDist = Math.hypot(sdx, sdy);
      const velocity = sDist / dt;

      if (
        dt <= SWIPE_WINDOW_MS + 16 &&
        sDist >= SWIPE_MIN_DISTANCE_PX &&
        velocity >= SWIPE_MIN_VELOCITY_PX_MS
      ) {
        this.swiped = true;
        this.pendingDash = true;
        this.pendingDashDirX = sdx / sDist;
        this.pendingDashDirZ = sdy / sDist;
        this.holdLantern = false;
        return;
      }
    }

    // Floating virtual stick drag movement.
    if (disp >= DRAG_DEADZONE_PX) {
      if (!this.dragging) {
        this.dragging = true;
        this.pendingTouchAnchor = true;
      }
      this.holdLantern = false;
      const effective = Math.min(1, (disp - DRAG_DEADZONE_PX) / (DRAG_MAX_RADIUS_PX - DRAG_DEADZONE_PX));
      this.moveX = (dx / disp) * effective;
      this.moveZ = (dy / disp) * effective;
    } else {
      this.moveX = 0;
      this.moveZ = 0;
    }
  }

  onPointerUp(
    pointerId: number,
    x: number,
    y: number,
    timeMs: number,
    viewport: ViewportMetrics,
  ): void {
    if (this.activePointerId !== pointerId) return;
    this.onPointerMove(pointerId, x, y, timeMs);

    const duration = timeMs - this.startTime;
    if (!this.swiped && duration <= TAP_MAX_DURATION_MS && this.maxDisplacement <= TAP_MAX_DISTANCE_PX) {
      this.pendingTapIgnite = true;
      this.pendingPulse = true;
      const cx = viewport.width * 0.5;
      const cy = viewport.height * 0.5;
      const tdx = x - cx;
      const tdy = y - cy;
      const tDist = Math.hypot(tdx, tdy);
      if (tDist > 24) {
        this.pendingPulseDirX = tdx / tDist;
        this.pendingPulseDirZ = tdy / tDist;
      } else {
        this.pendingPulseDirX = 0;
        this.pendingPulseDirZ = 0;
      }
    }

    this.resetPointer();
  }

  onPointerCancel(pointerId: number): void {
    if (this.activePointerId !== pointerId) return;
    this.resetPointer();
  }

  private resetPointer(): void {
    this.activePointerId = null;
    this.dragging = false;
    this.swiped = false;
    this.holdLantern = false;
    this.moveX = 0;
    this.moveZ = 0;
    this.samples.length = 0;
  }

  sampleIntent(
    nowMs: number,
    playerX: number,
    playerZ: number,
    out?: InputIntent,
  ): InputIntent {
    const intent = out ?? createEmptyIntent();

    // Activate Press & Hold if stationary past hold threshold.
    if (
      this.activePointerId !== null &&
      !this.dragging &&
      !this.swiped &&
      this.maxDisplacement <= TAP_MAX_DISTANCE_PX &&
      nowMs - this.startTime >= HOLD_ACTIVATION_MS
    ) {
      this.holdLantern = true;
    }

    intent.moveX = this.moveX;
    intent.moveZ = this.moveZ;
    intent.holdLantern = this.holdLantern;

    intent.dash = this.pendingDash;
    intent.dashDirX = this.pendingDashDirX;
    intent.dashDirZ = this.pendingDashDirZ;

    intent.pulse = this.pendingPulse;
    intent.pulseDirX = this.pendingPulseDirX;
    intent.pulseDirZ = this.pendingPulseDirZ;

    intent.tapIgnite = this.pendingTapIgnite;

    if (this.pendingTouchAnchor) {
      intent.touchAnchorX = playerX + this.touchAnchorNormX * 2.4;
      intent.touchAnchorZ = playerZ + this.touchAnchorNormY * 2.4;
      this.pendingTouchAnchor = false;
    } else {
      intent.touchAnchorX = undefined;
      intent.touchAnchorZ = undefined;
    }

    // Clear one-shot triggers once consumed by a simulation tick.
    this.pendingDash = false;
    this.pendingPulse = false;
    this.pendingTapIgnite = false;

    return intent;
  }

  getActivePointerPosition(): { x: number; y: number } | null {
    if (this.activePointerId === null) return null;
    return { x: this.currentX, y: this.currentY };
  }
}

export interface InputController {
  sampleIntent(nowMs: number, playerX: number, playerZ: number, out?: InputIntent): InputIntent;
  dispose(): void;
}

/**
 * Attaches touch/pointer gestures to the full-bleed canvas plus seamless desktop keyboard support.
 */
export function createInputController(
  canvas: HTMLCanvasElement,
  onFirstGesture?: () => void,
): InputController {
  const classifier = new GestureClassifier();
  const keysDown = new Set<string>();
  let keyDashPending = false;
  let keyPulsePending = false;
  let keyTapIgnitePending = false;

  const getViewport = (): ViewportMetrics => ({
    width: canvas.clientWidth || window.innerWidth,
    height: canvas.clientHeight || window.innerHeight,
  });

  const handlePointerDown = (e: PointerEvent): void => {
    e.preventDefault();
    onFirstGesture?.();
    if (typeof canvas.setPointerCapture === 'function') {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events in tests may not support capture.
      }
    }
    classifier.onPointerDown(e.pointerId, e.clientX, e.clientY, e.timeStamp || performance.now(), getViewport());
  };

  const handlePointerMove = (e: PointerEvent): void => {
    e.preventDefault();
    classifier.onPointerMove(e.pointerId, e.clientX, e.clientY, e.timeStamp || performance.now());
  };

  const handlePointerUp = (e: PointerEvent): void => {
    e.preventDefault();
    classifier.onPointerUp(e.pointerId, e.clientX, e.clientY, e.timeStamp || performance.now(), getViewport());
  };

  const handlePointerCancel = (e: PointerEvent): void => {
    classifier.onPointerCancel(e.pointerId);
  };

  const handleKeyDown = (e: KeyboardEvent): void => {
    onFirstGesture?.();
    const code = e.code;
    keysDown.add(code);
    if (code === 'Space') {
      keyDashPending = true;
      keyTapIgnitePending = true;
    } else if (code === 'KeyE' || code === 'KeyJ' || code === 'Enter') {
      keyPulsePending = true;
      keyTapIgnitePending = true;
    }
  };

  const handleKeyUp = (e: KeyboardEvent): void => {
    keysDown.delete(e.code);
  };

  const handleBlur = (): void => {
    keysDown.clear();
  };

  canvas.addEventListener('pointerdown', handlePointerDown, { passive: false });
  canvas.addEventListener('pointermove', handlePointerMove, { passive: false });
  canvas.addEventListener('pointerup', handlePointerUp, { passive: false });
  canvas.addEventListener('pointercancel', handlePointerCancel);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', handleBlur);

  return {
    sampleIntent(
      nowMs: number,
      playerX: number,
      playerZ: number,
      out?: InputIntent,
    ): InputIntent {
      const intent = classifier.sampleIntent(nowMs, playerX, playerZ, out);

      // Blend desktop keyboard controls if active.
      let kx = 0;
      let kz = 0;
      if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) kx -= 1;
      if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) kx += 1;
      if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) kz -= 1;
      if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) kz += 1;

      if (kx !== 0 || kz !== 0) {
        const kLen = Math.hypot(kx, kz);
        intent.moveX = kx / kLen;
        intent.moveZ = kz / kLen;
      }

      if (keysDown.has('ShiftLeft') || keysDown.has('ShiftRight') || keysDown.has('KeyF')) {
        intent.holdLantern = true;
      }

      if (keyDashPending) {
        intent.dash = true;
        intent.dashDirX = intent.moveX;
        intent.dashDirZ = intent.moveZ;
        keyDashPending = false;
      }

      if (keyPulsePending) {
        intent.pulse = true;
        intent.pulseDirX = intent.moveX;
        intent.pulseDirZ = intent.moveZ;
        keyPulsePending = false;
      }

      if (keyTapIgnitePending) {
        intent.tapIgnite = true;
        keyTapIgnitePending = false;
      }

      return intent;
    },

    dispose(): void {
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    },
  };
}
