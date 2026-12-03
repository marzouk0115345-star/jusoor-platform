import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_GEMINI_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
] as const;

const DEPRECATED_OR_BLOCKED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

// Paid-only models must not be used automatically unless explicitly configured
const PAID_ONLY_MODELS = new Set([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-argon',
]);

const ALLOWED_SOLUTION_TYPES = [
  'MENTORSHIP',
  'COURSE',
  'TASK',
  'CONSULTATION',
] as const;

const ALLOWED_ACTION_TYPES = [
  'COURSE',
  'MENTORSHIP',
  'TASK',
  'PROJECT',
] as const;

export type SolutionType = (typeof ALLOWED_SOLUTION_TYPES)[number];
export type RoadmapActionType = (typeof ALLOWED_ACTION_TYPES)[number];

export class AiServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function normalizeModelId(raw: string): string {
  return raw.trim().replace(/^models\//, '');
}

export function isAllowedTextModelId(modelId: string): boolean {
  const id = normalizeModelId(modelId);
  if (!id || DEPRECATED_OR_BLOCKED_MODELS.has(id)) return false;
  if (id.startsWith('gemini-1.') || id.startsWith('gemini-2.0-')) return false;
  if (
    id.includes('-image') ||
    id.includes('-tts') ||
    id.includes('-live') ||
    id.includes('-transcribe') ||
    id.includes('embedding') ||
    id.includes('lyria') ||
    id.includes('omni') ||
    id.includes('genie') ||
    id.includes('decision') ||
    id.includes('nano-banana')
  ) {
    return false;
  }
  return id.startsWith('gemini-');
}

export function getConfiguredPrimaryModel(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (configured) {
    const normalized = normalizeModelId(configured);
    if (isAllowedTextModelId(normalized)) return normalized;
  }
  return DEFAULT_GEMINI_MODEL;
}

export function getConfiguredFallbackModels(): string[] {
  const envFallbacks = process.env.GEMINI_FALLBACK_MODELS?.trim();
  if (envFallbacks) {
    return envFallbacks
      .split(',')
      .map((s) => normalizeModelId(s))
      .filter((id) => isAllowedTextModelId(id));
  }
  return [...DEFAULT_GEMINI_FALLBACK_MODELS];
}

function isValidGeminiKeyConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return false;
  if (key === 'MY_GEMINI_API_KEY' || key.length < 15) return false;
  return true;
}

export function getAiConfigurationStatus() {
  return {
    configured: isValidGeminiKeyConfigured(),
    model: getConfiguredPrimaryModel(),
    provider: 'Google Gemini (@google/genai)',
  };
}

export interface AiAnalysisOutput {
  configured: boolean;
  model: string;
  diagnosedGap: string;
  recommendedSolutionType: SolutionType;
  explanation: string;
  roadmapTitle: string;
  steps: Array<{
    title: string;
    description: string;
    actionType: RoadmapActionType;
  }>;
}

export interface ParsedGeminiErrorInfo {
  status?: number;
  upstreamStatus?: string;
  message: string;
  isTransient503Or429: boolean;
  isNotFound: boolean;
  isAuthOrKeyError: boolean;
}

