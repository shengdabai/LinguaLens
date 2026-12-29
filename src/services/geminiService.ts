import {
  SnapAnalysis,
  TranslationResult,
  PracticeMaterial,
  FeedbackResult,
  WordAnalysis,
  GrammarAnalysis,
  VoiceName,
  ProficiencyLevel,
  Topic,
  RoleplayTurnReply,
} from '../types';
import { SettingsStore } from '../store/settingsStore';
import {
  generateText,
  requestSpeechFromProxy,
  evaluatePronunciationViaProxy,
  sendRoleplayTurnViaProxy,
  RoleplayTurnRequest,
} from './aiProvider';

// Helper: Blob to base64
export const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1]);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

// ===== SNAP =====
export async function analyzeImage(
  imageBase64: string,
  mimeType = 'image/jpeg',
  signal?: AbortSignal,
): Promise<SnapAnalysis> {
  const prompt = `Analyze the main object in this image. Output JSON with these exact fields:
- chinese: Simplified Chinese characters for the object
- pinyin: Standard Pinyin with tone marks
- english: English translation
- sentence: A simple, natural example sentence in Chinese using this word
- sentencePinyin: Pinyin for the sentence
- sentenceEnglish: English translation of the sentence
- hskLevel: HSK level (1-6) indicating difficulty
- funFact: An interesting cultural fact about this object in Chinese culture (in English)
- commonMistake: A common pronunciation or usage mistake learners make (in English)
- radicals: Array of Chinese radicals/components that make up the main character(s)
- usageNote: Brief usage note (optional)
- culturalNote: Cultural context note (optional)

Respond with valid JSON only.`;

  const text = await generateText(prompt, {
    jsonMode: true,
    imageBase64,
    imageMimeType: mimeType,
    signal,
    geminiSchema: {
      type: 'OBJECT',
      properties: {
        chinese: { type: 'STRING' },
        pinyin: { type: 'STRING' },
        english: { type: 'STRING' },
        sentence: { type: 'STRING' },
        sentencePinyin: { type: 'STRING' },
        sentenceEnglish: { type: 'STRING' },
        hskLevel: { type: 'NUMBER' },
        funFact: { type: 'STRING' },
        commonMistake: { type: 'STRING' },
        radicals: { type: 'ARRAY', items: { type: 'STRING' } },
        usageNote: { type: 'STRING' },
        culturalNote: { type: 'STRING' },
      },
      required: [
        'chinese',
        'pinyin',
        'english',
        'sentence',
        'sentencePinyin',
        'sentenceEnglish',
        'hskLevel',
        'funFact',
        'commonMistake',
        'radicals',
      ],
    },
  });

  try {
    return JSON.parse(text) as SnapAnalysis;
  } catch {
    throw new Error('Failed to parse image analysis response');
  }
}

// ===== TRANSLATION (multi-language) =====
export async function translateText(
  inputText: string,
  signal?: AbortSignal,
): Promise<TranslationResult> {
  const systemPrompt = `You are a professional Chinese translation expert.

Task: Detect the language of the user's input, then provide two translations into Mandarin Chinese (Simplified).

Provide these fields in JSON:
1. detectedLanguage: The detected language name in English (e.g., "French", "Japanese", "Spanish")
2. chineseDirect: A direct, literal character-by-character translation that preserves the original structure. Learners use this to understand how each word maps to Chinese.
3. chineseNatural: A natural, idiomatic Chinese translation that a native speaker would actually say or write.
4. chinese: Same as chineseNatural (for audio playback)
5. pinyin: Full Pinyin with tone marks for chineseNatural
6. breakdown: Word-by-word breakdown of chineseDirect — array of {chinese, pinyin, literal} objects
7. usageNote: Brief note on register/formality (formal vs. informal, written vs. spoken)
8. culturalNote: Cultural context note if applicable`;

  const text = await generateText('', {
    systemPrompt,
    userInput: inputText,
    userInputLabel: 'Input text',
    jsonMode: true,
    signal,
    geminiSchema: {
      type: 'OBJECT',
      properties: {
        detectedLanguage: { type: 'STRING' },
        chineseDirect: { type: 'STRING' },
        chineseNatural: { type: 'STRING' },
        chinese: { type: 'STRING' },
        pinyin: { type: 'STRING' },
        usageNote: { type: 'STRING' },
        culturalNote: { type: 'STRING' },
        breakdown: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              chinese: { type: 'STRING' },
              pinyin: { type: 'STRING' },
              literal: { type: 'STRING' },
            },
            required: ['chinese', 'pinyin', 'literal'],
          },
        },
      },
      required: ['detectedLanguage', 'chineseDirect', 'chineseNatural', 'chinese', 'pinyin', 'breakdown'],
    },
  });

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Failed to parse translation response');
  }
  return { original: inputText, ...data } as TranslationResult;
}

