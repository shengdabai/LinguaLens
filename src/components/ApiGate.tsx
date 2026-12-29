import React from 'react';
import { Key, Crown, ArrowRight, ExternalLink } from 'lucide-react';
import { SettingsStore } from '../store/settingsStore';
import { AIProvider } from '../types';

const PROVIDER_INFO: Record<AIProvider, { name: string; url: string; label: string }> = {
  gemini: { name: 'Gemini', url: 'https://aistudio.google.com/apikey', label: 'aistudio.google.com' },
  openai: { name: 'OpenAI', url: 'https://platform.openai.com/api-keys', label: 'platform.openai.com' },
};

interface ApiGateProps {
  onGoToSettings: () => void;
  featureName?: string;
}

/**
 * Shown when user attempts an AI feature without a configured moderated gateway or session BYOK key.
 */
export const ApiGate: React.FC<ApiGateProps> = ({ onGoToSettings, featureName }) => {
  const provider = SettingsStore.getProvider();
  const info = PROVIDER_INFO[provider] || PROVIDER_INFO.gemini;

  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] p-6 text-center">
      <div className="w-20 h-20 bg-brand-600 rounded-2xl flex items-center justify-center mb-6 shadow-lg">
        <Key className="text-white" size={32} />
      </div>

      <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mb-2">Moderated AI Access Required</h2>
      <p className="text-slate-500 dark:text-slate-400 max-w-sm mb-7 leading-relaxed text-sm">
        {featureName ? `"${featureName}" runs` : 'This module runs'} through LinguaLens&apos;s server-moderated {info.name} gateway. Add an ephemeral session key in Settings (never written to disk) or connect your Worker proxy.
      </p>

      <div className="flex flex-col gap-3 w-full max-w-xs">
        <button
          type="button"
          onClick={onGoToSettings}
          className="flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 text-white font-bold py-3 min-h-[44px] px-5 rounded-xl transition-colors text-sm"
        >
          <Key size={14} />
          Configure AI in Settings
          <ArrowRight size={14} />
        </button>

        <a
          href="https://zturnsgo.com/pricing?pack=lingualens-study-pack&utm_source=lingualens"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 bg-brand-50 dark:bg-brand-900/25 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-800 font-semibold py-2.5 min-h-[44px] px-4 rounded-xl hover:bg-brand-100 transition-colors text-xs"
        >
          <Crown size={14} />
          LinguaLens Study Pack ($19)
          <ExternalLink size={12} />
        </a>
      </div>

      <a
        href="./pricing.html"
        className="mt-4 text-xs text-brand-600 dark:text-brand-400 hover:underline font-medium"
      >
        Compare Free ($0), Study Pack ($19) &amp; 1v1 Coaching ($79–$490)
      </a>

      <p className="mt-5 text-xs text-slate-400 max-w-xs">
        Need a {info.name} key? Get one at{' '}
        <a
          href={info.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand-500 hover:underline"
        >
          {info.label}
        </a>
      </p>
    </div>
  );
};
