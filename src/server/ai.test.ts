import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AiServiceError,
  buildCandidateModelOrder,
  executeWithRetryAndFallback,
  extractGeminiErrorInfo,
  isAllowedTextModelId,
  normalizeAnalysisPayload,
} from './ai.ts';

test('extractGeminiErrorInfo classifies 503 UNAVAILABLE, 429 RESOURCE_EXHAUSTED, 404 NOT_FOUND, and auth errors', () => {
  const err503 = extractGeminiErrorInfo({
    status: 503,
    message: JSON.stringify({
      error: {
        code: 503,
        message: 'This model is currently experiencing high demand.',
        status: 'UNAVAILABLE',
      },
    }),
  });
  assert.equal(err503.status, 503);
  assert.equal(err503.isTransient503Or429, true);
  assert.equal(err503.isNotFound, false);

  const err429 = extractGeminiErrorInfo(
    new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded"}}')
  );
  assert.equal(err429.status, 429);
  assert.equal(err429.upstreamStatus, 'RESOURCE_EXHAUSTED');
  assert.equal(err429.isTransient503Or429, true);

  const err404 = extractGeminiErrorInfo({ status: 404, message: 'models/foo is NOT_FOUND' });
  assert.equal(err404.isNotFound, true);
  assert.equal(err404.isTransient503Or429, false);

  const err403 = extractGeminiErrorInfo({ status: 403, message: 'PERMISSION_DENIED' });
  assert.equal(err403.isAuthOrKeyError, true);
});

test('isAllowedTextModelId blocks deprecated models and non-text modalities', () => {
  assert.equal(isAllowedTextModelId('gemini-4-hydrogen'), true);
  assert.equal(isAllowedTextModelId('gemini-3.1-flash-lite'), true);
  assert.equal(isAllowedTextModelId('gemini-2.5-flash'), true);
  assert.equal(isAllowedTextModelId('gemini-1.5-flash'), false);
  assert.equal(isAllowedTextModelId('gemini-2.0-flash'), false);
  assert.equal(isAllowedTextModelId('gemini-3.1-flash-lite-image'), false);
  assert.equal(isAllowedTextModelId('gemini-3.8-flash-tts'), false);
});

test('buildCandidateModelOrder verifies against account models.list() and avoids duplicate/deprecated models', () => {
  const candidates = buildCandidateModelOrder({
    primaryModel: 'gemini-4-hydrogen',
    configuredFallbacks: ['gemini-3.1-flash-lite', 'gemini-2.0-flash'],
    listedAccountModels: ['gemini-2.5-flash', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
  });
  assert.deepEqual(candidates, ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']);

  // When primary is absent from account listing, starts with verified available fallback
  const missingPrimary = buildCandidateModelOrder({
    primaryModel: 'gemini-4-hydrogen',
    configuredFallbacks: ['gemini-3.1-flash-lite'],
    listedAccountModels: ['gemini-3.1-flash-lite', 'gemini-2.5-flash'],
  });
  assert.deepEqual(missingPrimary, ['gemini-3.1-flash-lite', 'gemini-2.5-flash']);
});

test('executeWithRetryAndFallback retries transient 503 with exponential backoff and succeeds', async () => {
  const delays: number[] = [];
  let attempts = 0;

  const { result, modelUsed } = await executeWithRetryAndFallback({
    candidateModels: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
    invokeModel: async (model) => {
      attempts++;
      if (attempts < 3) {
        throw { status: 503, message: 'This model is currently experiencing high demand.' };
      }
      return { ok: true, model };
    },
    options: {
      maxRetriesPerModel: 2,
      baseDelayMs: 100,
      delayFn: async (ms) => {
        delays.push(ms);
      },
    },
  });

  assert.equal(modelUsed, 'gemini-4-hydrogen');
  assert.deepEqual(result, { ok: true, model: 'gemini-4-hydrogen' });
  assert.equal(attempts, 3);
  assert.equal(delays.length, 2);
  assert.ok(delays[1] > delays[0]);
});

test('executeWithRetryAndFallback falls back to next model after exhausting 503 retries', async () => {
  const attemptedModels: string[] = [];
  const delays: number[] = [];

  const { result, modelUsed } = await executeWithRetryAndFallback({
    candidateModels: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
    invokeModel: async (model) => {
      attemptedModels.push(model);
      if (model === 'gemini-4-hydrogen') {
        throw { status: 503, message: 'UNAVAILABLE: high demand' };
      }
      return { text: 'ok' };
    },
    options: {
      maxRetriesPerModel: 2,
      baseDelayMs: 50,
      delayFn: async (ms) => {
        delays.push(ms);
      },
    },
  });

  assert.equal(modelUsed, 'gemini-3.1-flash-lite');
  assert.deepEqual(result, { text: 'ok' });
  assert.deepEqual(attemptedModels, [
    'gemini-4-hydrogen',
    'gemini-4-hydrogen',
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
  ]);
  assert.equal(delays.length, 2);
});

test('executeWithRetryAndFallback fails fast on auth error and returns Arabic AiServiceError when all models 503', async () => {
  await assert.rejects(
    () =>
      executeWithRetryAndFallback({
        candidateModels: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
        invokeModel: async () => {
          throw { status: 403, message: 'PERMISSION_DENIED' };
        },
        options: { delayFn: async () => {} },
      }),
    (err: unknown) => err instanceof AiServiceError && err.code === 'AI_AUTH_ERROR'
  );

  await assert.rejects(
    () =>
      executeWithRetryAndFallback({
        candidateModels: ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'],
        invokeModel: async () => {
          throw { status: 503, message: 'UNAVAILABLE' };
        },
        options: { maxRetriesPerModel: 1, baseDelayMs: 10, delayFn: async () => {} },
      }),
    (err: unknown) =>
      err instanceof AiServiceError &&
      err.statusCode === 503 &&
      err.code === 'AI_SERVICE_UNAVAILABLE' &&
      !err.message.includes('UNAVAILABLE') &&
      !err.message.includes('{')
  );
});

test('normalizeAnalysisPayload guarantees non-null step descriptions and strips code fences', () => {
  const payload = normalizeAnalysisPayload(
    '```json\n{"diagnosedGap":"فجوة التطبيق","recommendedSolutionType":"MENTORSHIP","explanation":"تحتاج متابعة","roadmapTitle":"خطة React","steps":[{"title":"بناء مشروع عملي","actionType":"PROJECT"}]}\n```',
    'gemini-3.1-flash-lite'
  );
  assert.equal(payload.model, 'gemini-3.1-flash-lite');
  assert.equal(payload.steps.length, 1);
  assert.equal(payload.steps[0].title, 'بناء مشروع عملي');
  assert.equal(payload.steps[0].description, 'بناء مشروع عملي');
  assert.equal(payload.steps[0].actionType, 'PROJECT');
});
