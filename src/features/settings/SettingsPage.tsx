import React, { useState } from 'react';
import {
  Key,
  Eye,
  EyeOff,
  Check,
  X,
  Zap,
  Crown,
  Building2,
  Sparkles,
  RefreshCw,
  ExternalLink,
  Info,
  ShieldCheck,
  BookOpen,
} from 'lucide-react';
import { SettingsStore } from '../../store/settingsStore';
import { AppSettings, AIProvider } from '../../types';
import { PROVIDER_MODELS } from '../../config/constants';
import { testProviderConnection } from '../../services/aiProvider';

// ─── Types ────────────────────────────────────────────────────────────────────

type TestState = 'idle' | 'testing' | 'ok' | 'fail';

interface ProviderConfig {
  id: AIProvider;
  name: string;
  logo: string;
  color: string;
  keyPlaceholder: string;
  keyLink: string;
  keyLinkLabel: string;
}

const PROVIDERS: ProviderConfig[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    logo: '✦',
    color: 'blue',
    keyPlaceholder: 'AIza...',
    keyLink: 'https://aistudio.google.com/apikey',
    keyLinkLabel: 'Get key →',
  },
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    logo: '⬡',
    color: 'green',
    keyPlaceholder: 'sk-...',
    keyLink: 'https://platform.openai.com/api-keys',
    keyLinkLabel: 'Get key →',
  },
];

const COLOR_CLASSES: Record<string, { badge: string; ring: string; dot: string; bg: string }> = {
  blue: {
    badge: 'bg-blue-100 text-blue-700',
    ring: 'ring-blue-400',
    dot: 'bg-blue-500',
    bg: 'bg-blue-50 dark:bg-blue-900/20',
  },
  green: {
    badge: 'bg-green-100 text-green-700',
    ring: 'ring-green-400',
    dot: 'bg-green-500',
    bg: 'bg-green-50 dark:bg-green-900/20',
  },
};

function getKey(settings: AppSettings, provider: AIProvider): string {
  return provider === 'openai' ? settings.apiKeyOpenAI : settings.apiKey;
}

function getModelKey(settings: AppSettings, provider: AIProvider): string {
  return provider === 'openai' ? settings.modelOpenAI : settings.modelGemini;
}

function keyField(provider: AIProvider): 'apiKey' | 'apiKeyOpenAI' {
  return provider === 'openai' ? 'apiKeyOpenAI' : 'apiKey';
}

function modelField(provider: AIProvider): 'modelGemini' | 'modelOpenAI' {
  return provider === 'openai' ? 'modelOpenAI' : 'modelGemini';
}

// ─── Provider Card ─────────────────────────────────────────────────────────────

interface ProviderCardProps {
  config: ProviderConfig;
  settings: AppSettings;
  onSettingsChange: (updated: AppSettings) => void;
}

