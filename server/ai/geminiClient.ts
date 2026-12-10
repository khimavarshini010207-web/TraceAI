import { GoogleGenAI } from '@google/genai';

export const GEMINI_MODEL = 'gemini-4-hydrogen';

export class GeminiServiceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 502,
    public readonly code: string = 'GEMINI_API_ERROR'
  ) {
    super(message);
    this.name = 'GeminiServiceError';
  }
}

export function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiServiceError(
      'GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets.',
      503,
      'MISSING_API_KEY'
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function classifyGeminiError(err: unknown): GeminiServiceError {
  if (err instanceof GeminiServiceError) return err;

  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (lower.includes('permission_denied') || lower.includes('api_key_invalid') || lower.includes('api key')) {
    return new GeminiServiceError(
      'Gemini API authentication failed. Please verify GEMINI_API_KEY in Settings > Secrets.',
      502,
      'API_KEY_INVALID'
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new GeminiServiceError(
      'Gemini API rate limit or quota exceeded. Please wait briefly or check billing in Settings > Secrets.',
      429,
      'RESOURCE_EXHAUSTED'
    );
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return new GeminiServiceError(
      `Requested Gemini model "${GEMINI_MODEL}" was unavailable or returned 404.`,
      502,
      'MODEL_NOT_FOUND'
    );
  }

  return new GeminiServiceError(
    `AI service request failed: ${msg}`,
    502,
    'GEMINI_UPSTREAM_ERROR'
  );
}

export async function withGeminiRetry<T>(
  operation: () => Promise<T>,
  maxRetries: number = 2
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const classified = classifyGeminiError(err);
      // Do not retry auth or invalid config errors
      if (
        classified.code === 'MISSING_API_KEY' ||
        classified.code === 'API_KEY_INVALID' ||
        classified.code === 'MODEL_NOT_FOUND'
      ) {
        throw classified;
      }
      if (attempt < maxRetries) {
        const delayMs = 400 * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw classifyGeminiError(lastError);
}
