import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Mic,
  Square,
  ArrowLeft,
  Loader2,
  Send,
  Volume2,
  ShieldCheck,
  AlertTriangle,
  XCircle,
} from 'lucide-react';
import { SettingsStore } from '../../store/settingsStore';
import { blobToBase64, sendRoleplayTurn } from '../../services/geminiService';
import { AudioRecordingSession } from '../../services/audioRecording';
import { playBrowserTTS } from '../../utils/audio';
import { RoleplayTurnReply } from '../../types';
import { Scenario } from './scenarios';

interface RoleplaySessionProps {
  scenario: Scenario;
  onExit: () => void;
  onSessionComplete?: () => void;
  onNeedApiKey?: () => void;
}

interface RoleplayMessage {
  id: string;
  role: 'user' | 'tutor';
  text: string;
  reply?: RoleplayTurnReply;
}

export const RoleplaySession: React.FC<RoleplaySessionProps> = ({
  scenario,
  onExit,
  onSessionComplete,
  onNeedApiKey,
}) => {
  const [messages, setMessages] = useState<RoleplayMessage[]>([
    {
      id: 'init',
      role: 'tutor',
      text: scenario.initialPrompt,
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);

  const audioRecorderRef = useRef<AudioRecordingSession | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hasCompletedRef = useRef(false);
  const sessionStartRef = useRef<number>(Date.now());

  const hasAccess = SettingsStore.hasAccess();

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      audioRecorderRef.current?.dispose();
    };
  }, []);

  const scenarioTips = useMemo(() => {
    const match = scenario.systemInstruction.match(/Key phrases?[:\s]+(.+?)\.?\s*$/i);
    if (!match) return ['Try speaking in Chinese!', 'Great effort! Keep going.'];
    const phrases = match[1].split(/,\s*/);
    return phrases.map((p) => {
      const parts = p.match(/(.+?)\s*\((.+?)\)/);
      return parts ? `Try using '${parts[1].trim()}' (${parts[2].trim()})` : `Try saying: ${p.trim()}`;
    });
  }, [scenario]);

  const submitTurn = async (opts: { userMessage?: string; audioBlob?: Blob }) => {
    if (isSending) return;
    const trimmed = (opts.userMessage ?? '').trim();
    if (!trimmed && !opts.audioBlob) return;

    setError(null);
    setIsSending(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const userMsg: RoleplayMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed || '[Voice reply submitted]',
    };
    setMessages((prev) => [...prev, userMsg]);
    setInputText('');

    try {
      let audioBase64: string | undefined;
      let audioMimeType: string | undefined;
      if (opts.audioBlob) {
        audioBase64 = await blobToBase64(opts.audioBlob);
        audioMimeType = opts.audioBlob.type.split(';')[0].trim() || 'audio/webm';
      }

      const history = messages.slice(-8).map((m) => ({
        role: m.role,
        text: m.reply ? m.reply.replyChinese : m.text,
      }));

      const reply = await sendRoleplayTurn({
        mode: 'roleplay',
        systemInstruction: scenario.systemInstruction,
        userMessage: trimmed || undefined,
        audioBase64,
        audioMimeType,
        history,
        signal: controller.signal,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `t-${Date.now()}`,
          role: 'tutor',
          text: reply.replyChinese,
          reply,
        },
      ]);
      playBrowserTTS(reply.replyChinese, 'zh-CN');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setError('Turn canceled. Your conversation history is preserved.');
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to complete roleplay turn.';
        setError(msg === 'NO_API_KEY' ? 'Configure the moderated AI gateway or a session BYOK key in Settings.' : msg);
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsSending(false);
    }
  };

  const toggleVoiceRecording = async () => {
    if (isRecording) {
      audioRecorderRef.current?.stop();
      return;
    }

    setError(null);
    setPermissionDenied(false);
    audioRecorderRef.current?.dispose();

    const session = new AudioRecordingSession({
      onStarted: () => setIsRecording(true),
      onStopped: () => setIsRecording(false),
      onComplete: (blob) => {
        void submitTurn({ audioBlob: blob });
      },
      onError: (msg) => {
        setIsRecording(false);
        if (/permission|denied|microphone/i.test(msg)) {
          setPermissionDenied(true);
        }
        setError(msg);
      },
    });
    audioRecorderRef.current = session;
    await session.start();
  };

  const handleExit = () => {
    abortControllerRef.current?.abort();
    audioRecorderRef.current?.dispose();
    if (!hasCompletedRef.current && onSessionComplete) {
      hasCompletedRef.current = true;
      onSessionComplete();
    }
    setShowSummary(true);
  };

  const getSessionDuration = () => {
    const seconds = Math.floor((Date.now() - sessionStartRef.current) / 1000);
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  if (showSummary) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] p-6 text-center">
        <div className="w-20 h-20 bg-gradient-to-br from-green-500 to-emerald-600 rounded-2xl flex items-center justify-center mb-5 shadow-xl text-4xl">
          {scenario.emoji}
        </div>
        <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mb-2">Session Complete!</h2>
        <p className="text-slate-500 dark:text-slate-400 text-sm mb-6">
          {scenario.title} — {scenario.difficulty} ({scenario.hskLevel})
        </p>
        <div className="grid grid-cols-2 gap-4 mb-6 w-full max-w-xs">
          <div className="bg-slate-50 dark:bg-[#1E1E1E] rounded-xl p-4 border border-slate-100 dark:border-slate-800">
            <p className="text-2xl font-bold text-brand-600">{getSessionDuration()}</p>
            <p className="text-xs text-slate-400 mt-1">Duration</p>
          </div>
          <div className="bg-slate-50 dark:bg-[#1E1E1E] rounded-xl p-4 border border-slate-100 dark:border-slate-800">
            <p className="text-2xl font-bold text-emerald-600">{scenarioTips.length}</p>
            <p className="text-xs text-slate-400 mt-1">Key Phrases</p>
          </div>
        </div>
        <div className="bg-white dark:bg-[#1E1E1E] border border-slate-100 dark:border-slate-800 rounded-2xl p-4 w-full max-w-sm mb-6 text-left">
          <p className="text-xs font-semibold text-slate-500 mb-3">Key Phrases to Review</p>
          <div className="space-y-2">
            {scenarioTips.map((tip, i) => (
              <p key={i} className="text-sm text-slate-700 dark:text-slate-300">
                • {tip}
              </p>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={onExit}
          className="flex items-center gap-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 text-white font-bold py-3 px-8 rounded-xl transition-colors text-sm"
        >
          <ArrowLeft size={14} />
          Back to Scenarios
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-[calc(100dvh-140px)] md:min-h-[calc(100dvh-64px)] max-w-3xl mx-auto px-4 py-3 gap-3">
      {/* Header */}
      <div className="bg-slate-900 text-white rounded-2xl p-4 flex items-center justify-between gap-3 border border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 bg-brand-600 rounded-full flex items-center justify-center text-xl shrink-0">
            {scenario.emoji}
          </div>
          <div className="min-w-0">
            <h3 className="font-bold text-sm truncate">{scenario.title}</h3>
            <p className="text-slate-400 text-xs truncate">{scenario.description}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleExit}
          aria-label="Finish roleplay session"
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold transition-colors shrink-0"
        >
          <ArrowLeft size={14} /> Finish
        </button>
      </div>

      {/* Moderation badge + key phrase hints */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
        <span className="flex items-center gap-1.5">
          <ShieldCheck size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
          Moderated turn-based roleplay via server AI proxy
        </span>
        <span className="font-medium text-emerald-700 dark:text-emerald-300">{scenario.hskLevel}</span>
      </div>

      {/* Scenario phrases quick hints */}
      <div className="flex flex-wrap gap-1.5">
        {scenarioTips.slice(0, 4).map((tip, idx) => (
          <span
            key={idx}
            className="text-xs px-2.5 py-1 rounded-full bg-white dark:bg-[#1E1E1E] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
          >
            {tip}
          </span>
        ))}
      </div>

      {/* Guarded notice if no gateway/key */}
      {!hasAccess && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-4 py-3 text-sm text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
        >
          <span>Configure the moderated AI gateway or a session BYOK key in Settings to send roleplay turns.</span>
          {onNeedApiKey && (
            <button
              type="button"
              onClick={onNeedApiKey}
              className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 transition-colors"
            >
              Open Settings
            </button>
          )}
        </div>
      )}

      {/* Explicit microphone permission_denied recovery */}
      {permissionDenied && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-3.5 text-xs text-amber-900 dark:text-amber-200 space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600" />
            <div>
              <p className="font-semibold">Microphone Permission Denied</p>
              <p className="mt-0.5">
                Enable microphone access in your browser settings and tap Retry Mic, or type your Chinese response directly below.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void toggleVoiceRecording()}
            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 transition-colors"
          >
            Retry Microphone
          </button>
        </div>
      )}

      {error && !permissionDenied && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-2.5 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {/* Transcript + Composer */}
      <div className="flex-1 flex flex-col bg-white dark:bg-[#1E1E1E] rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[340px]">
          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              {m.role === 'user' ? (
                <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-brand-600 text-white px-4 py-2.5 text-sm">
                  {m.text}
                </div>
              ) : (
                <div className="max-w-[88%] rounded-2xl rounded-tl-sm bg-slate-50 dark:bg-[#252525] border border-slate-100 dark:border-slate-700 px-4 py-3 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-chinese font-semibold text-base text-slate-900 dark:text-slate-100">
                      {m.reply?.replyChinese || m.text}
                    </p>
                    <button
                      type="button"
                      onClick={() => playBrowserTTS(m.reply?.replyChinese || m.text, 'zh-CN')}
                      aria-label="Listen to dialogue turn"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50 transition-colors shrink-0"
                    >
                      <Volume2 size={15} />
                    </button>
                  </div>
                  {m.reply?.replyPinyin && (
                    <p className="text-xs text-brand-600 dark:text-brand-300 font-medium">{m.reply.replyPinyin}</p>
                  )}
                  {m.reply?.replyEnglish && (
                    <p className="text-xs text-slate-600 dark:text-slate-400">{m.reply.replyEnglish}</p>
                  )}
                  {m.reply?.coachTip && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg px-2.5 py-1.5">
                      Coach: {m.reply.coachTip}
                    </p>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="p-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void toggleVoiceRecording()}
            disabled={!hasAccess || isSending}
            aria-label={isRecording ? 'Stop voice recording' : 'Record voice reply'}
            className={`inline-flex items-center justify-center p-3 min-w-[44px] min-h-[44px] rounded-xl transition-colors disabled:opacity-40 ${
              isRecording
                ? 'bg-red-600 text-white hover:bg-red-500'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200'
            }`}
          >
            {isRecording ? <Square size={18} fill="currentColor" /> : <Mic size={18} />}
          </button>

          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter' && inputText.trim() && hasAccess && !isSending) {
                e.preventDefault();
                void submitTurn({ userMessage: inputText });
              }
            }}
            disabled={!hasAccess}
            placeholder="Type your Mandarin response..."
            className="flex-1 min-w-0 px-3 py-2 min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#252525] border border-slate-200 dark:border-slate-700 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-400 disabled:opacity-50"
          />

          {isSending ? (
            <button
              type="button"
              onClick={() => abortControllerRef.current?.abort()}
              className="inline-flex items-center gap-1 px-3 py-2 min-h-[44px] rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-300 transition-colors"
            >
              <XCircle size={15} /> Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void submitTurn({ userMessage: inputText })}
              disabled={!hasAccess || !inputText.trim()}
              aria-label="Send roleplay response"
              className="inline-flex items-center justify-center px-3.5 py-2 min-w-[44px] min-h-[44px] rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 disabled:opacity-40 transition-colors"
            >
              <Send size={16} />
            </button>
          )}
        </div>

        {isSending && (
          <div className="px-4 pb-2 flex items-center gap-2 text-xs text-slate-500" aria-busy="true">
            <Loader2 size={12} className="animate-spin text-brand-600" />
            Moderating and generating persona reply...
          </div>
        )}
      </div>
    </div>
  );
};
