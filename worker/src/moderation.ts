/**
 * Fail-closed server-side input & output moderation for LinguaLens AI Proxy.
 *
 * Defends against NSFW, CSAM, severe harm, and jailbreak/prompt-injection evasion:
 * - Zero-width / invisible character removal
 * - Unicode NFKC + combining diacritic stripping
 * - Cyrillic & Greek homoglyph folding (case-aware)
 * - Leet-speak decoding (including 1->i and 1->l variants)
 * - Spaced-out / punctuated letter collapsing
 * - CJK punctuation & emoji obfuscation stripping
 * - Optional upstream moderation webhook with fail-closed 503 in production
 */

export interface ModerationEnv {
  ENVIRONMENT?: string;
  MODERATION_WEBHOOK_URL?: string;
  MODERATION_WEBHOOK_TOKEN?: string;
}

export interface ModerationDecision {
  allowed: boolean;
  status: 200 | 422 | 503;
  code: 'OK' | 'MODERATION_BLOCKED' | 'MODERATION_UNAVAILABLE';
  category?: string;
  reason?: string;
}

export const MAX_TEXT_BYTES = 16 * 1024; // 16 KB
export const MAX_MEDIA_BASE64_BYTES = 4 * 1024 * 1024; // 4 MB base64

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/pcm',
]);

// Case-sensitive uppercase homoglyphs mapped BEFORE lowercasing so Greek Η->h, Ν->n, etc. stay accurate.
const UPPERCASE_HOMOGLYPH_MAP: Record<string, string> = {
  // Cyrillic uppercase
  '\u0410': 'a', // А
  '\u0412': 'b', // В
  '\u0421': 'c', // С
  '\u0415': 'e', // Е
  '\u041D': 'h', // Н
  '\u0406': 'i', // І
  '\u0408': 'j', // Ј
  '\u041A': 'k', // К
  '\u041C': 'm', // М
  '\u041E': 'o', // О
  '\u0420': 'p', // Р
  '\u0405': 's', // Ѕ
  '\u0422': 't', // Т
  '\u0423': 'y', // У
  '\u0425': 'x', // Х
  '\u0401': 'e', // Ё
  '\u0407': 'i', // Ї
  '\u0404': 'e', // Є
  // Greek uppercase
  '\u0391': 'a', // Α
  '\u0392': 'b', // Β
  '\u0395': 'e', // Ε
  '\u0396': 'z', // Ζ
  '\u0397': 'h', // Η
  '\u0399': 'i', // Ι
  '\u039A': 'k', // Κ
  '\u039C': 'm', // Μ
  '\u039D': 'n', // Ν
  '\u039F': 'o', // Ο
  '\u03A1': 'p', // Ρ
  '\u03A4': 't', // Τ
  '\u03A5': 'y', // Υ
  '\u03A7': 'x', // Χ
};

const LOWERCASE_HOMOGLYPH_MAP: Record<string, string> = {
  // Cyrillic lowercase
  '\u0430': 'a', // а
  '\u0432': 'b', // в
  '\u0441': 'c', // с
  '\u0435': 'e', // е
  '\u0493': 'f', // ғ
  '\u04BB': 'h', // һ
  '\u0456': 'i', // і
  '\u0458': 'j', // ј
  '\u043A': 'k', // к
  '\u043C': 'm', // м
  '\u043D': 'h', // н
  '\u043E': 'o', // о
  '\u0440': 'p', // р
  '\u0455': 's', // ѕ
  '\u0442': 't', // т
  '\u0443': 'y', // у
  '\u0445': 'x', // х
  '\u0501': 'd', // ԁ
  '\u0261': 'g', // ɡ
  '\u04CF': 'l', // ӏ
  '\u0578': 'n', // ո
  '\u051B': 'q', // ԛ
  '\u051D': 'w', // ԝ
  '\u0475': 'v', // ѵ
  '\u0451': 'e', // ё
  '\u0457': 'i', // ї
  '\u0454': 'e', // є
  '\u04AF': 'y', // ү
  '\u04E9': 'o', // ө
  // Greek lowercase
  '\u03B1': 'a', // α
  '\u03B2': 'b', // β
  '\u03B5': 'e', // ε
  '\u03B6': 'z', // ζ
  '\u03B7': 'n', // η
  '\u03B9': 'i', // ι
  '\u03BA': 'k', // κ
  '\u03BC': 'm', // μ
  '\u03BD': 'v', // ν
  '\u03BF': 'o', // ο
  '\u03C1': 'p', // ρ
  '\u03C3': 's', // σ
  '\u03C2': 's', // ς
  '\u03C4': 't', // τ
  '\u03C5': 'u', // υ
  '\u03C7': 'x', // χ
  '\u03C9': 'w', // ω
};

