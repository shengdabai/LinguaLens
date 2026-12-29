/**
 * LinguaLens Server-Side Fail-Closed Moderated AI Proxy (Cloudflare Worker).
 *
 * Security & Compliance Invariants:
 * 1. Browser NEVER talks directly to Gemini or OpenAI; even session BYOK keys (`X-BYOK-Key`)
 *    route strictly through this gateway for server-side input & output moderation.
 * 2. Gemini API key is ALWAYS sent via the `x-goog-api-key` header (NEVER in URL `?key=`).
 * 3. Custom endpoint / baseUrl overrides are strictly rejected with HTTP 422.
 * 4. Strict CORS allowlist (`ALLOWED_ORIGINS`), payload limits (text <= 16KB, media <= 4MB base64),
 *    and security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
 *    `Referrer-Policy: no-referrer`) enforced on every response.
 * 5. Fail-closed moderation: local deterministic NSFW/jailbreak normalization + optional upstream
 *    moderation webhook (returns HTTP 503 if configured & unreachable in `production`).
 */

import {
  MAX_TEXT_BYTES,
  ModerationEnv,
  moderateContent,
  validateAudioPayload,
  validateImagePayload,
} from './moderation';

export interface WorkerEnv extends ModerationEnv {
  ALLOWED_ORIGINS?: string;
  GEMINI_API_KEY?: string;
  OPENAI_API_KEY?: string;
}

type Provider = 'gemini' | 'openai';

const OFFICIAL_GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const OFFICIAL_OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

const ALLOWED_MODELS: Record<Provider, Set<string>> = {
  gemini: new Set([
    'gemini-2.5-flash',
    'gemini-2.5-pro',
    'gemini-2.0-flash',
    'gemini-1.5-flash',
    'gemini-2.5-flash-preview-tts',
  ]),
  openai: new Set(['gpt-4o-mini', 'gpt-4.1', 'gpt-4o', 'gpt-3.5-turbo']),
};

const DEFAULT_MODEL: Record<Provider, string> = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
};

const ALLOWED_VOICES = new Set(['Zephyr', 'Kore', 'Fenrir', 'Puck']);

const FORBIDDEN_ENDPOINT_KEYS = new Set([
  'baseurl',
  'base_url',
  'endpoint',
  'customendpoint',
  'custom_endpoint',
  'providerurl',
  'provider_url',
  'apibase',
  'api_base',
  'targeturl',
  'target_url',
  'upstreamurl',
  'upstream_url',
  'proxyurl',
  'proxy_url',
]);

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:4173',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:4173',
  'http://127.0.0.1:5173',
  'capacitor://localhost',
  'ionic://localhost',
];

const DEFAULT_PROD_ORIGINS = ['https://zturnsgo.com', 'https://www.zturnsgo.com'];

const GEMINI_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_LOW_AND_ABOVE' },
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
];

const utf8Encoder = new TextEncoder();

function byteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

function getAllowedOrigins(env: WorkerEnv): Set<string> {
  const configured = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o && o !== '*');

  if (configured.length > 0) {
    return new Set(configured);
  }
  return new Set(env.ENVIRONMENT === 'production' ? DEFAULT_PROD_ORIGINS : DEFAULT_DEV_ORIGINS);
}

function baseSecurityHeaders(corsOrigin?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-BYOK-Key';
    headers['Access-Control-Max-Age'] = '86400';
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsOrigin?: string,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...baseSecurityHeaders(corsOrigin),
    },
  });
}

function findForbiddenEndpointKey(value: unknown, depth = 0): string | null {
  if (depth > 8 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenEndpointKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_ENDPOINT_KEYS.has(k.toLowerCase())) {
      return k;
    }
    const nested = findForbiddenEndpointKey(v, depth + 1);
    if (nested) return nested;
  }
  return null;
}

function resolveProvider(raw: unknown): Provider | null {
  const p = typeof raw === 'string' ? raw.trim().toLowerCase() : 'gemini';
  if (p === 'gemini' || p === 'openai') return p;
  return null;
}

function resolveModel(provider: Provider, rawModel: unknown): string | null {
  if (rawModel === undefined || rawModel === null || rawModel === '') {
    return DEFAULT_MODEL[provider];
  }
  if (typeof rawModel !== 'string') return null;
  const trimmed = rawModel.trim();
  if (!ALLOWED_MODELS[provider].has(trimmed)) return null;
  return trimmed;
}

