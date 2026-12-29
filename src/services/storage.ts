// Storage abstraction for LinguaLens.
//
// Native (Capacitor iOS): @capacitor/preferences — persists in iOS app sandbox via NSUserDefaults
// (encrypted by Data Protection class), survives app launches and updates.
// Web: window.localStorage.
//
// Security invariant: raw API keys are NEVER persisted to localStorage or Preferences.
// Any attempt to write secret key fields inside `lingualens_settings` is scrubbed before
// persistence, and legacy plaintext keys found on hydrate are removed automatically.

import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { SETTINGS_KEY } from '../config/constants';

const isNative = Capacitor.isNativePlatform();
const SECRET_SETTING_FIELDS = ['apiKey', 'apiKeyOpenAI', 'apiKeyAnthropic'] as const;

const cache = new Map<string, string>();
let hydrated = false;
const pending = new Map<string, Promise<void>>();

function serialWrite(key: string, write: () => Promise<void>): Promise<void> {
  const next = (pending.get(key) ?? Promise.resolve()).catch(() => {}).then(write);
  pending.set(key, next);
  void next.finally(() => { if (pending.get(key) === next) pending.delete(key); }).catch(() => {});
  return next;
}

function scrubSettingsPayload(key: string, raw: string): { value: string; changed: boolean } {
  if (key !== SETTINGS_KEY) return { value: raw, changed: false };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { value: raw, changed: false };
    }
    let changed = false;
    for (const field of SECRET_SETTING_FIELDS) {
      if (field in parsed) {
        delete parsed[field];
        changed = true;
      }
    }
    if (parsed.provider === 'anthropic') {
      parsed.provider = 'gemini';
      changed = true;
    }
    if ('modelAnthropic' in parsed) {
      delete parsed.modelAnthropic;
      changed = true;
    }
    return { value: changed ? JSON.stringify(parsed) : raw, changed };
  } catch {
    return { value: raw, changed: false };
  }
}

export const Storage = {
  /** Pre-load known keys into the in-memory cache and scrub any legacy plaintext API keys. */
  async hydrate(keys: string[]): Promise<void> {
    if (!isNative) {
      for (const k of keys) {
        const v = localStorage.getItem(k);
        if (v !== null) {
          const scrubbed = scrubSettingsPayload(k, v);
          if (scrubbed.changed) {
            localStorage.setItem(k, scrubbed.value);
          }
          cache.set(k, scrubbed.value);
        }
      }
      hydrated = true;
      return;
    }
    await Promise.all(
      keys.map(async (k) => {
        const { value } = await Preferences.get({ key: k });
        if (value !== null) {
          const scrubbed = scrubSettingsPayload(k, value);
          if (scrubbed.changed) {
            await Preferences.set({ key: k, value: scrubbed.value });
          }
          cache.set(k, scrubbed.value);
        }
      }),
    );
    hydrated = true;
  },

  isHydrated(): boolean {
    return hydrated;
  },

  /** Synchronous read. On web, transparently reads localStorage if cache miss. On native, returns null if un-hydrated. */
  getSync(key: string): string | null {
    if (cache.has(key)) return cache.get(key)!;
    if (!isNative) {
      const v = localStorage.getItem(key);
      if (v !== null) {
        const scrubbed = scrubSettingsPayload(key, v);
        if (scrubbed.changed) {
          try {
            localStorage.setItem(key, scrubbed.value);
          } catch {
            // ignore storage quota errors on passive read
          }
        }
        cache.set(key, scrubbed.value);
        return scrubbed.value;
      }
    }
    return null;
  },

  /** Publish to cache only after persistence succeeds; preserve per-key write order and strip raw API keys. */
  async set(key: string, value: string): Promise<void> {
    const safeValue = scrubSettingsPayload(key, value).value;
    await serialWrite(key, async () => {
      if (isNative) await Preferences.set({ key, value: safeValue });
      else localStorage.setItem(key, safeValue);
      cache.set(key, safeValue);
    });
  },

  /** For callers with no success UI; failures are explicitly handled. */
  setFireAndForget(key: string, value: string): void {
    void Storage.set(key, value).catch(() => {});
  },

  async remove(key: string): Promise<void> {
    await serialWrite(key, async () => {
      if (isNative) await Preferences.remove({ key });
      else localStorage.removeItem(key);
      cache.delete(key);
    });
  },
};

export const isNativePlatform = isNative;
