import React, { useState, useEffect, useRef } from 'react';
import { TranslationState, TranslationResult } from '../../types';
import { translateText, generateSpeech } from '../../services/geminiService';
import { ResultCard } from './ResultCard';
import { Loader2, ArrowRight, History, Trash2, Globe, XCircle, RotateCcw } from 'lucide-react';
import { TRANSLATION_HISTORY_KEY, TRANSLATION_DRAFT_KEY } from '../../config/constants';

interface TranslationBridgeProps {
  onTranslationComplete?: () => void;
  onNeedApiKey?: () => void;
  onAddVocab?: (card: {
    chinese: string;
    pinyin: string;
    english: string;
    exampleSentence: string;
    hskLevel: number;
    sourceModule: string;
  }) => void;
}

const STARTER_PHRASES = [
  'Could I get a hot oat latte, less sugar?',
  'How long does it take to get to the airport?',
  'Nice to meet you — let us walk through the agenda.',
];

const MAX_INPUT_CHARS = 4000;

function readSavedDraft(): string {
  try {
    return sessionStorage.getItem(TRANSLATION_DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

export const TranslationBridge: React.FC<TranslationBridgeProps> = ({
  onTranslationComplete,
  onNeedApiKey,
  onAddVocab,
}) => {
  const [inputText, setInputText] = useState<string>(readSavedDraft);
  const [state, setState] = useState<TranslationState>({
    status: 'idle',
    data: null,
    audioData: null,
    error: null,
  });
  const [audioLoading, setAudioLoading] = useState(false);
  const [history, setHistory] = useState<TranslationResult[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem(TRANSLATION_HISTORY_KEY);
    if (saved) {
      try {
        setHistory(JSON.parse(saved));
      } catch {
        // ignore malformed history
      }
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(TRANSLATION_HISTORY_KEY, JSON.stringify(history));
    } catch {
      // ignore storage quota failure
    }
  }, [history]);

  // Auto-save draft to sessionStorage so tab switches or interruptions never lose typed text.
  useEffect(() => {
    try {
      if (inputText) {
        sessionStorage.setItem(TRANSLATION_DRAFT_KEY, inputText);
      } else {
        sessionStorage.removeItem(TRANSLATION_DRAFT_KEY);
      }
    } catch {
      // ignore storage failure
    }
  }, [inputText]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleCancel = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setAudioLoading(false);
    setState((prev) => ({ ...prev, status: 'idle', error: null }));
    setNotice('Translation canceled. Your draft is preserved.');
  };

  const handleTranslate = async (overrideText?: string) => {
    const textToTranslate = (overrideText ?? inputText).trim();
    if (!textToTranslate) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setNotice(null);
    setState({ status: 'loading', data: null, audioData: null, error: null });

    try {
      const result = await translateText(textToTranslate, controller.signal);
      if (controller.signal.aborted) return;

      setState((prev) => ({ ...prev, status: 'success', data: result }));
      setHistory((prev) => {
        const filtered = prev.filter((h) => h.original.toLowerCase() !== textToTranslate.toLowerCase());
        return [result, ...filtered].slice(0, 20);
      });
      if (onTranslationComplete) onTranslationComplete();

      // Load audio in background
      setAudioLoading(true);
      const audio = await generateSpeech(result.chinese, undefined, controller.signal);
      if (!controller.signal.aborted) {
        setState((prev) => ({ ...prev, audioData: audio }));
      }
      setAudioLoading(false);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        setState((prev) => ({ ...prev, status: 'idle' }));
        setAudioLoading(false);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Translation failed. Please try again.';
      if (msg === 'NO_API_KEY') {
        setState({ status: 'error', data: null, audioData: null, error: 'NO_API_KEY' });
        if (onNeedApiKey) onNeedApiKey();
      } else {
        setState({ status: 'error', data: null, audioData: null, error: msg });
      }
      setAudioLoading(false);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }
  };

  const selectFromHistory = (item: TranslationResult) => {
    setNotice(null);
    setState({ status: 'success', data: item, audioData: null, error: null });
    setShowHistory(false);
    generateSpeech(item.chinese)
      .then((audio) => {
        setState((prev) => (prev.data?.chinese === item.chinese ? { ...prev, audioData: audio } : prev));
      })
      .catch(() => {});
  };

  const clearHistory = () => {
    if (window.confirm('Clear all translation history?')) setHistory([]);
  };

  const isEmptyState = history.length === 0 && !state.data && state.status === 'idle';

  return (
    <div className="p-4 md:p-6 max-w-2xl mx-auto space-y-4">
      {/* Input */}
      <div className="bg-white dark:bg-[#1E1E1E] rounded-2xl shadow-sm border border-slate-100 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <label htmlFor="translation-input" className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
            <Globe size={12} className="text-brand-500" />
            Any Language → Chinese
          </label>
          <span className="text-xs text-slate-400">
            {inputText.length}/{MAX_INPUT_CHARS}
          </span>
        </div>

        <textarea
          id="translation-input"
          value={inputText}
          maxLength={MAX_INPUT_CHARS}
          onChange={(e) => {
            setInputText(e.target.value);
            if (notice) setNotice(null);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void handleTranslate();
            }
          }}
          placeholder="Type in any language — English, 日本語, Français, Español, 한국어, العربية..."
          className="w-full h-24 resize-none bg-slate-50 dark:bg-[#252525] rounded-xl p-3 text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-300 text-sm leading-relaxed dark:border-slate-700"
        />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleTranslate()}
            disabled={state.status === 'loading' || !inputText.trim()}
            aria-busy={state.status === 'loading'}
            className="flex-1 flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 text-white font-medium py-2.5 min-h-[44px] rounded-xl transition-colors disabled:opacity-50 text-sm"
          >
            {state.status === 'loading' ? (
              <>
                <Loader2 size={14} className="animate-spin" /> Translating...
              </>
            ) : (
              <>
                Translate to Chinese <ArrowRight size={14} />
              </>
            )}
          </button>

          {state.status === 'loading' && (
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-sm font-medium hover:bg-slate-300 transition-colors"
            >
              <XCircle size={14} /> Cancel
            </button>
          )}
        </div>
      </div>

      {notice && (
        <p role="status" className="text-xs text-slate-500 dark:text-slate-400 text-center">
          {notice}
        </p>
      )}

      {/* Genuine empty-state onboarding */}
      {isEmptyState && (
        <div className="bg-white dark:bg-[#1E1E1E] rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 p-5 space-y-3 text-center">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            No items in your translation bridge yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Start with a real phrase to see literal word-by-word mapping alongside natural Mandarin:
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            {STARTER_PHRASES.map((phrase) => (
              <button
                type="button"
                key={phrase}
                onClick={() => setInputText(phrase)}
                className="text-xs px-3 py-1.5 rounded-full bg-slate-50 dark:bg-[#252525] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-brand-400 hover:text-brand-700 transition-colors"
              >
                “{phrase}”
              </button>
            ))}
          </div>
        </div>
      )}

      {/* History toggle */}
      {history.length > 0 && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-brand-600 transition-colors"
          >
            <History size={12} />
            {showHistory ? 'Hide History' : `History (${history.length})`}
          </button>
        </div>
      )}

      {showHistory && (
        <div className="bg-white dark:bg-[#1E1E1E] rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 dark:bg-[#252525] border-b border-slate-100 dark:border-slate-800 flex justify-between items-center">
            <span className="text-xs font-semibold text-slate-500">Recent (up to 20 items)</span>
            <button
              type="button"
              onClick={clearHistory}
              aria-label="Clear translation history"
              className="text-slate-400 hover:text-red-500 transition-colors"
            >
              <Trash2 size={12} />
            </button>
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-50 dark:divide-slate-800">
            {history.map((item, idx) => (
              <button
                type="button"
                key={idx}
                onClick={() => selectFromHistory(item)}
                className="w-full text-left px-4 py-3 hover:bg-brand-50 dark:hover:bg-slate-800 transition-colors flex justify-between items-center group"
              >
                <div className="truncate pr-4">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300 truncate">{item.original}</p>
                    {item.detectedLanguage && (
                      <span className="text-xs bg-brand-100 text-brand-600 px-1.5 py-0.5 rounded-full font-medium shrink-0">
                        {item.detectedLanguage}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-brand-600 font-chinese">{item.chinese}</p>
                </div>
                <span className="text-xs text-slate-300 group-hover:text-brand-400">View</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Error */}
      {state.status === 'error' && state.error !== 'NO_API_KEY' && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm flex items-center justify-between gap-3"
        >
          <span>{state.error}</span>
          <button
            type="button"
            onClick={() => void handleTranslate()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 shrink-0"
          >
            <RotateCcw size={12} /> Retry
          </button>
        </div>
      )}

      {/* Result */}
      {state.data && state.status !== 'loading' && (
        <>
          {state.data.detectedLanguage && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Globe size={12} className="text-brand-500" />
              Detected language: <span className="font-semibold text-brand-600">{state.data.detectedLanguage}</span>
            </div>
          )}
          <ResultCard
            result={state.data}
            audioData={state.audioData}
            audioLoading={audioLoading}
            onAddVocab={onAddVocab}
          />
        </>
      )}
    </div>
  );
};