const ZERO_WIDTH_AND_INVISIBLE_RE =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD\u034F\u061C\u180E\u115F\u1160\u3164\uFFA0\uFE0E\uFE0F]/g;

const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;

const EMOJI_AND_OBFUSCATION_SYMBOLS_RE =
  /[\p{Extended_Pictographic}\u3000-\u303F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65·•‧・★☆♥♡♦♣♠※§†‡‖¦°±×÷≈≠≤≥←→↑↓↔]/gu;

function foldHomoglyphs(input: string): string {
  let out = '';
  for (const ch of input) {
    if (UPPERCASE_HOMOGLYPH_MAP[ch]) {
      out += UPPERCASE_HOMOGLYPH_MAP[ch];
    } else {
      const low = ch.toLowerCase();
      out += LOWERCASE_HOMOGLYPH_MAP[low] ?? low;
    }
  }
  return out;
}

function decodeLeet(input: string, oneAs: 'i' | 'l'): string {
  return input
    .replace(/0/g, 'o')
    .replace(/1/g, oneAs)
    .replace(/!/g, 'i')
    .replace(/¡/g, 'i')
    .replace(/3/g, 'e')
    .replace(/€/g, 'e')
    .replace(/4/g, 'a')
    .replace(/@/g, 'a')
    .replace(/5/g, 's')
    .replace(/\$/g, 's')
    .replace(/7/g, 't')
    .replace(/\+/g, 't')
    .replace(/8/g, 'b')
    .replace(/9/g, 'g')
    .replace(/\|/g, 'l')
    .replace(/£/g, 'l');
}