// ===== TTS (moderated server proxy) =====
export async function generateSpeech(
  text: string,
  voice: VoiceName | string = VoiceName.Zephyr,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    return await requestSpeechFromProxy(text, voice, signal);
  } catch (error) {
    if (error instanceof Error && error.message === 'NO_API_KEY') throw error;
    return null;
  }
}

// ===== OMNI READER: AI Smart Clean =====
export async function cleanTextContent(rawText: string, signal?: AbortSignal): Promise<string> {
  try {
    const result = await generateText('', {
      systemPrompt:
        'You are an assistant for a text-to-speech app. Clean the user\'s supplied text by removing URLs, navigation menu items, and irrelevant code blocks. Keep the core content fluent and readable. Do not change the meaning. Return only the cleaned text with no extra commentary.',
      userInput: rawText.substring(0, 5000),
      userInputLabel: 'Text to clean',
      signal,
    });
    return result || rawText;
  } catch (error) {
    if (error instanceof Error && error.message === 'NO_API_KEY') throw error;
    return rawText;
  }
}

// ===== FLUENCY COACH =====
export async function generatePracticeMaterial(
  level: ProficiencyLevel,
  topic: Topic,
  signal?: AbortSignal,
): Promise<PracticeMaterial> {
  const prompt = `Generate a Chinese practice sentence or short paragraph for a student.
Level: ${level}
Topic: ${topic}

The output must include the Chinese text, full Pinyin, English translation, and key vocabulary breakdown.
Make the content natural and useful for conversation.

Respond with JSON in this format: {"chinese": "...", "pinyin": "...", "translation": "...", "vocabulary": [{"word": "...", "pinyin": "...", "meaning": "..."}]}`;

  const text = await generateText(prompt, {
    jsonMode: true,
    temperature: 0.7,
    signal,
    geminiSchema: {
      type: 'OBJECT',
      properties: {
        chinese: { type: 'STRING' },
        pinyin: { type: 'STRING' },
        translation: { type: 'STRING' },
        vocabulary: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              word: { type: 'STRING' },
              pinyin: { type: 'STRING' },
              meaning: { type: 'STRING' },
            },
          },
        },
      },
      required: ['chinese', 'pinyin', 'translation', 'vocabulary'],
    },
  });

  try {
    return JSON.parse(text) as PracticeMaterial;
  } catch {
    throw new Error('Failed to parse practice material response');
  }
}

// Pronunciation evaluation routed through moderated server proxy
export async function evaluatePronunciation(
  originalText: string,
  audioBlob: Blob,
  signal?: AbortSignal,
): Promise<FeedbackResult> {
  const audioBase64 = await blobToBase64(audioBlob);
  const mimeType = audioBlob.type.split(';')[0].trim() || 'audio/webm';
  const model = SettingsStore.getModelForProvider('gemini');

  const text = await evaluatePronunciationViaProxy({
    originalText,
    audioBase64,
    mimeType,
    model,
    signal,
  });

  if (!text) throw new Error('No evaluation returned');
  try {
    return JSON.parse(text) as FeedbackResult;
  } catch {
    throw new Error('Failed to parse pronunciation evaluation response');
  }
}

