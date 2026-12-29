import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/storage', () => ({
  Storage: {
    getSync: vi.fn(() => null),
    set: vi.fn(async () => {}),
  },
}));

import { Storage } from '../services/storage';
import { SettingsStore } from './settingsStore';

beforeEach(() => {
  vi.stubEnv('VITE_GEMINI_API_KEY', 'fixture-build-key');
  vi.stubEnv('VITE_AI_PROXY_URL', '');
  vi.mocked(Storage.getSync).mockReturnValue(null);
  vi.mocked(Storage.set).mockClear();
  SettingsStore.clearSessionApiKeys();
});

afterEach(() => {
  SettingsStore.clearSessionApiKeys();
  vi.unstubAllEnvs();
});

describe('Gemini key source & ephemeral session BYOK', () => {
  it('does not use a build-time key in production', () => {
    vi.stubEnv('DEV', false);
    expect(SettingsStore.getGeminiKey()).toBe('');
    expect(SettingsStore.hasAccess()).toBe(false);
  });

  it('keeps the development-only environment fallback', () => {
    vi.stubEnv('DEV', true);
    expect(SettingsStore.getGeminiKey()).toBe('fixture-build-key');
  });

  it('uses an in-memory session key in production and never persists raw keys to storage', async () => {
    vi.stubEnv('DEV', false);
    await SettingsStore.update({ apiKey: 'fixture-user-key', modelGemini: 'gemini-2.5-pro' });
    expect(SettingsStore.getGeminiKey()).toBe('fixture-user-key');
    expect(SettingsStore.hasAccess()).toBe(true);

    expect(Storage.set).toHaveBeenCalledTimes(1);
    const [, persistedJson] = vi.mocked(Storage.set).mock.calls[0];
    expect(persistedJson).not.toContain('fixture-user-key');
    expect(persistedJson).not.toContain('"apiKey"');
    expect(persistedJson).toContain('gemini-2.5-pro');
  });

  it('ignores legacy plaintext keys left in storage', () => {
    vi.stubEnv('DEV', false);
    vi.mocked(Storage.getSync).mockReturnValue(JSON.stringify({ apiKey: 'leaked-legacy-key', provider: 'gemini' }));
    expect(SettingsStore.getGeminiKey()).toBe('');
    expect(SettingsStore.load().apiKey).toBe('');
  });

  it('grants access when a moderated proxy URL is configured', () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_AI_PROXY_URL', 'https://proxy.zturnsgo.com');
    expect(SettingsStore.isProxyConfigured()).toBe(true);
    expect(SettingsStore.hasAccess()).toBe(true);
  });
});
