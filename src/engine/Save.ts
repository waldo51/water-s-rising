import { del, get, set } from 'idb-keyval';
import { STATE_VERSION, type WorldState } from '../game/State.ts';

export const SAVE_STORAGE_KEY = 'waters-rising:run-state:v1';

export interface SaveEnvelope {
  schemaVersion: number;
  savedAt: number;
  state: WorldState;
}

export interface KeyValAdapter {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

const defaultAdapter: KeyValAdapter = {
  get: <T>(key: string) => get<T>(key),
  set: (key: string, value: unknown) => set(key, value),
  del: (key: string) => del(key),
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isValidWorldState(candidate: unknown): candidate is WorldState {
  if (!candidate || typeof candidate !== 'object') return false;
  const s = candidate as Partial<WorldState>;
  if (s.version !== STATE_VERSION) return false;
  if (s.phase !== 'title' && s.phase !== 'playing' && s.phase !== 'extinguished') return false;
  if (!isFiniteNumber(s.runSeed) || !isFiniteNumber(s.rngState)) return false;
  if (!isFiniteNumber(s.chamberIndex) || !isFiniteNumber(s.waterLevel)) return false;
  if (!s.player || typeof s.player !== 'object') return false;
  if (!isFiniteNumber(s.player.x) || !isFiniteNumber(s.player.z) || !isFiniteNumber(s.player.fuel)) {
    return false;
  }
  if (
    !s.room ||
    typeof s.room !== 'object' ||
    !Array.isArray(s.room.shrines) ||
    !Array.isArray(s.room.crystals) ||
    !Array.isArray(s.room.obelisks)
  ) {
    return false;
  }
  if (!Array.isArray(s.enemies)) return false;
  return true;
}

export class SaveManager {
  private readonly store: KeyValAdapter;
  private readonly key: string;

  constructor(store: KeyValAdapter = defaultAdapter, key = SAVE_STORAGE_KEY) {
    this.store = store;
    this.key = key;
  }

  async saveRun(state: WorldState): Promise<boolean> {
    if (state.phase !== 'playing') {
      return false;
    }
    try {
      const cloned: WorldState = JSON.parse(JSON.stringify(state)) as WorldState;
      const envelope: SaveEnvelope = {
        schemaVersion: STATE_VERSION,
        savedAt: Date.now(),
        state: cloned,
      };
      await this.store.set(this.key, envelope);
      return true;
    } catch {
      return false;
    }
  }

  async loadRun(): Promise<WorldState | null> {
    try {
      const raw = await this.store.get<unknown>(this.key);
      if (!raw || typeof raw !== 'object') return null;
      const envelope = raw as Partial<SaveEnvelope>;
      if (envelope.schemaVersion !== STATE_VERSION) return null;
      if (!isValidWorldState(envelope.state)) return null;
      return envelope.state;
    } catch {
      return null;
    }
  }

  async clearRun(): Promise<void> {
    try {
      await this.store.del(this.key);
    } catch {
      // Ignore storage failures in private browsing modes.
    }
  }
}
