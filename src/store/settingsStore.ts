import { AppSettings, AIProvider } from '../types';
import { SETTINGS_KEY, DEFAULT_MODELS } from '../config/constants';
import { Storage } from '../services/storage';

const DEFAULT_SETTINGS: AppSettings = {
  provider: 'gemini',
  apiKey: '',
  apiKeyOpenAI: '',
  modelGemini: DEFAULT_MODELS.gemini,
  modelOpenAI: DEFAULT_MODELS.openai,
  modelStatic: DEFAULT_MODELS.gemini,
  subscriptionTier: 'free',
};

/**
 * Ephemeral in-memory session storage for optional BYOK keys.
 * Raw API keys are NEVER written to localStorage or Capacitor Preferences.
 */
const sessionKeys: Record<AIProvider, string> = {
  gemini: '',
  openai: '',
};

let pendingUpdate: Promise<unknown> = Promise.resolve();

function sanitizePersistedSettings(raw: Partial<AppSettings> & Record<string, unknown>): Omit<AppSettings, 'apiKey' | 'apiKeyOpenAI'> {
  const provider: AIProvider = raw.provider === 'openai' ? 'openai' : 'gemini';
  return {
    provider,
    modelGemini: typeof raw.modelGemini === 'string' && raw.modelGemini ? raw.modelGemini : DEFAULT_MODELS.gemini,
    modelOpenAI: typeof raw.modelOpenAI === 'string' && raw.modelOpenAI ? raw.modelOpenAI : DEFAULT_MODELS.openai,
    modelStatic: typeof raw.modelStatic === 'string' && raw.modelStatic ? raw.modelStatic : DEFAULT_MODELS.gemini,
    subscriptionTier:
      raw.subscriptionTier === 'pro' || raw.subscriptionTier === 'premium' || raw.subscriptionTier === 'team'
        ? raw.subscriptionTier
        : 'free',
  };
}

export const SettingsStore = {
  load(): AppSettings {
    let persisted: Omit<AppSettings, 'apiKey' | 'apiKeyOpenAI'> = {
      provider: DEFAULT_SETTINGS.provider,
      modelGemini: DEFAULT_SETTINGS.modelGemini,
      modelOpenAI: DEFAULT_SETTINGS.modelOpenAI,
      modelStatic: DEFAULT_SETTINGS.modelStatic,
      subscriptionTier: DEFAULT_SETTINGS.subscriptionTier,
    };
    try {
      const saved = Storage.getSync(SETTINGS_KEY);
      if (saved) {
        persisted = sanitizePersistedSettings(JSON.parse(saved) as Partial<AppSettings> & Record<string, unknown>);
      }
    } catch {
      // fall back to default non-secret settings
    }

    return {
      ...persisted,
      apiKey: sessionKeys.gemini,
      apiKeyOpenAI: sessionKeys.openai,
    };
  },

  async save(settings: AppSettings): Promise<void> {
    sessionKeys.gemini = (settings.apiKey ?? '').trim();
    sessionKeys.openai = (settings.apiKeyOpenAI ?? '').trim();
    const persisted = sanitizePersistedSettings(settings as AppSettings & Record<string, unknown>);
    await Storage.set(SETTINGS_KEY, JSON.stringify(persisted));
  },

  update(partial: Partial<AppSettings>): Promise<AppSettings> {
    const next = pendingUpdate.catch(() => {}).then(async () => {
      const current = SettingsStore.load();
      const updated: AppSettings = {
        ...current,
        ...partial,
        provider: partial.provider === 'openai' ? 'openai' : partial.provider === 'gemini' ? 'gemini' : current.provider,
      };
      await SettingsStore.save(updated);
      return SettingsStore.load();
    });
    pendingUpdate = next;
    return next;
  },

  setSessionApiKey(provider: AIProvider, key: string): void {
    sessionKeys[provider] = key.trim();
  },

  clearSessionApiKeys(): void {
    sessionKeys.gemini = '';
    sessionKeys.openai = '';
  },

  getProxyBaseUrl(): string {
    return (import.meta.env.VITE_AI_PROXY_URL ?? '').trim().replace(/\/+$/, '');
  },

  isProxyConfigured(): boolean {
    return Boolean(SettingsStore.getProxyBaseUrl());
  },

  getProvider(): AIProvider {
    return SettingsStore.load().provider || 'gemini';
  },

  getApiKeyForProvider(provider: AIProvider): string {
    switch (provider) {
      case 'openai':
        return sessionKeys.openai.trim();
      case 'gemini':
      default:
        // Vite removes this development-only branch from production bundles.
        return sessionKeys.gemini.trim() || (import.meta.env.DEV ? (import.meta.env.VITE_GEMINI_API_KEY ?? '') : '');
    }
  },

  /** Returns the active session BYOK key for the currently selected provider */
  getApiKey(): string {
    return SettingsStore.getApiKeyForProvider(SettingsStore.getProvider());
  },

  /** Returns the Gemini session BYOK key specifically (for TTS & pronunciation) */
  getGeminiKey(): string {
    return SettingsStore.getApiKeyForProvider('gemini');
  },

  getModelForProvider(provider: AIProvider): string {
    const settings = SettingsStore.load();
    switch (provider) {
      case 'openai':
        return settings.modelOpenAI || DEFAULT_MODELS.openai;
      case 'gemini':
      default:
        return settings.modelGemini || settings.modelStatic || DEFAULT_MODELS.gemini;
    }
  },

  getModel(): string {
    return SettingsStore.getModelForProvider(SettingsStore.getProvider());
  },

  /** True if a moderated proxy URL is configured, a session BYOK key is set, or a paid tier is active */
  hasAccess(): boolean {
    if (SettingsStore.isProxyConfigured()) return true;
    const key = SettingsStore.getApiKey();
    if (key) return true;
    return SettingsStore.load().subscriptionTier !== 'free';
  },

  async clearApiKey(): Promise<void> {
    await SettingsStore.update({ apiKey: '' });
  },
};