export function extractGeminiErrorInfo(err: unknown): ParsedGeminiErrorInfo {
  const obj = (typeof err === 'object' && err !== null ? err : {}) as Record<
    string,
    unknown
  >;
  let status =
    typeof obj.status === 'number'
      ? obj.status
      : typeof obj.statusCode === 'number'
      ? obj.statusCode
      : undefined;
  let upstreamStatus =
    typeof obj.code === 'string' ? obj.code : undefined;
  let message =
    err instanceof Error
      ? err.message
      : typeof obj.message === 'string'
      ? obj.message
      : String(err ?? '');

  // @google/genai sometimes stringifies JSON error body inside err.message
  if (message.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(message) as {
        error?: { code?: number; status?: string; message?: string };
      };
      if (parsed.error) {
        if (!status && typeof parsed.error.code === 'number') {
          status = parsed.error.code;
        }
        if (!upstreamStatus && typeof parsed.error.status === 'string') {
          upstreamStatus = parsed.error.status;
        }
        if (typeof parsed.error.message === 'string') {
          message = parsed.error.message;
        }
      }
    } catch {
      // Ignore non-JSON message
    }
  }

  const upperMsg = `${upstreamStatus || ''} ${message}`.toUpperCase();
  const isNotFound =
    status === 404 ||
    upperMsg.includes('NOT_FOUND') ||
    upperMsg.includes('IS NOT FOUND FOR API VERSION');

  const isAuthOrKeyError =
    status === 401 ||
    status === 403 ||
    upperMsg.includes('API_KEY_INVALID') ||
    upperMsg.includes('PERMISSION_DENIED') ||
    upperMsg.includes('API KEY NOT VALID');

  const isTransient503Or429 =
    status === 503 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    upperMsg.includes('UNAVAILABLE') ||
    upperMsg.includes('HIGH DEMAND') ||
    upperMsg.includes('RESOURCE_EXHAUSTED') ||
    upperMsg.includes('RATE LIMIT') ||
    upperMsg.includes('OVERLOADED') ||
    upperMsg.includes('ETIMEDOUT') ||
    upperMsg.includes('ECONNRESET') ||
    upperMsg.includes('FETCH FAILED');

  return {
    status,
    upstreamStatus,
    message,
    isTransient503Or429,
    isNotFound,
    isAuthOrKeyError,
  };
}

let cachedListedModels: { models: string[]; fetchedAt: number } | null = null;
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;

export async function listVerifiedAccountModels(
  ai: GoogleGenAI
): Promise<string[]> {
  const now = Date.now();
  if (
    cachedListedModels &&
    now - cachedListedModels.fetchedAt < MODEL_CACHE_TTL_MS
  ) {
    return cachedListedModels.models;
  }

  try {
    const pager = await ai.models.list({ config: { pageSize: 100 } });
    const discovered: Array<{ name: string; displayName?: string; actions?: string[] }> = [];
    for await (const model of pager) {
      const id = model.name ? normalizeModelId(model.name) : '';
      if (!id) continue;
      const actions =
        (model as unknown as { supportedActions?: string[] }).supportedActions ||
        (model as unknown as { supportedGenerationMethods?: string[] })
          .supportedGenerationMethods;
      discovered.push({
        name: id,
        displayName: model.displayName,
        actions,
      });
    }

    const usable = discovered
      .filter((m) => {
        if (!isAllowedTextModelId(m.name)) return false;
        if (Array.isArray(m.actions) && m.actions.length > 0) {
          return m.actions.some(
            (a) => a === 'generateContent' || a.toLowerCase().includes('generatecontent')
          );
        }
        return true;
      })
      .map((m) => m.name);

    cachedListedModels = { models: usable, fetchedAt: now };
    console.info(
      `[AI] Verified ${usable.length} text-capable Gemini models from models.list(): ${usable.slice(0, 10).join(', ')}`
    );
    return usable;
  } catch (err) {
    const info = extractGeminiErrorInfo(err);
    console.warn(
      `[AI] Could not list models via ai.models.list() (status=${info.status ?? 'unknown'}): ${info.message}`
    );
    return [];
  }
}