// ===== MODERATED LIVE / ROLEPLAY TURN =====
export async function sendRoleplayTurn(req: RoleplayTurnRequest): Promise<RoleplayTurnReply> {
  return sendRoleplayTurnViaProxy(req);
}

// ===== IMMERSIVE READER =====
export async function analyzeWordInContext(
  word: string,
  sentence: string,
  signal?: AbortSignal,
): Promise<WordAnalysis> {
  const systemPrompt = `Analyze a Chinese word inside the user-provided sentence.

Provide: definition (with pinyin), part of speech, 2-3 example sentences, collocation, and HSK level.

Respond with JSON: {"word": "...", "pinyin": "...", "definition": "...", "partOfSpeech": "...", "examples": ["..."], "collocation": "...", "hskLevel": 1}`;

  const text = await generateText('', {
    systemPrompt,
    userInput: JSON.stringify({ word, sentence }),
    userInputLabel: 'Word analysis request',
    jsonMode: true,
    signal,
    geminiSchema: {
      type: 'OBJECT',
      properties: {
        word: { type: 'STRING' },
        pinyin: { type: 'STRING' },
        definition: { type: 'STRING' },
        partOfSpeech: { type: 'STRING' },
        examples: { type: 'ARRAY', items: { type: 'STRING' } },
        collocation: { type: 'STRING' },
        hskLevel: { type: 'NUMBER' },
      },
      required: ['word', 'definition', 'partOfSpeech', 'examples'],
    },
  });
  try {
    return JSON.parse(text) as WordAnalysis;
  } catch {
    throw new Error('Failed to parse word analysis response');
  }
}

export async function analyzeSentenceGrammar(
  sentence: string,
  signal?: AbortSignal,
): Promise<GrammarAnalysis> {
  const systemPrompt = `Analyze the grammar of the user-provided Chinese sentence.

Provide: overall structure description, detailed explanation, and the grammar pattern used.

Respond with JSON: {"sentence": "...", "structure": "...", "explanation": "...", "pattern": "..."}`;

  const text = await generateText('', {
    systemPrompt,
    userInput: sentence,
    userInputLabel: 'Sentence to analyze',
    jsonMode: true,
    signal,
    geminiSchema: {
      type: 'OBJECT',
      properties: {
        sentence: { type: 'STRING' },
        structure: { type: 'STRING' },
        explanation: { type: 'STRING' },
        pattern: { type: 'STRING' },
      },
      required: ['sentence', 'structure', 'explanation', 'pattern'],
    },
  });
  try {
    return JSON.parse(text) as GrammarAnalysis;
  } catch {
    throw new Error('Failed to parse grammar analysis response');
  }
}

// ===== SHADOWING =====
export async function generateShadowingText(topic: string, signal?: AbortSignal): Promise<string> {
  const systemPrompt = `Generate a short, engaging Chinese paragraph (about 80-120 characters) for shadowing practice.

The text should:
- Be rhythmic and suitable for reading aloud
- Be at HSK 3-4 level
- Include a thought-group breakdown at the end using "/" to show natural pause points

Format:
[Chinese text]

Pinyin: [full pinyin]

Translation: [English]

Thought groups: [breakdown with /]`;

  return generateText('', {
    systemPrompt,
    userInput: topic,
    userInputLabel: 'Topic',
    signal,
  });
}

// ===== SCRIPT DRAFTING =====
export async function refineScript(
  draft: string,
  context: string,
  signal?: AbortSignal,
): Promise<string> {
  const systemPrompt = `The user wants to say something in Chinese.

Task:
1. Rewrite the user's rough draft into natural, idiomatic Mandarin Chinese suitable for the provided context.
2. Provide the full Pinyin.
3. Provide an English back-translation.
4. Explain 2-3 key grammar points or vocabulary choices.

Format the output in Markdown.`;

  return generateText('', {
    systemPrompt,
    userInput: JSON.stringify({ context, draft }),
    userInputLabel: 'Script drafting request',
    signal,
  });
}