const ProviderCard: React.FC<ProviderCardProps> = ({ config, settings, onSettingsChange }) => {
  const [showKey, setShowKey] = useState(false);
  const [keyInput, setKeyInput] = useState(getKey(settings, config.id));
  const [saved, setSaved] = useState(false);
  const [testState, setTestState] = useState<TestState>('idle');
  const [cardError, setCardError] = useState<string | null>(null);
  const colors = COLOR_CLASSES[config.color];
  const models = PROVIDER_MODELS[config.id];
  const currentModel = getModelKey(settings, config.id);
  const hasKey = !!keyInput.trim();
  const isProxyConfigured = SettingsStore.isProxyConfigured();

  const handleSaveKey = async () => {
    setSaved(false);
    setCardError(null);
    try {
      const updated = await SettingsStore.update({
        [keyField(config.id)]: keyInput.trim(),
      } as Partial<AppSettings>);
      onSettingsChange(updated);
      setSaved(true);
      setTestState('idle');
      setTimeout(() => setSaved(false), 2000);
    } catch {
      setCardError('Could not update session key. Please try again.');
    }
  };

  const handleModelChange = async (modelId: string) => {
    setCardError(null);
    try {
      const updated = await SettingsStore.update({
        [modelField(config.id)]: modelId,
      } as Partial<AppSettings>);
      onSettingsChange(updated);
    } catch {
      setCardError('Could not save model preference. Please try again.');
    }
  };

  const handleTest = async () => {
    setTestState('testing');
    setCardError(null);
    try {
      await testProviderConnection(config.id);
      setTestState('ok');
    } catch (err) {
      setTestState('fail');
      setCardError(err instanceof Error ? err.message : 'Connection test failed.');
    }
  };

  const handleClear = async () => {
    setCardError(null);
    try {
      setKeyInput('');
      const updated = await SettingsStore.update({
        [keyField(config.id)]: '',
      } as Partial<AppSettings>);
      onSettingsChange(updated);
      setTestState('idle');
    } catch {
      setCardError('Could not clear session key.');
    }
  };

  return (
    <div className="bg-white dark:bg-[#1E1E1E] rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
      {/* Header */}
      <div
        className={`px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between ${colors.bg}`}
      >
        <div className="flex items-center gap-2.5">
          <span className="text-lg font-bold">{config.logo}</span>
          <h3 className="font-bold text-slate-800 dark:text-slate-200 text-sm">{config.name}</h3>
          {hasKey && (
            <span className={`text-xs font-bold px-2 py-0.5 rounded-full uppercase tracking-wide ${colors.badge}`}>
              Session Key Set
            </span>
          )}
        </div>
        <a
          href={config.keyLink}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-slate-500 hover:text-brand-600 flex items-center gap-1 transition-colors"
        >
          {config.keyLinkLabel} <ExternalLink size={10} />
        </a>
      </div>

      <div className="p-5 space-y-4">
        {/* Ephemeral Session API Key input */}
        <div className="space-y-1.5">
          <label
            htmlFor={`session-key-${config.id}`}
            className="text-xs font-bold text-slate-400 uppercase tracking-wider"
          >
            Optional Session BYOK Key (RAM-only · Never Saved to Disk)
          </label>
          <div className="flex gap-2">
            <div className="flex-1 relative">
              <input
                id={`session-key-${config.id}`}
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                value={keyInput}
                onChange={(e) => {
                  setKeyInput(e.target.value);
                  setTestState('idle');
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSaveKey();
                  }
                }}
                placeholder={config.keyPlaceholder}
                className="w-full bg-slate-50 dark:bg-[#252525] border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 min-h-[44px] text-sm font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-300 pr-10"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleSaveKey()}
              className="px-4 py-2 min-h-[44px] bg-brand-600 text-white rounded-xl text-sm font-medium hover:bg-brand-700 transition-colors flex items-center gap-1"
            >
              {saved ? (
                <>
                  <Check size={13} /> Active
                </>
              ) : (
                'Apply'
              )}
            </button>
          </div>

          {/* Test / Clear row */}
          <div className="flex items-center gap-3 pt-0.5">
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={(!hasKey && !isProxyConfigured) || testState === 'testing'}
              className="text-xs font-medium text-slate-500 hover:text-brand-600 disabled:opacity-40 flex items-center gap-1 transition-colors"
            >
              {testState === 'testing' ? (
                <>
                  <RefreshCw size={11} className="animate-spin" /> Testing via gateway...
                </>
              ) : (
                'Test moderated gateway'
              )}
            </button>
            {testState === 'ok' && (
              <span className="text-xs text-green-600 font-medium flex items-center gap-1">
                <Check size={11} /> Connected
              </span>
            )}
            {testState === 'fail' && (
              <span className="text-xs text-red-500 font-medium flex items-center gap-1">
                <X size={11} /> Check key / gateway
              </span>
            )}
            {hasKey && testState === 'idle' && (
              <button
                type="button"
                onClick={() => void handleClear()}
                className="text-xs text-slate-400 hover:text-red-500 transition-colors ml-auto"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {cardError && (
          <p
            role="alert"
            className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl px-3 py-2"
          >
            {cardError}
          </p>
        )}

        {/* Model selector */}
        <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
          <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Model</p>
          <div className="grid grid-cols-1 gap-1.5">
            {models.map((m) => (
              <button
                type="button"
                key={m.id}
                onClick={() => void handleModelChange(m.id)}
                className={`w-full flex items-center justify-between px-3 py-2 min-h-[44px] rounded-xl border text-sm transition-colors ${
                  currentModel === m.id
                    ? 'border-brand-300 bg-brand-50 dark:bg-brand-900/20 text-brand-800 dark:text-brand-300'
                    : 'border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-[#252525] text-slate-600 dark:text-slate-400 hover:border-slate-200 dark:hover:border-slate-700 hover:bg-white dark:hover:bg-[#2a2a2a]'
                }`}
              >
                <span className="font-medium">{m.label}</span>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs px-1.5 py-0.5 rounded-full font-bold ${
                      m.badge.includes('⭐')
                        ? 'bg-yellow-100 text-yellow-700'
                        : currentModel === m.id
                          ? 'bg-brand-100 dark:bg-brand-900/30 text-brand-600 dark:text-brand-400'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {m.badge}
                  </span>
                  {currentModel === m.id && <Check size={12} className="text-brand-500" />}
                </div>
              </button>
            ))}
          </div>
          {models.find((m) => m.id === currentModel) && (
            <p className="text-[11px] text-slate-400">{models.find((m) => m.id === currentModel)?.note}</p>
          )}
        </div>

        {/* Gemini-specific note */}
        {config.id === 'gemini' && (
          <div className="flex items-start gap-2 p-3 bg-blue-50 dark:bg-blue-900/20 rounded-xl border border-blue-100 dark:border-blue-900">
            <Info size={13} className="text-blue-500 mt-0.5 shrink-0" />
            <p className="text-xs text-blue-700 dark:text-blue-200">
              <strong>Recommended for:</strong> Moderated Live Tutor voice turns, TTS speech synthesis, and Pronunciation Coach evaluation.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

// ─── Primary Provider Selector ─────────────────────────────────────────────────

interface PrimaryProviderProps {
  settings: AppSettings;
  onSettingsChange: (updated: AppSettings) => void;
}

const PrimaryProviderSelector: React.FC<PrimaryProviderProps> = ({ settings, onSettingsChange }) => {
  const [providerError, setProviderError] = useState<string | null>(null);

  const handleChange = async (provider: AIProvider) => {
    setProviderError(null);
    try {
      const updated = await SettingsStore.update({ provider });
      onSettingsChange(updated);
    } catch {
      setProviderError('Could not save provider preference.');
    }
  };

  return (
    <div className="bg-white dark:bg-[#1E1E1E] rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-[#252525] flex items-center gap-2">
        <Sparkles size={15} className="text-brand-600" />
        <h3 className="font-bold text-slate-800 dark:text-slate-200 text-sm">Primary Analysis Provider</h3>
      </div>
      <div className="p-5 space-y-3">
        <p className="text-xs text-slate-500">
          Choose which official upstream provider the moderated AI gateway uses for text and image analysis.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {PROVIDERS.map((p) => {
            const hasKey = !!getKey(settings, p.id).trim();
            const isActive = settings.provider === p.id;
            const colors = COLOR_CLASSES[p.color];
            return (
              <button
                type="button"
                key={p.id}
                onClick={() => void handleChange(p.id)}
                className={`flex flex-col items-center gap-1.5 py-3 px-3 min-h-[48px] rounded-xl border-2 transition-colors ${
                  isActive
                    ? `border-brand-400 bg-brand-50 dark:bg-brand-900/20 ${colors.ring} ring-2`
                    : 'border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-[#252525] hover:border-slate-200 dark:hover:border-slate-700 hover:bg-white dark:hover:bg-[#2a2a2a]'
                }`}
              >
                <span className="text-xl">{p.logo}</span>
                <span className={`text-xs font-bold ${isActive ? 'text-brand-700 dark:text-brand-300' : 'text-slate-600 dark:text-slate-300'}`}>
                  {p.name}
                </span>
                {hasKey ? (
                  <span className={`text-xs px-1.5 py-0.5 rounded-full font-bold ${colors.badge}`}>Session Key</span>
                ) : SettingsStore.isProxyConfigured() ? (
                  <span className="text-xs px-1.5 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-700">
                    Gateway Ready
                  </span>
                ) : (
                  <span className="text-xs px-1.5 py-0.5 rounded-full font-bold bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500">
                    No key
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {providerError && (
          <p role="alert" className="text-xs text-red-600">
            {providerError}
          </p>
        )}
      </div>
    </div>
  );
};

// ─── Main Settings Page ────────────────────────────────────────────────────────

export const SettingsPage: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(SettingsStore.load());

  const hasAnyKey = PROVIDERS.some((p) => !!getKey(settings, p.id).trim());
  const isProxyConfigured = SettingsStore.isProxyConfigured();

  return (
    <div className="container mx-auto max-w-2xl px-4 py-6 space-y-6">
      <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Settings</h1>

      {/* Security & Moderation Architecture Banner */}
      <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 p-4 flex items-start gap-3">
        <ShieldCheck size={20} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
          <p className="font-bold text-sm">Server-Moderated Gateway &amp; Ephemeral Session Keys</p>
          <p>
            Every AI request routes strictly through LinguaLens&apos;s server-side fail-closed moderation proxy (
            <code>{SettingsStore.getProxyBaseUrl() || '/api/ai/*'}</code>). Optional BYOK keys stay in memory for this session only and are never written to{' '}
            <code>localStorage</code> or device storage.
          </p>
        </div>
      </div>

      {/* Primary Provider */}
      <PrimaryProviderSelector settings={settings} onSettingsChange={setSettings} />

      {/* Provider Cards */}
      <section className="space-y-4">
        <h2 className="text-sm font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
          <Key size={13} /> Session Keys &amp; Models
        </h2>
        {PROVIDERS.map((config) => (
          <ProviderCard
            key={config.id}
            config={config}
            settings={settings}
            onSettingsChange={setSettings}
          />
        ))}
      </section>

      {/* Current Status */}
      <section className="bg-white dark:bg-[#1E1E1E] rounded-2xl shadow-sm border border-slate-100 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-[#252525] flex items-center gap-2">
          <Sparkles size={16} className="text-brand-600" />
          <h3 className="font-bold text-slate-800 dark:text-slate-200 text-sm">Current Access</h3>
        </div>
        <div className="p-5">
          {isProxyConfigured || hasAnyKey ? (
            <div className="flex items-center gap-3 p-4 bg-brand-50 dark:bg-brand-900/20 border border-brand-100 dark:border-brand-900/40 rounded-xl">
              <div className="w-10 h-10 bg-brand-600 rounded-full flex items-center justify-center shrink-0">
                <Key size={18} className="text-white" />
              </div>
              <div>
                <p className="font-bold text-brand-900 dark:text-brand-200 text-sm">
                  {hasAnyKey ? 'Moderated Session BYOK Active' : 'Moderated AI Gateway Active'}
                </p>
                <p className="text-xs text-brand-700 dark:text-brand-300">
                  All learning tools route through server input &amp; output safety moderation.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3 p-4 bg-slate-50 dark:bg-[#252525] border border-slate-200 dark:border-slate-700 rounded-xl">
              <div className="w-10 h-10 bg-slate-500 rounded-full flex items-center justify-center shrink-0">
                <Zap size={18} className="text-white" />
              </div>
              <div className="flex-1">
                <p className="font-bold text-slate-800 dark:text-slate-100 text-sm">Free Core Practice ($0)</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Offline SRS, quests &amp; reader are ready now. Add a session key above or deploy the Worker proxy for AI turns.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Authentic Commercial Tiers */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
            <Crown size={16} className="text-yellow-500" />
            Plans, Study Pack &amp; Coaching
          </h2>
          <a
            href="./pricing.html"
            className="text-xs font-semibold text-brand-600 hover:underline flex items-center gap-1"
          >
            Full pricing page <ExternalLink size={11} />
          </a>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {PLANS.map((plan) => (
            <div
              key={plan.id}
              className={`relative rounded-2xl border p-5 transition-colors ${
                plan.highlighted
                  ? 'bg-gradient-to-br from-brand-600 to-brand-800 border-brand-500 text-white shadow-lg shadow-brand-500/20'
                  : 'bg-white dark:bg-[#1E1E1E] border-slate-100 dark:border-slate-800 shadow-sm'
              }`}
            >
              {plan.badge && (
                <span className="absolute top-3 right-3 bg-yellow-400 text-yellow-900 text-xs font-bold px-2 py-0.5 rounded-full uppercase tracking-wide">
                  {plan.badge}
                </span>
              )}
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <plan.icon size={16} className={plan.highlighted ? 'text-brand-200' : 'text-brand-600'} />
                    <h3 className={`font-bold text-sm ${plan.highlighted ? 'text-white' : 'text-slate-900 dark:text-slate-100'}`}>
                      {plan.name}
                    </h3>
                  </div>
                  <p className={`text-xs ${plan.highlighted ? 'text-brand-100' : 'text-slate-500 dark:text-slate-400'}`}>
                    {plan.description}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className={`text-2xl font-bold ${plan.highlighted ? 'text-white' : 'text-slate-900 dark:text-slate-100'}`}>
                    {plan.price}
                  </p>
                  <p className={`text-xs ${plan.highlighted ? 'text-brand-200' : 'text-slate-400 dark:text-slate-500'}`}>
                    {plan.period}
                  </p>
                </div>
              </div>
              <ul className="space-y-1.5 mb-4">
                {plan.features.map((f, i) => (
                  <li
                    key={i}
                    className={`flex items-start gap-2 text-xs ${
                      plan.highlighted ? 'text-brand-100' : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Check size={12} className={`mt-0.5 shrink-0 ${plan.highlighted ? 'text-brand-200' : 'text-green-500'}`} />
                    {f}
                  </li>
                ))}
              </ul>
              <a
                href={plan.href}
                target={plan.external ? '_blank' : undefined}
                rel={plan.external ? 'noopener noreferrer' : undefined}
                className={`w-full py-2.5 min-h-[44px] rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-1.5 ${
                  plan.highlighted
                    ? 'bg-white text-brand-700 hover:bg-brand-50'
                    : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200'
                }`}
              >
                {plan.cta}
                {plan.external && <ExternalLink size={13} />}
              </a>
            </div>
          ))}
        </div>

        {/* KDP Guides & Direct Contact */}
        <div className="rounded-2xl bg-slate-50 dark:bg-[#252525] border border-slate-200 dark:border-slate-700 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <BookOpen size={16} className="text-brand-600 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">KDP Study Guides &amp; Custom Inquiries</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Request Kindle/print Chinese guides or team coaching packages directly from Z Turns Go.
              </p>
            </div>
          </div>
          <a
            href="mailto:tony@zturnsgo.com"
            className="shrink-0 inline-flex items-center justify-center px-4 py-2 min-h-[44px] rounded-xl bg-white dark:bg-[#1E1E1E] border border-slate-200 dark:border-slate-700 text-xs font-semibold text-brand-600 dark:text-brand-300 hover:border-brand-400 transition-colors"
          >
            tony@zturnsgo.com
          </a>
        </div>
      </section>
    </div>
  );
};

const PLANS = [
  {
    id: 'free',
    name: 'Free Core Practice',
    description: 'All 13 learning modules with moderated AI gateway or session BYOK',
    price: '$0',
    period: 'USD · forever',
    highlighted: false,
    badge: null,
    icon: Zap,
    cta: 'View Full Comparison',
    href: './pricing.html',
    external: false,
    features: [
      'All 13 Chinese learning tools in the web & iOS app',
      'Server-side fail-closed safety moderation on every AI turn',
      'Offline SRS flashcards, daily XP quests & local history',
    ],
  },
  {
    id: 'study-pack',
    name: 'LinguaLens Study Pack',
    description: 'Pure-digital HSK 1–6 SRS decks, tone drills & real-world scripts (via Waffo)',
    price: '$19',
    period: 'USD · one-time',
    highlighted: true,
    badge: 'Digital Pack',
    icon: Crown,
    cta: 'Get Study Pack ($19)',
    href: 'https://zturnsgo.com/pricing?pack=lingualens-study-pack&utm_source=lingualens',
    external: true,
    features: [
      'Curated HSK 1–6 vocabulary decks ready for SRS review',
      'Mandarin tone-pair drills & shadowing rhythm sheets',
      'Practical travel, cafe, clinic & workplace scripts (instant digital checkout via Waffo)',
    ],
  },
  {
    id: 'coaching',
    name: 'Z-Turns 1v1 & Corporate Coaching',
    description: 'Live human coaching & audits by Z Turns Go (Wise / Stripe — not Waffo)',
    price: '$79–$490',
    period: 'USD',
    highlighted: false,
    badge: 'Human Service',
    icon: Building2,
    cta: 'Explore Z-Turns Coaching',
    href: 'https://zturnsgo.com/?utm_source=lingualens',
    external: true,
    features: [
      '$119 · 1v1 Business Chinese Coaching session',
      '$490 · Corporate Mandarin & Cultural Team Briefing',
      '$79 · School Trial-Loss Audit for Mandarin institutions',
    ],
  },
];
