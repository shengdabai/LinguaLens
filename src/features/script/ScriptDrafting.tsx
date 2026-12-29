import React, { useState, useEffect, useRef } from 'react';
import { refineScript } from '../../services/geminiService';
import { Sparkles, RefreshCw, PenTool, XCircle, RotateCcw, Trash2 } from 'lucide-react';
import { ApiGate } from '../../components/ApiGate';
import { SCRIPT_DRAFT_KEY } from '../../config/constants';

interface ScriptDraftingProps {
  onNeedApiKey?: () => void;
}

const SCENARIO_PRESETS = ['Self Introduction', 'Business Meeting', 'Ordering at a Cafe', 'Clinic Visit'];
const MAX_DRAFT_CHARS = 4000;

function loadSavedScriptDraft(): { context: string; draft: string; restored: boolean } {
  try {
    const raw = sessionStorage.getItem(SCRIPT_DRAFT_KEY);
    if (!raw) return { context: 'Self Introduction', draft: '', restored: false };
    const parsed = JSON.parse(raw) as { context?: string; draft?: string };
    const draft = typeof parsed.draft === 'string' ? parsed.draft : '';
    const context = typeof parsed.context === 'string' && parsed.context ? parsed.context : 'Self Introduction';
    return { context, draft, restored: Boolean(draft.trim()) };
  } catch {
    return { context: 'Self Introduction', draft: '', restored: false };
  }
}

export const ScriptDrafting: React.FC<ScriptDraftingProps> = ({ onNeedApiKey }) => {
  const initial = useRef(loadSavedScriptDraft());
  const [context, setContext] = useState(initial.current.context);
  const [draft, setDraft] = useState(initial.current.draft);
  const [restoredDraft, setRestoredDraft] = useState(initial.current.restored);
  const [result, setResult] = useState<string | null>(null);
  const [isRefining, setIsRefining] = useState(false);
  const [noApiKey, setNoApiKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  // Auto-save draft to sessionStorage on every edit.
  useEffect(() => {
    try {
      if (draft.trim()) {
        sessionStorage.setItem(SCRIPT_DRAFT_KEY, JSON.stringify({ context, draft }));
      } else {
        sessionStorage.removeItem(SCRIPT_DRAFT_KEY);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [context, draft]);

  // Warn before page unload if an AI refinement request is actively in flight.
  useEffect(() => {
    if (!isRefining) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isRefining]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  if (noApiKey) {
    return <ApiGate onGoToSettings={onNeedApiKey ?? (() => {})} featureName="Script Drafting" />;
  }

  const handleCancel = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsRefining(false);
    setStatusNote('Refinement canceled. Your draft is safely saved.');
  };

  const handleClearDraft = () => {
    setDraft('');
    setRestoredDraft(false);
    setStatusNote(null);
    try {
      sessionStorage.removeItem(SCRIPT_DRAFT_KEY);
    } catch {
      // ignore
    }
  };

  const handleRefine = async () => {
    if (!draft.trim()) return;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsRefining(true);
    setError(null);
    setStatusNote(null);
    try {
      const refined = await refineScript(draft, context, controller.signal);
      if (!controller.signal.aborted) {
        setResult(refined);
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        return;
      }
      if (e instanceof Error && e.message === 'NO_API_KEY') {
        setNoApiKey(true);
      } else {
        setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsRefining(false);
    }
  };

  return (
    <div className="p-4 md:p-6 max-w-3xl mx-auto space-y-4">
      <div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mb-1 flex items-center gap-2">
          <PenTool size={18} className="text-emerald-600" />
          Script Drafting
        </h2>
        <p className="text-sm text-slate-500">
          Write your draft in English or broken Chinese — AI refines it into natural Mandarin. Drafts auto-save in this session.
        </p>
      </div>

      {restoredDraft && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
          <span>Restored your unsaved draft from this session.</span>
          <button
            type="button"
            onClick={handleClearDraft}
            className="inline-flex items-center gap-1 font-semibold underline"
          >
            <Trash2 size={12} /> Clear draft
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {SCENARIO_PRESETS.map((preset) => (
          <button
            type="button"
            key={preset}
            onClick={() => setContext(preset)}
            className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
              context === preset
                ? 'bg-emerald-100 dark:bg-emerald-900/30 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                : 'bg-white dark:bg-[#1E1E1E] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-emerald-300'
            }`}
          >
            {preset}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-3">
          <div>
            <label htmlFor="script-context" className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">
              Context / Scenario
            </label>
            <input
              id="script-context"
              type="text"
              value={context}
              onChange={(e) => setContext(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              }}
              className="w-full px-3 py-2 bg-white dark:bg-[#252525] border border-slate-200 dark:border-slate-700 rounded-lg text-sm dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-400 transition-colors"
              placeholder="e.g. Job interview, ordering food..."
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="script-draft" className="block text-xs font-bold text-slate-400 uppercase tracking-wider">
                Your Draft
              </label>
              <span className="text-xs text-slate-400">
                {draft.length}/{MAX_DRAFT_CHARS}
              </span>
            </div>
            <textarea
              id="script-draft"
              value={draft}
              maxLength={MAX_DRAFT_CHARS}
              onChange={(e) => {
                setDraft(e.target.value);
                if (restoredDraft) setRestoredDraft(false);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && draft.trim() && !isRefining) {
                  e.preventDefault();
                  void handleRefine();
                }
              }}
              className="w-full h-52 p-3 bg-white dark:bg-[#252525] border border-slate-200 dark:border-slate-700 rounded-xl text-sm dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-400 resize-none leading-relaxed"
              placeholder="Write in English, broken Chinese, or mix — e.g. 'I want order food, no spicy please, how much money?'"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefine()}
              disabled={isRefining || !draft.trim()}
              aria-busy={isRefining}
              className="flex-1 py-2.5 min-h-[44px] bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 text-sm font-medium"
            >
              {isRefining ? <RefreshCw size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {isRefining ? 'Refining...' : 'Refine with AI'}
            </button>
            {isRefining && (
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-sm font-medium hover:bg-slate-300 transition-colors"
              >
                <XCircle size={14} /> Cancel
              </button>
            )}
          </div>
          {statusNote && (
            <p role="status" className="text-xs text-slate-500">
              {statusNote}
            </p>
          )}
        </div>

        <div className="bg-slate-50 dark:bg-[#252525] border border-slate-100 dark:border-slate-800 rounded-2xl p-5 min-h-[320px] max-h-[500px] overflow-y-auto">
          <h3 className="text-xs font-semibold text-slate-500 mb-3 border-b border-slate-200 dark:border-slate-700 pb-2">
            Refined Chinese Script
          </h3>
          {error && (
            <div
              role="alert"
              className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl px-4 py-2.5 mb-3 flex items-center justify-between gap-2"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void handleRefine()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white text-xs font-semibold shrink-0"
              >
                <RotateCcw size={12} /> Retry
              </button>
            </div>
          )}
          {result ? (
            <div className="text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap text-sm font-chinese">
              {result}
            </div>
          ) : (
            <div className="text-slate-400 text-center mt-14 space-y-2 text-sm">
              <p className="font-medium text-slate-500 dark:text-slate-400">No refined script yet</p>
              <p className="text-xs">
                Pick a scenario above, enter your rough notes, and tap Refine with AI for Pinyin + grammar notes.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
