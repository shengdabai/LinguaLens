/**
 * Unified moderated AI proxy client.
 *
 * Security & Compliance Invariant:
 * The browser NEVER calls Gemini or OpenAI directly. Every request — including
 * optional session-only BYOK keys sent via the `X-BYOK-Key` header — routes
 * strictly through LinguaLens's server-side fail-closed moderated proxy
 * (`VITE_AI_PROXY_URL` or same-origin `/api/ai/*`).
 */
import { SettingsStore } from '../store/settingsStore';
import { AIProvider, RoleplayTurnReply } from '../types';

export interface GenerateOptions {
  /** Request JSON output. For Gemini also enforces schema; for OpenAI uses JSON mode + prompt. */
  jsonMode?: boolean;
  /** Gemini-only: native responseSchema for strong type enforcement. */
  geminiSchema?: Record<string, unknown>;
  /** Base64 image data for vision/multimodal requests. */
  imageBase64?: string;
  imageMimeType?: string;
  temperature?: number;
  /** System instructions kept separate from user-provided content. */
  systemPrompt?: string;
  /** End-user input sent as a distinct user message/part. */
  userInput?: string;
  userInputLabel?: string;
  /** Optional AbortSignal for user-initiated cancellation. */
  signal?: AbortSignal;
}

export interface RoleplayTurnRequest {
  mode: 'live' | 'roleplay';
  systemInstruction: string;
  userMessage?: string;
  imageBase64?: string;
  imageMimeType?: string;
  audioBase64?: string;
  audioMimeType?: string;
  history?: Array<{ role: 'user' | 'tutor'; text: string }>;
  signal?: AbortSignal;
}

export interface PronunciationProxyRequest {
  originalText: string;
  audioBase64: string;
  mimeType: string;
  model: string;
  signal?: AbortSignal;
}

function getProxyEndpoint(path: string): string {
  const base = SettingsStore.getProxyBaseUrl();
  return `${base}${path}`;
}

function ensureOnlineAndAuthorized(provider: AIProvider): { apiKey: string } {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are currently offline. Reconnect to use AI features.');
  }
  const apiKey = SettingsStore.getApiKeyForProvider(provider);
  const hasProxy = SettingsStore.isProxyConfigured();
  if (!hasProxy && !apiKey) {
    throw new Error('NO_API_KEY');
  }
  return { apiKey };
}

async function postToProxy<T>(
  path: string,
  payload: Record<string, unknown>,
  provider: AIProvider,
  signal?: AbortSignal,
): Promise<T> {
  const { apiKey } = ensureOnlineAndAuthorized(provider);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers['X-BYOK-Key'] = apiKey;
  }

  let res: Response;
  try {
    res = await fetch(getProxyEndpoint(path), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    throw new Error('Could not reach the moderated AI gateway. Check your connection or gateway setup.');
  }

  const contentType = res.headers.get('content-type') || '';
  let parsed: Record<string, unknown> | null = null;
  if (contentType.includes('application/json')) {
    try {
      parsed = (await res.json()) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const code = typeof parsed?.code === 'string' ? parsed.code : '';
    const errMsg = typeof parsed?.error === 'string' ? parsed.error : '';

    if (res.status === 401 || code === 'NO_API_KEY') {
      throw new Error('NO_API_KEY');
    }
    if (res.status === 422 && code === 'MODERATION_BLOCKED') {
      throw new Error('Request blocked by server safety moderation. Please rephrase your Mandarin learning prompt.');
    }
    if (res.status === 503 && code === 'MODERATION_UNAVAILABLE') {
      throw new Error('AI safety moderation is temporarily unavailable. Please try again in a moment.');
    }
    if (res.status === 413 || code === 'PAYLOAD_TOO_LARGE') {
      throw new Error('Input exceeds the gateway size limit (16KB text or 4MB media).');
    }
    if (res.status === 403) {
      throw new Error(errMsg || 'Permission denied by the AI gateway.');
    }
    if (res.status === 404 || !parsed) {
      throw new Error(
        'Moderated AI gateway is not reachable at /api/ai. Deploy the LinguaLens Worker proxy or configure VITE_AI_PROXY_URL.',
      );
    }
    throw new Error(errMsg || `AI gateway error (${res.status})`);
  }

  if (!parsed) {
    throw new Error('Unexpected non-JSON response from AI gateway.');
  }

  return parsed as T;
}

export async function generateText(prompt: string, options: GenerateOptions = {}): Promise<string> {
  const provider = SettingsStore.getProvider();
  const model = SettingsStore.getModelForProvider(provider);

  const data = await postToProxy<{ text?: string }>(
    '/api/ai/generate',
    {
      provider,
      model,
      prompt,
      systemPrompt: options.systemPrompt,
      userInput: options.userInput,
      userInputLabel: options.userInputLabel,
      jsonMode: options.jsonMode,
      geminiSchema: options.geminiSchema,
      imageBase64: options.imageBase64,
      imageMimeType: options.imageMimeType,
      temperature: options.temperature,
    },
    provider,
    options.signal,
  );

  if (!data.text) {
    throw new Error('No response from AI gateway');
  }
  return data.text;
}

export async function requestSpeechFromProxy(
  text: string,
  voice: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const data = await postToProxy<{ audioBase64?: string | null }>(
    '/api/ai/tts',
    { text, voice },
    'gemini',
    signal,
  );
  return data.audioBase64 ?? null;
}

export async function evaluatePronunciationViaProxy(
  req: PronunciationProxyRequest,
): Promise<string> {
  const data = await postToProxy<{ text?: string }>(
    '/api/ai/pronunciation',
    {
      originalText: req.originalText,
      audioBase64: req.audioBase64,
      mimeType: req.mimeType,
      model: req.model,
    },
    'gemini',
    req.signal,
  );
  if (!data.text) {
    throw new Error('No evaluation returned');
  }
  return data.text;
}

export async function sendRoleplayTurnViaProxy(
  req: RoleplayTurnRequest,
): Promise<RoleplayTurnReply> {
  const provider = req.audioBase64 ? 'gemini' : SettingsStore.getProvider();
  const model = SettingsStore.getModelForProvider(provider);

  const data = await postToProxy<{ turn?: RoleplayTurnReply }>(
    '/api/ai/roleplay-turn',
    {
      mode: req.mode,
      provider,
      model,
      systemInstruction: req.systemInstruction,
      userMessage: req.userMessage,
      imageBase64: req.imageBase64,
      imageMimeType: req.imageMimeType,
      audioBase64: req.audioBase64,
      audioMimeType: req.audioMimeType,
      history: req.history,
    },
    provider,
    req.signal,
  );

  if (!data.turn) {
    throw new Error('No tutor reply returned');
  }
  return data.turn;
}

/**
 * Test connectivity for a provider through the moderated server gateway.
 */
export async function testProviderConnection(provider: AIProvider): Promise<void> {
  const model = SettingsStore.getModelForProvider(provider);
  await postToProxy<{ ok?: boolean }>(
    '/api/ai/test',
    { provider, model },
    provider,
  );
}
