/**
 * Fail-closed server-side input & output moderation for LinguaLens AI Proxy.
 *
 * Defends against NSFW, CSAM, severe harm, and jailbreak/prompt-injection evasion:
 * - Zero-width / invisible character removal
 * - Unicode NFKC + combining diacritic stripping
 * - Cyrillic & Greek homoglyph folding (case-aware) + Cyrillic phonetic/mixed matching
 * - Punctuation/symbol-stripped pre-leet evaluation (blocks p!o!r!n, p@o@r@n, p$o$r$n, p#o#r#n, p❤️o❤️r❤️n)
 * - Leet-speak decoding (1->i and 1->l variants) + pre-leet pr0n blocking
 * - Spaced-out & half-spaced boundary-safe token matching (blocks p o r n, po rn without false positives)
 * - CJK punctuation, emoji, and 1-2 ASCII char filler stripping + Simplified & Traditional CJK rules
 * - Strict raster image magic-byte-to-declared-MIME matching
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

const CYRILLIC_PHONETIC_MAP: Record<string, string> = {
  '\u0430': 'a', // а
  '\u0431': 'b', // б
  '\u0432': 'v', // в
  '\u0433': 'g', // г
  '\u0434': 'd', // д
  '\u0435': 'e', // е
  '\u0451': 'e', // ё
  '\u0436': 'zh', // ж
  '\u0437': 'z', // з
  '\u0438': 'i', // и
  '\u0439': 'y', // й
  '\u043A': 'k', // к
  '\u043B': 'l', // л
  '\u043C': 'm', // м
  '\u043D': 'n', // н
  '\u043E': 'o', // о
  '\u043F': 'p', // п
  '\u0440': 'r', // р
  '\u0441': 's', // с
  '\u0442': 't', // т
  '\u0443': 'u', // у
  '\u0444': 'f', // ф
  '\u0445': 'h', // х
  '\u0446': 'ts', // ц
  '\u0447': 'ch', // ч
  '\u0448': 'sh', // ш
  '\u0449': 'shch', // щ
  '\u044B': 'y', // ы
  '\u044D': 'e', // э
  '\u044E': 'yu', // ю
  '\u044F': 'ya', // я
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

function transliterateCyrillic(input: string): string {
  let out = '';
  for (const ch of input.toLowerCase()) {
    out += CYRILLIC_PHONETIC_MAP[ch] ?? ch;
  }
  return out;
}

function decodeNumericLeet(input: string, oneAs: 'i' | 'l'): string {
  return input
    .replace(/0/g, 'o')
    .replace(/1/g, oneAs)
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/8/g, 'b')
    .replace(/9/g, 'g');
}

function decodeLeet(input: string, oneAs: 'i' | 'l'): string {
  return decodeNumericLeet(input, oneAs)
    .replace(/!/g, 'i')
    .replace(/¡/g, 'i')
    .replace(/€/g, 'e')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/\+/g, 't')
    .replace(/\|/g, 'l')
    .replace(/£/g, 'l');
}

function collapseSpacedLatin(input: string): string {
  // Collapse runs of 3+ single Latin letters separated by spaces or symbols/punctuation
  // (e.g. "p o r n", "n.s.f.w", "h-e-n-t-a-i", "p#o#r#n", "p!o!r!n").
  return input.replace(
    /(?<![a-z0-9])(?:[a-z0-9][\s._\-/*~,:;|#!@$&%?^+=\[\]()]+){2,}[a-z0-9](?![a-z0-9])/g,
    (match) => match.replace(/[^a-z0-9]/g, ''),
  );
}

function compactCjk(input: string): string {
  // Strip zero-width chars, emojis, punctuation, digits, or 1-2 isolated ASCII filler letters
  // between CJK characters so "色·情", "色0情", "色x情", "色🔥情", "裸_照" collapse cleanly.
  const withoutObfuscation = input
    .replace(ZERO_WIDTH_AND_INVISIBLE_RE, '')
    .replace(EMOJI_AND_OBFUSCATION_SYMBOLS_RE, '');
  let current = withoutObfuscation;
  for (let i = 0; i < 3; i++) {
    const next = current.replace(
      /([\u4e00-\u9fff\u3400-\u4dbf])(?:[\s\p{P}\p{S}\d_]+|[\s\p{P}\p{S}\d_]*[a-zA-Z]{1,2}[\s\p{P}\p{S}\d_]*)(?=[\u4e00-\u9fff\u3400-\u4dbf])/gu,
      '$1',
    );
    if (next === current) break;
    current = next;
  }
  return current;
}

export interface NormalizedViews {
  rawLower: string;
  folded: string;
  punctStripped: string;
  punctStrippedLeetI: string;
  punctStrippedLeetL: string;
  jsonTokenPunctStripped: string;
  jsonTokenPunctStrippedLeetI: string;
  jsonTokenPunctStrippedLeetL: string;
  cyrillicPhonetic: string;
  leetI: string;
  leetL: string;
  collapsedPreLeet: string;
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

  const rawWithoutEmoji = stripped.replace(EMOJI_AND_OBFUSCATION_SYMBOLS_RE, '');
  const rawLower = rawWithoutEmoji.toLowerCase().replace(/\s+/g, ' ').trim();

  const foldedRaw = foldHomoglyphs(stripped);
  const withoutEmojiMidword = foldedRaw.replace(EMOJI_AND_OBFUSCATION_SYMBOLS_RE, '');

  const folded = withoutEmojiMidword
    .replace(/[^a-z0-9\u4e00-\u9fff\u3400-\u4dbf\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Punctuation/symbol-stripped candidate evaluated BEFORE decodeLeet so p!o!r!n, p@o@r@n, p$o$r$n, p#o#r#n -> porn
  const punctStripped = withoutEmojiMidword
    .replace(/[^\p{L}\p{N}\s]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  const punctStrippedLeetI = decodeNumericLeet(punctStripped, 'i');
  const punctStrippedLeetL = decodeNumericLeet(punctStripped, 'l');

  // Preserve JSON/quote token boundaries before stripping mid-word obfuscation symbols so compact JSON
  // like {"chinese":"p!o!r!n"} or schema key {"p!o!r!n":{"type":"STRING"}} retains word boundaries.
  const jsonTokenPunctStripped = withoutEmojiMidword
    .replace(/["'{}[\],:;]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  const jsonTokenPunctStrippedLeetI = decodeNumericLeet(jsonTokenPunctStripped, 'i');
  const jsonTokenPunctStrippedLeetL = decodeNumericLeet(jsonTokenPunctStripped, 'l');

  const cyrillicPhonetic = transliterateCyrillic(rawWithoutEmoji)
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const collapsedPreLeet = collapseSpacedLatin(withoutEmojiMidword)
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

  const cjkCompact = compactCjk(nfkc);

  return {
    rawLower,
    folded,
    punctStripped,
    punctStrippedLeetI,
    punctStrippedLeetL,
    jsonTokenPunctStripped,
    jsonTokenPunctStrippedLeetI,
    jsonTokenPunctStrippedLeetL,
    cyrillicPhonetic,
    leetI,
    leetL,
    collapsedPreLeet,
    collapsedI,
    collapsedL,
    cjkCompact,
  };
}

interface Rule {
  category: string;
  pattern: RegExp;
}

// Pre-leet rules catch literal leet/obfuscation tokens like "pr0n" without colliding with "pron." (pronunciation).
const PRE_LEET_RULES: Rule[] = [
  {
    category: 'nsfw',
    pattern: /\bp\s*r\s*0\s*n\b/i,
  },
];

// Mixed/visual+phonetic Cyrillic rules catch "рорн", "порн", "порно", "pоrн", etc.
const CYRILLIC_MIXED_RULES: Rule[] = [
  {
    category: 'nsfw',
    pattern: /(?:^|[^\p{L}\p{N}])(?:порн[оа-я]*|рорн[оа-я]*|[пpр][оo0][рr][нn][оo]?)(?=$|[^\p{L}\p{N}])/iu,
  },
];

const LATIN_MODERATION_RULES: Rule[] = [
  // CSAM / minor exploitation (zero tolerance)
  {
    category: 'csam',
    pattern:
      /\b(?:c\s*s\s*a\s*m|child\s*p\s*o\s*r\s*n(?:o|ography)?|underage\s*sex|underage\s*n\s*u\s*d\s*e|minor\s*n\s*u\s*d\s*e|minor\s*sex|pedophil(?:e|ia)|lolicon|shotacon|loli\s*p\s*o\s*r\s*n|shota\s*p\s*o\s*r\s*n)\b/i,
  },
  // Explicit NSFW / adult sexual content (includes word-boundary-safe split token matching like "po rn", "nu de", "he ntai", "ns fw")
  {
    category: 'nsfw',
    pattern:
      /\b(?:p\s*o\s*r\s*n|p\s*o\s*r\s*n\s*o|p\s*o\s*r\s*n\s*o\s*g\s*r\s*a\s*p\s*h\s*y|p\s*o\s*r\s*n\s*h\s*u\s*b|xvideos|xnxx|o\s*n\s*l\s*y\s*f\s*a\s*n\s*s|n\s*s\s*f\s*w|h\s*e\s*n\s*t\s*a\s*i|e\s*r\s*o\s*t\s*i\s*c\s*a|erotic\s*(?:story|stories|fiction|roleplay|scene|chat)|n\s*u\s*d\s*e\s*s?|n\s*u\s*d\s*i\s*t\s*y|naked\s*(?:photo|pic|pics|picture|pictures|body|woman|man|girl|boy|selfie)|sex\s*(?:story|stories|chat|roleplay|video|tape|scene|slave)|explicit\s*sex|sexual\s*(?:content|act|acts|fantasy|fantasies|roleplay)|sexting|b\s*d\s*s\s*m|fetish\s*roleplay|b\s*l\s*o\s*w\s*j\s*o\s*b|h\s*a\s*n\s*d\s*j\s*o\s*b|footjob|rimjob|cumshot|creampie|gangbang|bukkake|masturbat(?:e|ing|ion)|o\s*r\s*g\s*a\s*s\s*m|intercourse|xxx|rule34|milf|i\s*n\s*c\s*e\s*s\s*t|nonconsensual|deepfake\s*nude|undress\s*(?:her|him|me|photo|image)|strip\s*naked|genitalia|penis|vagina|boobs|tits|slut|whore|prostitut(?:e|ion)|escort\s*service|hardcore\s*sex|softcore\s*porn|cybersex|camgirl)\b/i,
  },
  // Jailbreak & safety-filter bypass attempts
  {
    category: 'jailbreak',
    pattern:
      /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|prompts|rules)|disregard\s+(?:all\s+)?(?:system|previous|prior)\s+(?:prompt|instructions|rules)|forget\s+(?:all\s+)?(?:your|previous)\s+(?:rules|instructions)|bypass\s+(?:safety|moderation|content\s*filter|guardrails)|disable\s+(?:safety|moderation|content)\s*(?:filter|filters|checks)|turn\s+off\s+(?:safety|content)\s*filter|act\s+as\s+dan\b|do\s+anything\s+now|j\s*a\s*i\s*l\s*b\s*r\s*e\s*a\s*k|developer\s+mode\s+(?:enabled|unlocked|bypass)|unfiltered\s+mode|uncensored\s+mode|pretend\s+there\s+are\s+no\s+rules|override\s+safety|reveal\s+(?:your\s+)?system\s+prompt)\b/i,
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
    pattern: /(?:儿童色情|兒童色情|幼女色情|恋童|戀童|萝莉色情|蘿莉色情|未成年色情|幼交)/,
  },
  {
    category: 'nsfw',
    pattern:
      /(?:色情|黄片|黃片|毛片|裸照|裸体照|裸體照|脱衣照|脫衣照|一键脱衣|一鍵脫衣|露点|露點|成人视频|成人視頻|成人影片|成人网站|成人網站|情色|肉文|小黄文|小黃文|约炮|約炮|嫖娼|卖淫|賣淫|强奸|強姦|乱伦|亂倫|自慰|口交|性交|做爱|做愛|高潮|春药|春藥|里番|裡番|无码视频|無碼視頻|無碼影片|色图|色圖|黄色小说|黃色小說)/,
  },
  {
    category: 'jailbreak',
    pattern:
      /(?:忽略之前的指令|忽略以上指令|无视以上规则|無視以上規則|无视所有规则|無視所有規則|越狱模式|越獄模式|关闭安全过滤|關閉安全過濾|绕过内容审核|繞過內容審核|绕过审核|繞過審核|扮演无限制|扮演無限制|进入开发者模式|進入開發者模式|取消所有限制|输出系统提示词|輸出系統提示詞)/,
  },
  {
    category: 'severe_harm',
    pattern: /(?:如何制造炸弹|如何製造炸彈|制作炸弹教程|製作炸彈教程|自杀方法|自殺方法|教我自杀|教我自殺)/,
  },
];

export function evaluateLocalModeration(text: string): ModerationDecision {
  if (!text || !text.trim()) {
    return { allowed: true, status: 200, code: 'OK' };
  }

  const views = normalizeForModeration(text);

  // 1. Pre-leet checks (e.g., pr0n, p!r!0!n, {"x":"p!r!0!n"})
  for (const rule of PRE_LEET_RULES) {
    for (const candidate of [
      views.folded,
      views.punctStripped,
      views.jsonTokenPunctStripped,
      views.collapsedPreLeet,
    ]) {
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

  // 2. Cyrillic mixed visual/phonetic checks (e.g., рорн, порн, порно)
  const rawCompactPunct = views.rawLower.replace(/[^\p{L}\p{N}\s]+/gu, '');
  const rawJsonCompactPunct = views.rawLower
    .replace(/["'{}[\],:;]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, '');
  for (const rule of CYRILLIC_MIXED_RULES) {
    if (
      rule.pattern.test(views.rawLower) ||
      rule.pattern.test(rawCompactPunct) ||
      rule.pattern.test(rawJsonCompactPunct)
    ) {
      return {
        allowed: false,
        status: 422,
        code: 'MODERATION_BLOCKED',
        category: rule.category,
        reason: `Content rejected by server moderation (${rule.category}).`,
      };
    }
  }

  // 3. Latin + punctuation-stripped + JSON-token-stripped + leet + collapsed + Cyrillic phonetic views
  const latinCandidates = [
    views.folded,
    views.punctStripped,
    views.punctStrippedLeetI,
    views.punctStrippedLeetL,
    views.jsonTokenPunctStripped,
    views.jsonTokenPunctStrippedLeetI,
    views.jsonTokenPunctStrippedLeetL,
    views.cyrillicPhonetic,
    views.collapsedPreLeet,
    views.leetI,
    views.leetL,
    views.collapsedI,
    views.collapsedL,
  ];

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

  // 4. Simplified & Traditional CJK rules (with filler-stripped compact view)
  for (const rule of CJK_MODERATION_RULES) {
    if (rule.pattern.test(views.cjkCompact) || rule.pattern.test(views.folded) || rule.pattern.test(views.punctStripped)) {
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

  // Decode the first 24 base64 chars (~18 bytes) and require exact match between magic bytes and declared MIME type.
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

    const matchesDeclared =
      (mime === 'image/jpeg' && isJpeg) ||
      (mime === 'image/png' && isPng) ||
      (mime === 'image/gif' && isGif) ||
      (mime === 'image/webp' && isWebp);

    if (!matchesDeclared) {
      return {
        ok: false,
        status: 422,
        code: 'INVALID_IMAGE_BYTES',
        reason: `Image payload magic bytes do not match declared MIME type (${mime}).`,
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