export function buildCandidateModelOrder(params: {
  primaryModel: string;
  configuredFallbacks: string[];
  listedAccountModels: string[];
}): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const pushIfValid = (id: string) => {
    const normalized = normalizeModelId(id);
    if (!isAllowedTextModelId(normalized) || seen.has(normalized)) return;
    seen.add(normalized);
    ordered.push(normalized);
  };

  const listedSet = new Set(params.listedAccountModels.map(normalizeModelId));
  const hasListing = listedSet.size > 0;

  // 1. Always try primary model if either listing is empty or it appears in listing
  if (!hasListing || listedSet.has(normalizeModelId(params.primaryModel))) {
    pushIfValid(params.primaryModel);
  }

  // 2. Configured / default verified fallback models present in account listing (or all if listing unavailable)
  for (const fb of params.configuredFallbacks) {
    if (!hasListing || listedSet.has(normalizeModelId(fb))) {
      pushIfValid(fb);
    }
  }

  // 3. Additional non-paid-only flash/lite models verified on the account (in preference order)
  const autoFlashPreferences = [
    'gemini-3-flash-preview',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
  ];
  for (const pref of autoFlashPreferences) {
    if (listedSet.has(pref)) {
      pushIfValid(pref);
    }
  }
  for (const listed of params.listedAccountModels) {
    const norm = normalizeModelId(listed);
    if (!PAID_ONLY_MODELS.has(norm) && norm.includes('flash')) {
      pushIfValid(norm);
    }
  }

  // Ensure primary is still attempted if listing returned empty usable set
  if (ordered.length === 0) {
    pushIfValid(params.primaryModel);
    for (const fb of params.configuredFallbacks) {
      pushIfValid(fb);
    }
  }

  return ordered;
}

export function stripMarkdownCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('```')) return trimmed;
  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

export function normalizeAnalysisPayload(
  rawText: string,
  modelUsed: string
): AiAnalysisOutput {
  const cleaned = stripMarkdownCodeFences(rawText || '{}');
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    throw new AiServiceError(
      502,
      'AI_INVALID_RESPONSE',
      'تعذر قراءة استجابة المستشار الذكي بشكل سليم. يرجى المحاولة مرة أخرى.'
    );
  }

  const rawType =
    typeof parsed.recommendedSolutionType === 'string'
      ? parsed.recommendedSolutionType.trim().toUpperCase()
      : '';
  const solutionType: SolutionType = ALLOWED_SOLUTION_TYPES.includes(
    rawType as SolutionType
  )
    ? (rawType as SolutionType)
    : 'MENTORSHIP';

  const rawSteps = Array.isArray(parsed.steps) ? parsed.steps.slice(0, 5) : [];
  const normalizedSteps = rawSteps
    .map((step, index) => {
      const s =
        typeof step === 'object' && step !== null
          ? (step as Record<string, unknown>)
          : {};
      const title =
        typeof s.title === 'string' && s.title.trim().length > 0
          ? s.title.trim()
          : `الخطوة ${index + 1}`;
      const description =
        typeof s.description === 'string' && s.description.trim().length > 0
          ? s.description.trim()
          : title;
      const rawAction =
        typeof s.actionType === 'string'
          ? s.actionType.trim().toUpperCase()
          : '';
      const actionType: RoadmapActionType = ALLOWED_ACTION_TYPES.includes(
        rawAction as RoadmapActionType
      )
        ? (rawAction as RoadmapActionType)
        : 'MENTORSHIP';
      return { title, description, actionType };
    })
    .filter((s) => s.title.length > 0);

  return {
    configured: true,
    model: modelUsed,
    diagnosedGap:
      typeof parsed.diagnosedGap === 'string' && parsed.diagnosedGap.trim()
        ? parsed.diagnosedGap.trim()
        : 'تحليل الفجوة التطبيقية',
    recommendedSolutionType: solutionType,
    explanation:
      typeof parsed.explanation === 'string' && parsed.explanation.trim()
        ? parsed.explanation.trim()
        : 'تم تحليل هدفك وربطه بأفضل مسار مناسب.',
    roadmapTitle:
      typeof parsed.roadmapTitle === 'string' && parsed.roadmapTitle.trim()
        ? parsed.roadmapTitle.trim()
        : 'خطة التطوير المقترحة',
    steps: normalizedSteps,
  };
}

export interface RetryFallbackOptions {
  maxRetriesPerModel?: number;
  baseDelayMs?: number;
  delayFn?: (ms: number) => Promise<void>;
}