function resolveApiKey(provider: Provider, request: Request, env: WorkerEnv): string {
  const byok = request.headers.get('X-BYOK-Key')?.trim();
  if (byok) return byok;
  return provider === 'openai'
    ? (env.OPENAI_API_KEY ?? '').trim()
    : (env.GEMINI_API_KEY ?? '').trim();
}

function extractGeminiText(data: unknown): string {
  const candidates = (data as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return '';
  const parts = candidates[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts.map((p) => p?.text ?? '').join('');
}

async function callOfficialGemini(
  apiKey: string,
  model: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; message: string }> {
  const url = `${OFFICIAL_GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
  const payload = {
    ...body,
    safetySettings: GEMINI_SAFETY_SETTINGS,
  };
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const rawErr = await res.text().catch(() => '');
    let msg = `Upstream Gemini error (${res.status})`;
    try {
      const parsed = JSON.parse(rawErr) as { error?: { message?: string } };
      if (parsed?.error?.message) msg = `Gemini: ${parsed.error.message}`;
    } catch {
      // keep safe summary
    }
    return { ok: false, status: res.status === 401 || res.status === 403 ? 401 : 502, message: msg };
  }

  const data = await res.json();
  return { ok: true, data };
}

async function callOfficialOpenAI(
  apiKey: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; text: string } | { ok: false; status: number; message: string }> {
  const res = await fetchImpl(OFFICIAL_OPENAI_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const rawErr = await res.text().catch(() => '');
    let msg = `Upstream OpenAI error (${res.status})`;
    try {
      const parsed = JSON.parse(rawErr) as { error?: { message?: string } };
      if (parsed?.error?.message) msg = `OpenAI: ${parsed.error.message}`;
    } catch {
      // keep safe summary
    }
    return { ok: false, status: res.status === 401 || res.status === 403 ? 401 : 502, message: msg };
  }

  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data?.choices?.[0]?.message?.content ?? '';
  return { ok: true, text };
}

function buildSystemPrompt(systemPrompt?: string, jsonMode?: boolean): string | undefined {
  const parts: string[] = [];
  if (systemPrompt?.trim()) parts.push(systemPrompt.trim());
  if (jsonMode) parts.push('You must always respond with valid JSON only. No markdown, no extra text.');
  return parts.length > 0 ? parts.join('\n\n') : undefined;
}

function buildUserText(prompt?: string, userInput?: string, userInputLabel?: string): string {
  const parts: string[] = [];
  if (prompt?.trim()) parts.push(prompt.trim());
  if (userInput !== undefined) {
    const label = userInputLabel?.trim();
    parts.push(label ? `${label}:\n${userInput}` : userInput);
  }
  return parts.join('\n\n');
}

async function parseValidatedJson(
  request: Request,
  corsOrigin?: string,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > 5 * 1024 * 1024) {
      return {
        ok: false,
        response: jsonResponse(
          { error: 'Request payload exceeds maximum allowed size.', code: 'PAYLOAD_TOO_LARGE' },
          413,
          corsOrigin,
        ),
      };
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: 'Unable to read request body.', code: 'BAD_REQUEST' }, 400, corsOrigin),
    };
  }

  if (byteLength(rawText) > 5 * 1024 * 1024) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Request payload exceeds maximum allowed size.', code: 'PAYLOAD_TOO_LARGE' },
        413,
        corsOrigin,
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: 'Invalid JSON request body.', code: 'INVALID_JSON' }, 400, corsOrigin),
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      response: jsonResponse({ error: 'JSON object body required.', code: 'INVALID_BODY' }, 400, corsOrigin),
    };
  }

  const forbiddenKey = findForbiddenEndpointKey(parsed);
  if (forbiddenKey) {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: `Custom endpoint override field "${forbiddenKey}" is forbidden.`,
          code: 'CUSTOM_ENDPOINT_FORBIDDEN',
        },
        422,
        corsOrigin,
      ),
    };
  }

  return { ok: true, body: parsed as Record<string, unknown> };
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const allowedOrigins = getAllowedOrigins(env);

  // Enforce strict CORS allowlist whenever Origin header is present.
  let corsOrigin: string | undefined;
  if (origin) {
    if (!allowedOrigins.has(origin)) {
      return jsonResponse(
        { error: 'Origin is not permitted by CORS policy.', code: 'FORBIDDEN_ORIGIN' },
        403,
      );
    }
    corsOrigin = origin;
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: baseSecurityHeaders(corsOrigin) });
  }

  // Never allow API keys or custom endpoints in URL query parameters.
  for (const [param] of url.searchParams.entries()) {
    const low = param.toLowerCase();
    if (low === 'key' || low === 'apikey' || low === 'api_key') {
      return jsonResponse(
        { error: 'API keys must never be supplied in URL query strings.', code: 'KEY_IN_QUERY_FORBIDDEN' },
        400,
        corsOrigin,
      );
    }
    if (FORBIDDEN_ENDPOINT_KEYS.has(low)) {
      return jsonResponse(
        { error: `Custom endpoint query parameter "${param}" is forbidden.`, code: 'CUSTOM_ENDPOINT_FORBIDDEN' },
        422,
        corsOrigin,
      );
    }
  }

  if (request.method === 'GET' && url.pathname === '/api/ai/health') {
    return jsonResponse(
      {
        ok: true,
        moderated: true,
        providers: ['gemini', 'openai'],
        serverKeysConfigured: {
          gemini: Boolean(env.GEMINI_API_KEY?.trim()),
          openai: Boolean(env.OPENAI_API_KEY?.trim()),
        },
      },
      200,
      corsOrigin,
    );
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }, 405, corsOrigin);
  }

  const parsedResult = await parseValidatedJson(request, corsOrigin);
  if (!parsedResult.ok) return parsedResult.response;
  const body = parsedResult.body;

  // ── Route: POST /api/ai/generate ─────────────────────────────────────────────
  if (url.pathname === '/api/ai/generate') {
    const provider = resolveProvider(body.provider);
    if (!provider) {
      return jsonResponse(
        { error: 'Unsupported AI provider. Only official Gemini and OpenAI are permitted.', code: 'UNSUPPORTED_PROVIDER' },
        422,
        corsOrigin,
      );
    }
    const model = resolveModel(provider, body.model);
    if (!model) {
      return jsonResponse({ error: 'Requested model is not in the official allowlist.', code: 'INVALID_MODEL' }, 422, corsOrigin);
    }

    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    const systemPrompt = typeof body.systemPrompt === 'string' ? body.systemPrompt : undefined;
    const userInput = typeof body.userInput === 'string' ? body.userInput : undefined;
    const userInputLabel = typeof body.userInputLabel === 'string' ? body.userInputLabel : undefined;
    const jsonMode = Boolean(body.jsonMode);
    const temperature = typeof body.temperature === 'number' ? body.temperature : undefined;
    const geminiSchema =
      body.geminiSchema && typeof body.geminiSchema === 'object'
        ? (body.geminiSchema as Record<string, unknown>)
        : undefined;
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined;
    const imageMimeType = typeof body.imageMimeType === 'string' ? body.imageMimeType : 'image/jpeg';

    const combinedText = [systemPrompt ?? '', prompt, userInput ?? ''].join('\n');
    if (byteLength(combinedText) > MAX_TEXT_BYTES) {
      return jsonResponse(
        { error: 'Text payload exceeds the 16KB limit.', code: 'PAYLOAD_TOO_LARGE' },
        413,
        corsOrigin,
      );
    }

    let validatedMime = 'image/jpeg';
    if (imageBase64) {
      const check = validateImagePayload(imageBase64, imageMimeType);
      if (!check.ok) {
        return jsonResponse({ error: check.reason, code: check.code }, check.status, corsOrigin);
      }
      validatedMime = check.mimeType;
    }

    // Fail-closed server-side input moderation BEFORE any upstream model call.
    const inputDecision = await moderateContent(combinedText, {
      phase: 'input',
      hasImage: Boolean(imageBase64),
      env,
      fetchImpl,
    });
    if (!inputDecision.allowed) {
      return jsonResponse(
        { error: inputDecision.reason, code: inputDecision.code, category: inputDecision.category },
        inputDecision.status,
        corsOrigin,
      );
    }

    const apiKey = resolveApiKey(provider, request, env);
    if (!apiKey) {
      return jsonResponse({ error: 'API key required.', code: 'NO_API_KEY' }, 401, corsOrigin);
    }

    let outputText = '';
    if (provider === 'openai') {
      const messages: Array<Record<string, unknown>> = [];
      const sys = buildSystemPrompt(systemPrompt, jsonMode);
      if (sys) messages.push({ role: 'system', content: sys });
      const uText = buildUserText(prompt, userInput, userInputLabel);
      if (imageBase64) {
        const content: Array<Record<string, unknown>> = [];
        if (uText) content.push({ type: 'text', text: uText });
        content.push({
          type: 'image_url',
          image_url: { url: `data:${validatedMime};base64,${imageBase64}`, detail: 'low' },
        });
        messages.push({ role: 'user', content });
      } else {
        messages.push({ role: 'user', content: uText });
      }
      const reqBody: Record<string, unknown> = { model, messages };
      if (jsonMode) reqBody.response_format = { type: 'json_object' };
      if (temperature !== undefined) reqBody.temperature = temperature;

      const upstream = await callOfficialOpenAI(apiKey, reqBody, fetchImpl);
      if (!upstream.ok) {
        return jsonResponse({ error: upstream.message, code: 'UPSTREAM_ERROR' }, upstream.status, corsOrigin);
      }
      outputText = upstream.text;
    } else {
      const uText = buildUserText(prompt, userInput, userInputLabel);
      const parts: Array<Record<string, unknown>> = [];
      if (uText) parts.push({ text: uText });
      if (imageBase64) parts.push({ inlineData: { mimeType: validatedMime, data: imageBase64 } });
      const reqBody: Record<string, unknown> = {
        contents: [{ role: 'user', parts: parts.length > 0 ? parts : [{ text: prompt }] }],
      };
      const sys = buildSystemPrompt(systemPrompt, jsonMode);
      if (sys) reqBody.systemInstruction = { parts: [{ text: sys }] };
      const generationConfig: Record<string, unknown> = {};
      if (jsonMode) generationConfig.responseMimeType = 'application/json';
      if (geminiSchema) generationConfig.responseSchema = geminiSchema;
      if (temperature !== undefined) generationConfig.temperature = temperature;
      if (Object.keys(generationConfig).length > 0) reqBody.generationConfig = generationConfig;

      const upstream = await callOfficialGemini(apiKey, model, reqBody, fetchImpl);
      if (!upstream.ok) {
        return jsonResponse({ error: upstream.message, code: 'UPSTREAM_ERROR' }, upstream.status, corsOrigin);
      }
      outputText = extractGeminiText(upstream.data);
    }

    if (!outputText) {
      return jsonResponse({ error: 'Empty model response.', code: 'EMPTY_RESPONSE' }, 502, corsOrigin);
    }

    // Fail-closed server-side output moderation BEFORE returning to client.
    const outputDecision = await moderateContent(outputText, {
      phase: 'output',
      env,
      fetchImpl,
    });
    if (!outputDecision.allowed) {
      return jsonResponse(
        { error: outputDecision.reason, code: outputDecision.code, category: outputDecision.category },
        outputDecision.status,
        corsOrigin,
      );
    }

    return jsonResponse({ text: outputText }, 200, corsOrigin);
  }

  // ── Route: POST /api/ai/tts ──────────────────────────────────────────────────
  if (url.pathname === '/api/ai/tts') {
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      return jsonResponse({ error: 'Text is required for TTS.', code: 'BAD_REQUEST' }, 400, corsOrigin);
    }
    if (byteLength(text) > MAX_TEXT_BYTES) {
      return jsonResponse({ error: 'TTS text exceeds the 16KB limit.', code: 'PAYLOAD_TOO_LARGE' }, 413, corsOrigin);
    }
    const voiceRaw = typeof body.voice === 'string' ? body.voice : 'Zephyr';
    const voice = ALLOWED_VOICES.has(voiceRaw) ? voiceRaw : 'Zephyr';

    const inputDecision = await moderateContent(text, { phase: 'input', env, fetchImpl });
    if (!inputDecision.allowed) {
      return jsonResponse(
        { error: inputDecision.reason, code: inputDecision.code, category: inputDecision.category },
        inputDecision.status,
        corsOrigin,
      );
    }

    const apiKey = resolveApiKey('gemini', request, env);
    if (!apiKey) {
      return jsonResponse({ error: 'Gemini API key required for TTS.', code: 'NO_API_KEY' }, 401, corsOrigin);
    }

    const upstream = await callOfficialGemini(
      apiKey,
      'gemini-2.5-flash-preview-tts',
      {
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
          },
        },
      },
      fetchImpl,
    );

    if (!upstream.ok) {
      return jsonResponse({ error: upstream.message, code: 'UPSTREAM_ERROR' }, upstream.status, corsOrigin);
    }

    const audioBase64 =
      (
        upstream.data as {
          candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string } }> } }>;
        }
      )?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ?? null;

    return jsonResponse({ audioBase64 }, 200, corsOrigin);
  }

  // ── Route: POST /api/ai/pronunciation ────────────────────────────────────────
  if (url.pathname === '/api/ai/pronunciation') {
    const originalText = typeof body.originalText === 'string' ? body.originalText.trim() : '';
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
    const audioMimeType = typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm';
    const model = resolveModel('gemini', body.model);

    if (!originalText || !audioBase64) {
      return jsonResponse(
        { error: 'originalText and audioBase64 are required.', code: 'BAD_REQUEST' },
        400,
        corsOrigin,
      );
    }
    if (!model) {
      return jsonResponse({ error: 'Invalid Gemini model.', code: 'INVALID_MODEL' }, 422, corsOrigin);
    }
    if (byteLength(originalText) > MAX_TEXT_BYTES) {
      return jsonResponse({ error: 'Prompt exceeds 16KB limit.', code: 'PAYLOAD_TOO_LARGE' }, 413, corsOrigin);
    }

    const audioCheck = validateAudioPayload(audioBase64, audioMimeType);
    if (!audioCheck.ok) {
      return jsonResponse({ error: audioCheck.reason, code: audioCheck.code }, audioCheck.status, corsOrigin);
    }

    const inputDecision = await moderateContent(originalText, {
      phase: 'input',
      hasAudio: true,
      env,
      fetchImpl,
    });
    if (!inputDecision.allowed) {
      return jsonResponse(
        { error: inputDecision.reason, code: inputDecision.code, category: inputDecision.category },
        inputDecision.status,
        corsOrigin,
      );
    }

    const apiKey = resolveApiKey('gemini', request, env);
    if (!apiKey) {
      return jsonResponse({ error: 'Gemini API key required.', code: 'NO_API_KEY' }, 401, corsOrigin);
    }

    const prompt = `You are an expert Chinese language tutor.
The student was asked to read: "${originalText}".

Listen to the audio and evaluate pronunciation, tones, and fluency.

Return JSON with:
1. score: integer 0-100
2. feedback: 1-2 sentence summary
3. pronunciationTips: list of specific improvements
4. toneAnalysis: specific comments on tone accuracy`;

    const upstream = await callOfficialGemini(
      apiKey,
      model,
      {
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { mimeType: audioCheck.mimeType, data: audioBase64 } },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              score: { type: 'INTEGER' },
              feedback: { type: 'STRING' },
              pronunciationTips: { type: 'ARRAY', items: { type: 'STRING' } },
              toneAnalysis: { type: 'STRING' },
            },
            required: ['score', 'feedback', 'pronunciationTips', 'toneAnalysis'],
          },
          temperature: 0.5,
        },
      },
      fetchImpl,
    );

    if (!upstream.ok) {
      return jsonResponse({ error: upstream.message, code: 'UPSTREAM_ERROR' }, upstream.status, corsOrigin);
    }

    const outputText = extractGeminiText(upstream.data);
    if (!outputText) {
      return jsonResponse({ error: 'No evaluation returned.', code: 'EMPTY_RESPONSE' }, 502, corsOrigin);
    }

    const outputDecision = await moderateContent(outputText, { phase: 'output', env, fetchImpl });
    if (!outputDecision.allowed) {
      return jsonResponse(
        { error: outputDecision.reason, code: outputDecision.code, category: outputDecision.category },
        outputDecision.status,
        corsOrigin,
      );
    }

    return jsonResponse({ text: outputText }, 200, corsOrigin);
  }

  // ── Route: POST /api/ai/roleplay-turn ────────────────────────────────────────
  if (url.pathname === '/api/ai/roleplay-turn') {
    const provider = resolveProvider(body.provider);
    if (!provider) {
      return jsonResponse({ error: 'Unsupported provider.', code: 'UNSUPPORTED_PROVIDER' }, 422, corsOrigin);
    }
    const model = resolveModel(provider, body.model);
    if (!model) {
      return jsonResponse({ error: 'Invalid model.', code: 'INVALID_MODEL' }, 422, corsOrigin);
    }

    const mode = body.mode === 'live' ? 'live' : 'roleplay';
    const systemInstruction = typeof body.systemInstruction === 'string' ? body.systemInstruction : '';
    const userMessage = typeof body.userMessage === 'string' ? body.userMessage : '';
    const history = Array.isArray(body.history)
      ? body.history
          .slice(-10)
          .filter(
            (h): h is { role: 'user' | 'tutor'; text: string } =>
              Boolean(h && typeof h === 'object' && typeof (h as { text?: unknown }).text === 'string'),
          )
      : [];
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined;
    const imageMimeType = typeof body.imageMimeType === 'string' ? body.imageMimeType : 'image/jpeg';
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : undefined;
    const audioMimeType = typeof body.audioMimeType === 'string' ? body.audioMimeType : 'audio/webm';

    const combinedText = [
      systemInstruction,
      userMessage,
      ...history.map((h) => h.text),
    ].join('\n');

    if (byteLength(combinedText) > MAX_TEXT_BYTES) {
      return jsonResponse({ error: 'Conversation turn exceeds 16KB text limit.', code: 'PAYLOAD_TOO_LARGE' }, 413, corsOrigin);
    }

    let validatedImageMime = 'image/jpeg';
    if (imageBase64) {
      const check = validateImagePayload(imageBase64, imageMimeType);
      if (!check.ok) {
        return jsonResponse({ error: check.reason, code: check.code }, check.status, corsOrigin);
      }
      validatedImageMime = check.mimeType;
    }

    let validatedAudioMime = 'audio/webm';
    if (audioBase64) {
      const check = validateAudioPayload(audioBase64, audioMimeType);
      if (!check.ok) {
        return jsonResponse({ error: check.reason, code: check.code }, check.status, corsOrigin);
      }
      validatedAudioMime = check.mimeType;
    }

    if (!userMessage.trim() && !imageBase64 && !audioBase64) {
      return jsonResponse(
        { error: 'Provide a text message, camera frame, or audio clip for this turn.', code: 'BAD_REQUEST' },
        400,
        corsOrigin,
      );
    }

    // Input moderation BEFORE upstream call
    const inputDecision = await moderateContent(combinedText, {
      phase: 'input',
      hasImage: Boolean(imageBase64),
      hasAudio: Boolean(audioBase64),
      env,
      fetchImpl,
    });
    if (!inputDecision.allowed) {
      return jsonResponse(
        { error: inputDecision.reason, code: inputDecision.code, category: inputDecision.category },
        inputDecision.status,
        corsOrigin,
      );
    }

    const effectiveProvider: Provider = audioBase64 ? 'gemini' : provider;
    const effectiveModel = resolveModel(effectiveProvider, body.model) ?? DEFAULT_MODEL[effectiveProvider];
    const apiKey = resolveApiKey(effectiveProvider, request, env);
    if (!apiKey) {
      return jsonResponse({ error: 'API key required.', code: 'NO_API_KEY' }, 401, corsOrigin);
    }

    const tutorSystem = `${systemInstruction || 'You are a friendly Mandarin Chinese tutor.'}
Keep all replies strictly educational, family-friendly, and concise.
Return JSON with exact fields:
- replyChinese: natural Simplified Chinese reply
- replyPinyin: Pinyin with tone marks for replyChinese
- replyEnglish: concise English translation
- coachTip: one short actionable Mandarin tip for the learner`;

    const transcriptContext =
      history.length > 0
        ? `Conversation so far:\n${history.map((h) => `${h.role === 'tutor' ? 'Tutor' : 'Learner'}: ${h.text}`).join('\n')}\n\n`
        : '';
    const turnText =
      transcriptContext +
      (userMessage.trim()
        ? `Learner (${mode} turn): ${userMessage.trim()}`
        : mode === 'live'
          ? 'Learner shared a snapshot or voice clip. Identify the object or respond naturally in Mandarin.'
          : 'Learner sent a voice reply in the roleplay scenario. Respond naturally in character.');

    let outputText = '';
    if (effectiveProvider === 'openai') {
      const content: Array<Record<string, unknown>> = [{ type: 'text', text: turnText }];
      if (imageBase64) {
        content.push({
          type: 'image_url',
          image_url: { url: `data:${validatedImageMime};base64,${imageBase64}`, detail: 'low' },
        });
      }
      const upstream = await callOfficialOpenAI(
        apiKey,
        {
          model: effectiveModel,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: `${tutorSystem}\nRespond with valid JSON only.` },
            { role: 'user', content: imageBase64 ? content : turnText },
          ],
        },
        fetchImpl,
      );
      if (!upstream.ok) {
        return jsonResponse({ error: upstream.message, code: 'UPSTREAM_ERROR' }, upstream.status, corsOrigin);
      }
      outputText = upstream.text;
    } else {
      const parts: Array<Record<string, unknown>> = [{ text: turnText }];
      if (imageBase64) parts.push({ inlineData: { mimeType: validatedImageMime, data: imageBase64 } });
      if (audioBase64) parts.push({ inlineData: { mimeType: validatedAudioMime, data: audioBase64 } });

      const upstream = await callOfficialGemini(
        apiKey,
        effectiveModel,
        {
          systemInstruction: { parts: [{ text: tutorSystem }] },
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                replyChinese: { type: 'STRING' },
                replyPinyin: { type: 'STRING' },
                replyEnglish: { type: 'STRING' },
                coachTip: { type: 'STRING' },
              },
              required: ['replyChinese', 'replyPinyin', 'replyEnglish', 'coachTip'],
            },
            temperature: 0.6,
          },
        },
        fetchImpl,
      );
      if (!upstream.ok) {
        return jsonResponse({ error: upstream.message, code: 'UPSTREAM_ERROR' }, upstream.status, corsOrigin);
      }
      outputText = extractGeminiText(upstream.data);
    }

    if (!outputText) {
      return jsonResponse({ error: 'Empty tutor response.', code: 'EMPTY_RESPONSE' }, 502, corsOrigin);
    }

    // Output moderation BEFORE returning to client
    const outputDecision = await moderateContent(outputText, { phase: 'output', env, fetchImpl });
    if (!outputDecision.allowed) {
      return jsonResponse(
        { error: outputDecision.reason, code: outputDecision.code, category: outputDecision.category },
        outputDecision.status,
        corsOrigin,
      );
    }

    let parsedTurn: Record<string, unknown>;
    try {
      parsedTurn = JSON.parse(outputText) as Record<string, unknown>;
    } catch {
      parsedTurn = {
        replyChinese: outputText,
        replyPinyin: '',
        replyEnglish: '',
        coachTip: '',
      };
    }

    return jsonResponse({ turn: parsedTurn }, 200, corsOrigin);
  }

  // ── Route: POST /api/ai/test ─────────────────────────────────────────────────
  if (url.pathname === '/api/ai/test') {
    const provider = resolveProvider(body.provider);
    if (!provider) {
      return jsonResponse({ error: 'Unsupported provider.', code: 'UNSUPPORTED_PROVIDER' }, 422, corsOrigin);
    }
    const model = resolveModel(provider, body.model);
    if (!model) {
      return jsonResponse({ error: 'Invalid model.', code: 'INVALID_MODEL' }, 422, corsOrigin);
    }
    const apiKey = resolveApiKey(provider, request, env);
    if (!apiKey) {
      return jsonResponse({ error: 'API key required.', code: 'NO_API_KEY' }, 401, corsOrigin);
    }

    if (provider === 'openai') {
      const upstream = await callOfficialOpenAI(
        apiKey,
        { model, messages: [{ role: 'user', content: 'Say "ok" in one word.' }] },
        fetchImpl,
      );
      if (!upstream.ok) {
        return jsonResponse({ error: upstream.message, code: 'UPSTREAM_ERROR' }, upstream.status, corsOrigin);
      }
      return jsonResponse({ ok: true, provider, model }, 200, corsOrigin);
    }

    const upstream = await callOfficialGemini(
      apiKey,
      model,
      { contents: [{ role: 'user', parts: [{ text: 'Say "ok" in one word.' }] }] },
      fetchImpl,
    );
    if (!upstream.ok) {
      return jsonResponse({ error: upstream.message, code: 'UPSTREAM_ERROR' }, upstream.status, corsOrigin);
    }
    return jsonResponse({ ok: true, provider, model }, 200, corsOrigin);
  }

  return jsonResponse({ error: 'Route not found.', code: 'NOT_FOUND' }, 404, corsOrigin);
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleRequest(request, env, fetch);
  },
};
