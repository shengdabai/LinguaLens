import React, { useState, useRef, useEffect } from 'react';
import {
  Sparkles,
  ChevronRight,
  Mic,
  Video,
  Square,
  Camera,
  Send,
  ShieldCheck,
  AlertTriangle,
  Volume2,
  Loader2,
  XCircle,
} from 'lucide-react';
import { SettingsStore } from '../../store/settingsStore';
import { blobToBase64, sendRoleplayTurn } from '../../services/geminiService';
import { AudioRecordingSession } from '../../services/audioRecording';
import { playBrowserTTS } from '../../utils/audio';
import { ToneVisualizer } from '../../components/ToneVisualizer';
import { RoleplayTurnReply } from '../../types';

interface LiveModeProps {
  onSessionStart?: () => void;
  onNeedApiKey?: () => void;
}

interface TutorTurnMessage {
  id: string;
  role: 'user' | 'tutor';
  text: string;
  reply?: RoleplayTurnReply;
  withSnapshot?: boolean;
}

const LIVE_TUTOR_INSTRUCTION =
  'You are an expert Mandarin Chinese tutor. Help the learner build practical vocabulary and pronunciation based on snapshots they share or questions they ask. Always give natural Simplified Chinese, Pinyin with tone marks, English meaning, and one concise pronunciation or usage tip.';

function isPermissionDeniedError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'NotAllowedError' ||
    err.name === 'PermissionDeniedError' ||
    err.name === 'SecurityError' ||
    /permission|denied|not allowed/i.test(err.message)
  );
}