const defaultDelay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function executeWithRetryAndFallback<T>(params: {
  candidateModels: string[];
  invokeModel: (model: string) => Promise<T>;
  options?: RetryFallbackOptions;
}): Promise<{ result: T; modelUsed: string }> {
  const maxRetriesPerModel = params.options?.maxRetriesPerModel ?? 2;
  const baseDelayMs = params.options?.baseDelayMs ?? 600;
  const delayFn = params.options?.delayFn ?? defaultDelay;

  let lastErrorInfo: ParsedGeminiErrorInfo | null = null;

  for (let mIdx = 0; mIdx < params.candidateModels.length; mIdx++) {
    const model = params.candidateModels[mIdx];
    const hasNextModel = mIdx < params.candidateModels.length - 1;

    for (let attempt = 0; attempt <= maxRetriesPerModel; attempt++) {
      const startedAt = Date.now();
      try {
        const result = await params.invokeModel(model);
        const durationMs = Date.now() - startedAt;
        console.info(
          `[AI] generateContent succeeded with model=${model} on attempt=${attempt + 1} (${durationMs}ms)`
        );
        return { result, modelUsed: model };
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const info = extractGeminiErrorInfo(err);
        lastErrorInfo = info;

        if (info.isAuthOrKeyError) {
          console.error(
            `[AI] Authentication/permission error on model=${model} status=${info.status ?? 'unknown'} (${durationMs}ms)`
          );
          throw new AiServiceError(
            503,
            'AI_AUTH_ERROR',
            'تعذر الاتصال بمزود الذكاء الاصطناعي بسبب صلاحيات أو إعداد مفتاح التشغيل. يرجى مراجعة إعدادات المفتاح في Settings > Secrets.'
          );
        }

        if (info.isNotFound) {
          console.warn(
            `[AI] Model unavailable (404/NOT_FOUND): model=${model}; ${hasNextModel ? 'falling back to next model' : 'no fallback left'}`
          );
          break; // Immediately move to next model
        }

        if (info.isTransient503Or429) {
          if (attempt < maxRetriesPerModel) {
            const rawBackoff = baseDelayMs * Math.pow(2, attempt);
            const jitter = Math.floor(Math.random() * Math.max(1, Math.round(rawBackoff * 0.2)));
            const backoffMs = rawBackoff + jitter;
            console.warn(
              `[AI] Transient upstream error on model=${model} status=${info.status ?? info.upstreamStatus ?? 'transient'} attempt=${attempt + 1}/${maxRetriesPerModel + 1} (${durationMs}ms); retrying in ${backoffMs}ms`
            );
            await delayFn(backoffMs);
            continue;
          }
          console.warn(
            `[AI] Exhausted retries for model=${model} status=${info.status ?? info.upstreamStatus ?? 'transient'}; ${hasNextModel ? 'falling back to next model' : 'no fallback models left'}`
          );
          break;
        }

        // Non-retryable upstream / validation error
        console.error(
          `[AI] Non-retryable error on model=${model} status=${info.status ?? 'unknown'} (${durationMs}ms): ${info.message}`
        );
        if (hasNextModel) break;
        throw new AiServiceError(
          502,
          'AI_UPSTREAM_ERROR',
          'تعذر إتمام التحليل الذكي حالياً. يرجى المحاولة مرة أخرى بعد قليل.'
        );
      }
    }
  }

  if (lastErrorInfo?.status === 429 || lastErrorInfo?.upstreamStatus === 'RESOURCE_EXHAUSTED') {
    throw new AiServiceError(
      429,
      'AI_RATE_LIMITED',
      'المستشار الذكي يشهد ضغطاً مرتفعاً في عدد الطلبات حالياً. يرجى المحاولة مرة أخرى بعد دقيقة.'
    );
  }

  if (lastErrorInfo?.isTransient503Or429) {
    throw new AiServiceError(
      503,
      'AI_SERVICE_UNAVAILABLE',
      'خدمة المستشار الذكي تشهد ضغطاً مؤقتاً لدى المزود في الوقت الحالي. يرجى إعادة المحاولة بعد لحظات.'
    );
  }

  throw new AiServiceError(
    502,
    'AI_UNAVAILABLE',
    'تعذر الوصول إلى نموذج الذكاء الاصطناعي حالياً. يرجى المحاولة مرة أخرى لاحقاً.'
  );
}

