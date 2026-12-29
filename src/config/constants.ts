import { AIProvider } from '../types';

export const MODEL_STATIC = 'gemini-2.5-flash';
export const MODEL_TTS = 'gemini-2.5-flash-preview-tts';
export const APP_NAME = 'LinguaLens';
export const STORAGE_KEY = 'lingualens_profile';
export const TRANSLATION_HISTORY_KEY = 'lingualens_translation_history';
export const TRANSLATION_DRAFT_KEY = 'lingualens_translation_draft';
export const SCRIPT_DRAFT_KEY = 'lingualens_script_draft';
export const SETTINGS_KEY = 'lingualens_settings';

export const DEFAULT_MODELS: Record<AIProvider, string> = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
};

export const PROVIDER_MODELS = {
  gemini: [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', badge: 'Best Value ⭐', note: 'Fast & affordable' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', badge: 'Most Capable', note: 'Complex reasoning' },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', badge: 'Fast', note: 'Low latency' },
    { id: 'gemini-1.5-flash', label: 'Gemini 1.5 Flash', badge: 'Budget', note: 'Lightweight' },
  ],
  openai: [
    { id: 'gpt-4o-mini', label: 'GPT-4o Mini', badge: 'Best Value ⭐', note: 'Fast & affordable' },
    { id: 'gpt-4.1', label: 'GPT-4.1', badge: 'Most Capable', note: 'Flagship quality' },
    { id: 'gpt-4o', label: 'GPT-4o', badge: 'Balanced', note: 'Multimodal' },
    { id: 'gpt-3.5-turbo', label: 'GPT-3.5 Turbo', badge: 'Budget', note: 'Very cheap' },
  ],
} as const;

export type StaticModelId = string;

// Valid model name reference whitelist (kept in sync with worker/src/index.ts):
// Gemini: gemini-2.5-flash, gemini-2.5-pro, gemini-2.0-flash, gemini-1.5-flash
// OpenAI: gpt-4o-mini, gpt-4o, gpt-4.1, gpt-3.5-turbo
