import React, { useState, useRef, useEffect } from 'react';
import { generateShadowingText } from '../../services/geminiService';
import { Volume2, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { playBrowserTTS } from '../../utils/audio';
import { ApiGate } from '../../components/ApiGate';

const TOPICS = ['Daily Life', 'Nature', 'Technology', 'Business', 'Travel', 'Food'];

interface ShadowingProps {
  onNeedApiKey?: () => void;
}

export const Shadowing: React.FC<ShadowingProps> = ({ onNeedApiKey }) => {
  const [topic, setTopic] = useState('Daily Life');
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [noApiKey, setNoApiKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  if (noApiKey) {
    return <ApiGate onGoToSettings={onNeedApiKey ?? (() => {})} featureName="Shadowing Practice" />;
  }

  const handleCancel = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setLoading(false);
  };

  const generate = async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const text = await generateShadowingText(topic, controller.signal);
      if (!controller.signal.aborted) {
        setContent(text);
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        return;
      }
      if (e instanceof Error && e.message === 'NO_API_KEY') {
        setNoApiKey(true);
      } else {
        setError(e instanceof Error ? e.message : 'Failed to generate shadowing text. Please try again.');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setLoading(false);
    }
  };

  return (
    <div className="p-4 md:p-6 max-w-2xl mx-auto space-y-5">
      <div className="text-center">
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mb-1">Shadowing Practice</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">Focus on rhythm, tones, and thought groups.</p>
      </div>

      {/* Topic pills */}
      <div className="flex flex-wrap gap-2 justify-center">
        {TOPICS.map((t) => (
          <button
            type="button"
            key={t}
            onClick={() => setTopic(t)}
            className={`px-4 py-1.5 min-h-[40px] rounded-full text-sm font-medium border transition-colors ${
              topic === t
                ? 'bg-rose-100 dark:bg-rose-900/30 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-300'
                : 'bg-white dark:bg-[#1E1E1E] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-rose-200'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="flex justify-center gap-2">
        <button
          type="button"
          onClick={() => void generate()}
          disabled={loading}
          aria-busy={loading}
          className="flex items-center gap-2 bg-slate-900 dark:bg-slate-100 dark:text-slate-900 text-white px-6 py-2.5 min-h-[44px] rounded-xl hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors disabled:opacity-60 text-sm font-medium"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          {loading ? 'Generating...' : 'Generate Material'}
        </button>
        {loading && (
          <button
            type="button"
            onClick={handleCancel}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-sm font-medium hover:bg-slate-300 transition-colors"
          >
            <XCircle size={14} /> Cancel
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void generate()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 shrink-0"
          >
            <RotateCcw size={12} /> Retry
          </button>
        </div>
      )}

      {content && (
        <div className="bg-white dark:bg-[#1E1E1E] rounded-2xl shadow-sm border border-slate-100 dark:border-slate-800 p-6">
          <div className="flex justify-between items-center mb-4">
            <p className="text-xs font-semibold text-slate-500">Shadowing Text</p>
            <button
              type="button"
              onClick={() => playBrowserTTS(content, 'zh-CN')}
              className="flex items-center gap-1.5 text-rose-600 hover:text-rose-700 font-medium text-sm transition-colors"
            >
              <Volume2 size={16} /> Listen &amp; Shadow
            </button>
          </div>
          <div className="text-lg font-chinese leading-loose text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
            {content}
          </div>
        </div>
      )}

      {!content && !loading && !error && (
        <div className="text-center py-12 text-slate-400 dark:text-slate-500">
          <div className="w-12 h-12 bg-slate-100 dark:bg-slate-800 rounded-full flex items-center justify-center mx-auto mb-3">
            <Volume2 size={20} className="text-slate-400 dark:text-slate-500" />
          </div>
          <p className="text-sm">No shadowing passage yet — select a topic and generate material to start.</p>
        </div>
      )}
    </div>
  );
};