function buildGenerateConfig(model: string) {
  const baseConfig: {
    systemInstruction: string;
    responseMimeType: string;
    responseSchema: Record<string, unknown>;
    thinkingConfig?: { thinkingLevel: ThinkingLevel };
  } = {
    systemInstruction:
      'أجب باللغة العربية الواضحة بصيغة JSON مطابقة للمخطط المحدد فقط. تأكد من كتابة وصف واضح (description) لكل خطوة.',
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      required: [
        'diagnosedGap',
        'recommendedSolutionType',
        'explanation',
        'roadmapTitle',
        'steps',
      ],
      properties: {
        diagnosedGap: { type: Type.STRING },
        recommendedSolutionType: { type: Type.STRING },
        explanation: { type: Type.STRING },
        roadmapTitle: { type: Type.STRING },
        steps: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            required: ['title', 'description', 'actionType'],
            properties: {
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              actionType: { type: Type.STRING },
            },
          },
        },
      },
    },
  };

  if (model.startsWith('gemini-3') || model.startsWith('gemini-4')) {
    baseConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  }

  return baseConfig;
}

export async function generateLearningDiagnosis(params: {
  learnerGoal: string;
  currentSkills: string[];
  availableCourses: Array<{ id: number; title: string; level: string }>;
  availableProviders: Array<{ id: number; name: string; type: string; headline: string }>;
}): Promise<AiAnalysisOutput> {
  if (!isValidGeminiKeyConfigured()) {
    throw new AiServiceError(
      503,
      'AI_PROVIDER_NOT_CONFIGURED',
      'المستشار الذكي عبر Gemini غير مفعّل بعد لأن مفتاح GEMINI_API_KEY غير مضبوط في بيئة الخادم. أضف المفتاح في Settings > Secrets لتفعيل التشخيص الذكي.'
    );
  }

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const primaryModel = getConfiguredPrimaryModel();
  const configuredFallbacks = getConfiguredFallbackModels();
  const listedAccountModels = await listVerifiedAccountModels(ai);

  const candidateModels = buildCandidateModelOrder({
    primaryModel,
    configuredFallbacks,
    listedAccountModels,
  });

  console.info(
    `[AI] Starting diagnosis request (candidates=${candidateModels.join(' -> ')})`
  );

  const prompt = `أنت المستشار التعليمي والمهني الذكي لمنصة جسور (JUSOOR).
هدفك ليس اقتراح دورة تقليدية دائماً، بل تشخيص العائق الحقيقي للمتعلم:
- إذا كان المتعلم يعرف الأساسيات لكنه عاجز عن تطبيقها في مشاريع شركات حقيقية، فالحل الأنسب هو الإرشاد العملي (MENTORSHIP) ومشروع تطبيقي موجه وليس دورة مبتدئين جديدة.
- إذا كان لديه واجب أو مفهوم محدد يريد شرحه بسرعة، فالحل الأنسب هو مهمة تعليمية (TASK).
- إذا كان يحتاج مراجعة معمارية أو قراراً مهنياً، فالحل هو استشارة خبير (CONSULTATION).
- إذا كان يبدأ من الصفر ويحتاج بناءً تأسيسياً متدرجاً، فالحل هو دورة (COURSE).

هدف المتعلم: ${params.learnerGoal}
مهاراته الحالية: ${params.currentSkills.join('، ') || 'غير محددة'}
الدورات المتاحة في المنصة: ${params.availableCourses.map((c) => `[${c.id}] ${c.title} (${c.level})`).join(' | ')}
الموجهون والخبراء المتاحون: ${params.availableProviders.map((p) => `[${p.id}] ${p.name} - ${p.type}: ${p.headline}`).join(' | ')}`;

  const { result: response, modelUsed } = await executeWithRetryAndFallback({
    candidateModels,
    invokeModel: async (model) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: buildGenerateConfig(model),
      }),
  });

  const rawText = (response.text ?? '{}').trim();
  return normalizeAnalysisPayload(rawText, modelUsed);
}