export const LiveMode: React.FC<LiveModeProps> = ({ onSessionStart, onNeedApiKey }) => {
  const [sessionActive, setSessionActive] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [textOnlyMode, setTextOnlyMode] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [status, setStatus] = useState<string>('Ready for moderated tutor session');
  const [error, setError] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [messages, setMessages] = useState<TutorTurnMessage[]>([]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRecorderRef = useRef<AudioRecordingSession | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const hasGatewayAccess = SettingsStore.hasAccess();

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      audioRecorderRef.current?.dispose();
      stopCameraStream();
    };
  }, []);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  };

  const startSession = async (skipHardware = false) => {
    setError(null);
    setPermissionDenied(false);

    if (!SettingsStore.hasAccess()) {
      setError('Configure the moderated AI gateway or a session BYOK key in Settings before starting.');
      return;
    }

    if (skipHardware) {
      setTextOnlyMode(true);
      setSessionActive(true);
      setStatus('Moderated Text Tutor Active');
      onSessionStart?.();
      return;
    }

    setStatus('Requesting camera preview...');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraReady(true);
      setTextOnlyMode(false);
      setSessionActive(true);
      setStatus('Moderated Turn-Based Session Active');
      onSessionStart?.();
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        setPermissionDenied(true);
        setStatus('Camera permission denied');
        setError(
          'Camera permission was denied. Enable camera access in browser site settings and tap Retry, or continue in text-only tutor mode.',
        );
      } else {
        setStatus('Camera unavailable');
        setError('No camera detected. You can still practice in moderated text-only mode.');
      }
    }
  };

  const endSession = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    audioRecorderRef.current?.dispose();
    audioRecorderRef.current = null;
    stopCameraStream();
    setIsRecording(false);
    setIsSending(false);
    setSessionActive(false);
    setTextOnlyMode(false);
    setStatus('Ready for moderated tutor session');
  };

  const captureSnapshotBase64 = (): string | undefined => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !cameraReady || video.videoWidth === 0) return undefined;
    canvas.width = Math.min(video.videoWidth, 640);
    canvas.height = Math.round((video.videoHeight / video.videoWidth) * canvas.width);
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.72).split(',')[1];
  };

  const submitTurn = async (opts: { userMessage?: string; includeSnapshot?: boolean; audioBlob?: Blob }) => {
    if (isSending) return;
    const trimmed = (opts.userMessage ?? '').trim();
    const imageBase64 = opts.includeSnapshot ? captureSnapshotBase64() : undefined;

    if (!trimmed && !imageBase64 && !opts.audioBlob) return;

    setError(null);
    setIsSending(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const userDisplayText =
      trimmed || (opts.audioBlob ? '[Voice message sent for moderation & reply]' : '[Camera snapshot shared]');
    const userMsg: TutorTurnMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: userDisplayText,
      withSnapshot: Boolean(imageBase64),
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
        mode: 'live',
        systemInstruction: LIVE_TUTOR_INSTRUCTION,
        userMessage: trimmed || undefined,
        imageBase64,
        imageMimeType: imageBase64 ? 'image/jpeg' : undefined,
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
        setStatus('Turn canceled');
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to complete tutor turn.';
        if (msg === 'NO_API_KEY') {
          setError('AI gateway or session key required. Open Settings to configure.');
        } else {
          setError(msg);
        }
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsSending(false);
    }
  };

  const cancelTurn = () => {
    abortControllerRef.current?.abort();
  };

  const toggleVoiceTurn = async () => {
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
        void submitTurn({ audioBlob: blob, includeSnapshot: cameraReady });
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

  return (
    <div className="flex flex-col min-h-[calc(100dvh-140px)] md:min-h-[calc(100dvh-64px)] max-w-3xl mx-auto px-4 py-3 gap-3">
      {/* Safety Banner */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck size={15} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="truncate">
            <strong>Server-Moderated Turn Tutor:</strong> Every snapshot, voice clip, and reply passes fail-closed server safety checks.
          </span>
        </div>
        {sessionActive && (
          <button
            type="button"
            onClick={endSession}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-500 transition-colors"
          >
            End
          </button>
        )}
      </div>

      {/* Camera preview or setup view */}
      <div className="relative overflow-hidden flex items-center justify-center bg-slate-900 rounded-2xl shadow-xl border border-slate-800 min-h-[240px] max-h-[340px]">
        <video
          ref={videoRef}
          className={`w-full h-full object-cover transition-opacity duration-500 ${
            sessionActive && cameraReady ? 'opacity-100' : 'opacity-25'
          }`}
          muted
          playsInline
        />
        <canvas ref={canvasRef} className="hidden" />

        {sessionActive && cameraReady && (
          <div className="absolute top-3 left-3 flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-black/60 text-white border border-white/10">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            Camera Ready · Tap Snap &amp; Ask
          </div>
        )}

        {sessionActive && textOnlyMode && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 text-slate-200">
            <Sparkles size={32} className="text-brand-400 mb-2" />
            <p className="font-semibold text-base">Moderated Text &amp; Voice Tutor Active</p>
            <p className="text-xs text-slate-400 mt-1 max-w-sm">
              Ask how to say anything in Mandarin or record a short phrase below.
            </p>
          </div>
        )}

        {!sessionActive && (
          <div className="absolute inset-0 flex flex-col items-center justify-center z-10 p-5 text-center">
            <div className="w-16 h-16 bg-gradient-to-br from-brand-500 to-brand-700 rounded-2xl flex items-center justify-center mb-4 shadow-lg">
              <Sparkles className="text-white" size={30} />
            </div>
            <h2 className="text-2xl font-bold text-white mb-2">Moderated Live Tutor</h2>
            <p className="text-slate-300 text-sm max-w-md mb-5 leading-relaxed">
              Share a single object snapshot or ask by voice/text. Each turn goes through LinguaLens&apos;s moderated AI gateway.
            </p>

            {!hasGatewayAccess ? (
              <div className="space-y-2.5 max-w-sm">
                <p className="text-xs text-amber-300 bg-amber-950/60 border border-amber-700/60 rounded-xl px-3.5 py-2">
                  No AI gateway or session BYOK key is configured yet.
                </p>
                {onNeedApiKey && (
                  <button
                    type="button"
                    onClick={onNeedApiKey}
                    className="inline-flex items-center gap-2 bg-white text-slate-900 px-6 py-2.5 rounded-full font-bold text-sm hover:bg-slate-100 transition-colors"
                  >
                    Configure in Settings <ChevronRight size={16} />
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void startSession(false)}
                  className="inline-flex items-center gap-2 bg-white text-slate-900 px-6 py-2.5 rounded-full font-bold text-sm hover:bg-slate-100 transition-colors"
                >
                  <Video size={16} /> Start with Camera <ChevronRight size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => void startSession(true)}
                  className="inline-flex items-center gap-2 bg-slate-800 text-slate-100 border border-slate-600 px-5 py-2.5 rounded-full font-semibold text-sm hover:bg-slate-700 transition-colors"
                >
                  Text-Only Mode
                </button>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-400">{status}</p>
          </div>
        )}
      </div>

      {/* Explicit permission_denied recovery card */}
      {permissionDenied && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-4 text-sm text-amber-900 dark:text-amber-200 space-y-2.5"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600" />
            <div>
              <p className="font-semibold">Permission Denied (Camera / Microphone)</p>
              <p className="text-xs mt-0.5 leading-relaxed">
                Your browser blocked hardware access. Allow camera/microphone permission in your site settings and retry, or continue seamlessly in text-only mode.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void startSession(false)}
              className="px-3.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 transition-colors"
            >
              Retry Permission
            </button>
            <button
              type="button"
              onClick={() => void startSession(true)}
              className="px-3.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-semibold hover:bg-amber-100 transition-colors"
            >
              Continue in Text-Only Mode
            </button>
          </div>
        </div>
      )}

      {/* General visible error alert */}
      {error && !permissionDenied && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-center justify-between gap-2"
        >
          <span>{error}</span>
          {error.includes('Settings') && onNeedApiKey && (
            <button
              type="button"
              onClick={onNeedApiKey}
              className="shrink-0 underline font-semibold text-xs"
            >
              Settings
            </button>
          )}
        </div>
      )}

      {/* Active turn transcript & controls */}
      {sessionActive && (
        <div className="flex-1 flex flex-col bg-white dark:bg-[#1E1E1E] rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[260px]">
            {messages.length === 0 ? (
              <div className="text-center py-8 text-slate-400 text-sm">
                <p>No turns yet. Snap an object, record a short phrase, or type a question below.</p>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  {m.role === 'user' ? (
                    <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-brand-600 text-white px-4 py-2.5 text-sm">
                      {m.text}
                    </div>
                  ) : (
                    <div className="max-w-[88%] rounded-2xl rounded-tl-sm bg-slate-50 dark:bg-[#252525] border border-slate-100 dark:border-slate-700 px-4 py-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-chinese font-semibold text-base text-slate-900 dark:text-slate-100">
                          {m.reply?.replyChinese || m.text}
                        </p>
                        <button
                          type="button"
                          onClick={() => playBrowserTTS(m.reply?.replyChinese || m.text, 'zh-CN')}
                          aria-label="Listen to tutor reply"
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
                          Tip: {m.reply.coachTip}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {cameraReady && streamRef.current && (
            <div className="px-4 py-1.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-[#252525] flex items-center justify-between">
              <span className="text-xs text-slate-500">Visual context enabled</span>
              <ToneVisualizer stream={null} height={20} width={80} isActive={isRecording} />
            </div>
          )}

          {/* Composer */}
          <div className="p-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
            {cameraReady && (
              <button
                type="button"
                onClick={() => void submitTurn({ userMessage: inputText, includeSnapshot: true })}
                disabled={isSending}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300 text-xs font-semibold hover:bg-brand-100 disabled:opacity-50 transition-colors"
              >
                <Camera size={15} /> Snap &amp; Ask
              </button>
            )}
            <button
              type="button"
              onClick={() => void toggleVoiceTurn()}
              disabled={isSending}
              aria-label={isRecording ? 'Stop recording voice turn' : 'Record voice turn'}
              className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl text-xs font-semibold disabled:opacity-50 transition-colors ${
                isRecording
                  ? 'bg-red-600 text-white hover:bg-red-500'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200'
              }`}
            >
              {isRecording ? <Square size={14} fill="currentColor" /> : <Mic size={15} />}
              {isRecording ? 'Stop' : 'Voice'}
            </button>
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter' && inputText.trim() && !isSending) {
                  e.preventDefault();
                  void submitTurn({ userMessage: inputText });
                }
              }}
              placeholder="Ask in English or Chinese..."
              className="flex-1 min-w-[140px] px-3 py-2 min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#252525] border border-slate-200 dark:border-slate-700 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-400"
            />
            {isSending ? (
              <button
                type="button"
                onClick={cancelTurn}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-slate-300 transition-colors"
              >
                <XCircle size={15} /> Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void submitTurn({ userMessage: inputText })}
                disabled={!inputText.trim()}
                aria-label="Send message"
                className="inline-flex items-center justify-center px-3.5 py-2 min-h-[44px] rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:bg-slate-800 disabled:opacity-40 transition-colors"
              >
                <Send size={15} />
              </button>
            )}
          </div>
          {isSending && (
            <div className="px-4 pb-2 flex items-center gap-2 text-xs text-slate-500" aria-busy="true">
              <Loader2 size={12} className="animate-spin text-brand-600" />
              Checking safety moderation and generating Mandarin reply...
            </div>
          )}
        </div>
      )}
    </div>
  );
};