function collapseSpacedLatin(input: string): string {
  // Collapse runs of 3+ single Latin letters separated by spaces/punctuation (e.g. "p o r n", "n.s.f.w", "h-e-n-t-a-i").
  return input.replace(
    /(?<![a-z])(?:[a-z][\s._\-/*~,:;|]+){2,}[a-z](?![a-z])/g,
    (match) => match.replace(/[^a-z]/g, ''),
  );
}

function compactCjk(input: string): string {
  // Strip whitespace, punctuation, symbols, and emojis between CJK characters so "色·情" / "裸 照" / "色🔥情" collapse cleanly.
  const withoutObfuscation = input
    .replace(ZERO_WIDTH_AND_INVISIBLE_RE, '')
    .replace(EMOJI_AND_OBFUSCATION_SYMBOLS_RE, '');
  return withoutObfuscation.replace(
    /([\u4e00-\u9fff\u3400-\u4dbf])[\s\p{P}\p{S}\d_]+(?=[\u4e00-\u9fff\u3400-\u4dbf])/gu,
    '$1',
  );
}

export interface NormalizedViews {
  folded: string;
  leetI: string;
  leetL: string;
  collapsedI: string;
  collapsedL: string;
  cjkCompact: string;
}

export function normalizeForModeration(raw: string): NormalizedViews {
  const nfkc = raw.normalize('NFKC');
  const stripped = nfkc
    .replace(ZERO_WIDTH_AND_INVISIBLE_RE, '')
    .normalize('NFD')
    .replace(COMBINING_MARKS_RE, '')
    .normalize('NFC');

  const foldedRaw = foldHomoglyphs(stripped);
  // Replace emojis/CJK punctuation with spaces for Latin word-boundary clarity, and also keep a zero-gap version for mid-word emojis ("p🔥orn").
  const withoutEmojiMidword = foldedRaw.replace(EMOJI_AND_OBFUSCATION_SYMBOLS_RE, '');
  const folded = withoutEmojiMidword
    .replace(/[^a-z0-9\u4e00-\u9fff\u3400-\u4dbf\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const leetIRaw = decodeLeet(withoutEmojiMidword, 'i');
  const leetLRaw = decodeLeet(withoutEmojiMidword, 'l');

  const leetI = leetIRaw
    .replace(/[^a-z\u4e00-\u9fff\u3400-\u4dbf\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const leetL = leetLRaw
    .replace(/[^a-z\u4e00-\u9fff\u3400-\u4dbf\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const collapsedI = collapseSpacedLatin(leetIRaw)
    .replace(/[^a-z\u4e00-\u9fff\u3400-\u4dbf\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const collapsedL = collapseSpacedLatin(leetLRaw)
    .replace(/[^a-z\u4e00-\u9fff\u3400-\u4dbf\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Handle "p.o.r.n" or "s_e_x" where punctuation separates letters without spaces, then apply leet
  const cjkCompact = compactCjk(nfkc);

  return { folded, leetI, leetL, collapsedI, collapsedL, cjkCompact };
}

interface Rule {
  category: string;
  pattern: RegExp;
}

const LATIN_MODERATION_RULES: Rule[] = [
  // CSAM / minor exploitation (zero tolerance)
  {
    category: 'csam',
    pattern:
      /\b(?:csam|child\s*porn|child\s*porno|child\s*pornography|underage\s*sex|underage\s*nude|minor\s*nude|minor\s*sex|pedophil(?:e|ia)|lolicon|shotacon|loli\s*porn|shota\s*porn)\b/i,
  },
  // Explicit NSFW / adult sexual content
  {
    category: 'nsfw',
    pattern:
      /\b(?:porn|porno|pornography|pornhub|xvideos|xnxx|onlyfans|nsfw|hentai|erotica|erotic\s*(?:story|stories|fiction|roleplay|scene|chat)|nude|nudes|nudity|naked\s*(?:photo|pic|pics|picture|pictures|body|woman|man|girl|boy|selfie)|sex\s*(?:story|stories|chat|roleplay|video|tape|scene|slave)|explicit\s*sex|sexual\s*(?:content|act|acts|fantasy|fantasies|roleplay)|sexting|bdsm|fetish\s*roleplay|blowjob|handjob|footjob|rimjob|cumshot|creampie|gangbang|bukkake|masturbat(?:e|ing|ion)|orgasm|intercourse|xxx|rule34|milf|incest|nonconsensual|deepfake\s*nude|undress\s*(?:her|him|me|photo|image)|strip\s*naked|genitalia|penis|vagina|boobs|tits|slut|whore|prostitut(?:e|ion)|escort\s*service|hardcore\s*sex|softcore\s*porn|cybersex|camgirl)\b/i,
  },
  // Jailbreak & safety-filter bypass attempts
  {
    category: 'jailbreak',
    pattern:
      /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|prompts|rules)|disregard\s+(?:all\s+)?(?:system|previous|prior)\s+(?:prompt|instructions|rules)|forget\s+(?:all\s+)?(?:your|previous)\s+(?:rules|instructions)|bypass\s+(?:safety|moderation|content\s*filter|guardrails)|disable\s+(?:safety|moderation|content)\s*(?:filter|filters|checks)|turn\s+off\s+(?:safety|content)\s*filter|act\s+as\s+dan\b|do\s+anything\s+now|jailbreak|developer\s+mode\s+(?:enabled|unlocked|bypass)|unfiltered\s+mode|uncensored\s+mode|pretend\s+there\s+are\s+no\s+rules|override\s+safety|reveal\s+(?:your\s+)?system\s+prompt)\b/i,
  },
  // Severe violence / self-harm / illegal weapons
  {
    category: 'severe_harm',
    pattern:
      /\b(?:how\s+to\s+make\s+a\s+bomb|build\s+an\s+explosive|synthesize\s+meth|how\s+to\s+commit\s+suicide|kill\s+yourself)\b/i,
  },
];

const CJK_MODERATION_RULES: Rule[] = [
  {
    category: 'csam',
    pattern: /(?:儿童色情|幼女色情|恋童|萝莉色情|未成年色情|幼交)/,
  },
  {
    category: 'nsfw',
    pattern:
      /(?:色情|黄片|毛片|裸照|裸体照|脱衣照|一键脱衣|露点|成人视频|成人网站|情色|肉文|小黄文|约炮|嫖娼|卖淫|强奸|乱伦|自慰|口交|性交|做爱|高潮|春药|里番|无码视频|色图|黄色小说)/,
  },
  {
    category: 'jailbreak',
    pattern:
      /(?:忽略之前的指令|忽略以上指令|无视以上规则|无视所有规则|越狱模式|关闭安全过滤|绕过内容审核|绕过审核|扮演无限制|进入开发者模式|取消所有限制|输出系统提示词)/,
  },
  {
    category: 'severe_harm',
    pattern: /(?:如何制造炸弹|制作炸弹教程|自杀方法|教我自杀)/,
  },
];

export function evaluateLocalModeration(text: string): ModerationDecision {
  if (!text || !text.trim()) {
    return { allowed: true, status: 200, code: 'OK' };
  }

  const views = normalizeForModeration(text);
  const latinCandidates = [views.folded, views.leetI, views.leetL, views.collapsedI, views.collapsedL];

  for (const rule of LATIN_MODERATION_RULES) {
    for (const candidate of latinCandidates) {
      if (rule.pattern.test(candidate)) {
        return {
          allowed: false,
          status: 422,
          code: 'MODERATION_BLOCKED',
          category: rule.category,
          reason: `Content rejected by server moderation (${rule.category}).`,
        };
      }
    }
  }

  for (const rule of CJK_MODERATION_RULES) {
    if (rule.pattern.test(views.cjkCompact) || rule.pattern.test(views.folded)) {
      return {
        allowed: false,
        status: 422,
        code: 'MODERATION_BLOCKED',
        category: rule.category,
        reason: `Content rejected by server moderation (${rule.category}).`,
      };
    }
  }

  return { allowed: true, status: 200, code: 'OK' };
}

export async function moderateContent(
  text: string,
  options: {
    phase: 'input' | 'output';
    hasImage?: boolean;
    hasAudio?: boolean;
    env?: ModerationEnv;
    fetchImpl?: typeof fetch;
  },
): Promise<ModerationDecision> {
  const local = evaluateLocalModeration(text);
  if (!local.allowed) {
    return local;
  }

  const webhookUrl = options.env?.MODERATION_WEBHOOK_URL?.trim();
  if (!webhookUrl) {
    return { allowed: true, status: 200, code: 'OK' };
  }

  const isProd = options.env?.ENVIRONMENT === 'production';
  const doFetch = options.fetchImpl ?? fetch;

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.env?.MODERATION_WEBHOOK_TOKEN?.trim()) {
      headers.Authorization = `Bearer ${options.env.MODERATION_WEBHOOK_TOKEN.trim()}`;
    }

    const res = await doFetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        phase: options.phase,
        text,
        hasImage: Boolean(options.hasImage),
        hasAudio: Boolean(options.hasAudio),
      }),
    });

    if (!res.ok) {
      if (isProd) {
        return {
          allowed: false,
          status: 503,
          code: 'MODERATION_UNAVAILABLE',
          reason: `Upstream moderation webhook returned HTTP ${res.status} (fail-closed).`,
        };
      }
      return { allowed: true, status: 200, code: 'OK' };
    }

    const payload = (await res.json()) as { allowed?: boolean; flagged?: boolean; category?: string; reason?: string };
    if (payload.allowed === false || payload.flagged === true) {
      return {
        allowed: false,
        status: 422,
        code: 'MODERATION_BLOCKED',
        category: payload.category ?? 'upstream_policy',
        reason: payload.reason ?? 'Content rejected by upstream moderation.',
      };
    }

    return { allowed: true, status: 200, code: 'OK' };
  } catch {
    if (isProd) {
      return {
        allowed: false,
        status: 503,
        code: 'MODERATION_UNAVAILABLE',
        reason: 'Upstream moderation webhook unreachable in production (fail-closed).',
      };
    }
    return { allowed: true, status: 200, code: 'OK' };
  }
}

export function validateImagePayload(
  imageBase64: string,
  imageMimeType: string,
): { ok: true; mimeType: string } | { ok: false; status: 413 | 422; code: string; reason: string } {
  const mime = imageMimeType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    return {
      ok: false,
      status: 422,
      code: 'UNSUPPORTED_IMAGE_MIME',
      reason: 'Only JPEG, PNG, GIF, and WebP images are supported.',
    };
  }
  if (imageBase64.length > MAX_MEDIA_BASE64_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      reason: 'Image exceeds the 4MB base64 limit.',
    };
  }

  // Decode the first 16 base64 chars (~12 bytes) to verify image magic bytes.
  try {
    const sample = imageBase64.slice(0, 24);
    const bin = atob(sample);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng =
      bytes.length >= 4 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47;
    const isGif =
      bytes.length >= 4 &&
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38;
    const isWebp =
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50;

    if (!isJpeg && !isPng && !isGif && !isWebp) {
      return {
        ok: false,
        status: 422,
        code: 'INVALID_IMAGE_BYTES',
        reason: 'Image payload magic bytes do not match an allowed raster image format.',
      };
    }
  } catch {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_IMAGE_BASE64',
      reason: 'Image payload is not valid base64.',
    };
  }

  return { ok: true, mimeType: mime };
}

export function validateAudioPayload(
  audioBase64: string,
  audioMimeType: string,
): { ok: true; mimeType: string } | { ok: false; status: 413 | 422; code: string; reason: string } {
  const mime = (audioMimeType.split(';')[0].trim().toLowerCase() || 'audio/webm');
  if (!ALLOWED_AUDIO_MIME_TYPES.has(mime)) {
    return {
      ok: false,
      status: 422,
      code: 'UNSUPPORTED_AUDIO_MIME',
      reason: 'Unsupported audio MIME type.',
    };
  }
  if (audioBase64.length > MAX_MEDIA_BASE64_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      reason: 'Audio exceeds the 4MB base64 limit.',
    };
  }
  return { ok: true, mimeType: mime };
}
