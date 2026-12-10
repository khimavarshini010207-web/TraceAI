import { GenerateContentResponse, ThinkingLevel, Type } from '@google/genai';
import { BrandConfidence, VisionAnalysis } from '../../src/shared/types.js';
import { ITEM_CATEGORIES } from '../utils/validation.js';
import { createGeminiClient, GEMINI_MODEL, GeminiServiceError, withGeminiRetry } from './geminiClient.js';

interface RawVisionResponse {
  category?: string;
  primaryColor?: string;
  secondaryColors?: string[];
  brand?: string;
  brandConfidence?: string;
  distinctiveFeatures?: string[];
  observedCondition?: string;
  objectDescription?: string;
  uncertainties?: string[];
}

function normalizeCategory(raw?: string): string {
  if (!raw) return 'Other';
  const match = ITEM_CATEGORIES.find((c) => c.toLowerCase() === raw.trim().toLowerCase());
  if (match) return match;
  const partial = ITEM_CATEGORIES.find((c) =>
    raw.toLowerCase().includes(c.split(' ')[0].toLowerCase())
  );
  return partial ?? 'Other';
}

function normalizeConfidence(raw?: string): BrandConfidence {
  if (raw === 'high' || raw === 'uncertain' || raw === 'not_visible') {
    return raw;
  }
  return 'not_visible';
}

export async function analyzeItemImage(
  imageBuffer: Buffer,
  mimeType: string
): Promise<VisionAnalysis> {
  const ai = createGeminiClient();
  const base64Data = imageBuffer.toString('base64');

  const response: GenerateContentResponse = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Data,
            },
          },
          {
            text: `Inspect this lost-and-found item photograph carefully as an objective forensic intake Vision Agent.
Rules:
1. Choose category strictly from: ${ITEM_CATEGORIES.join(', ')}.
2. Identify primaryColor and any secondaryColors accurately.
3. Brand discipline: ONLY report a brand name if a logo, wordmark, or unmistakable brand insignia is visibly legible in the image. If no brand is clearly visible, set brand to "" and brandConfidence to "not_visible". If partially obscured or guessed from shape, set brandConfidence to "uncertain".
4. List specific distinctiveFeatures (scuffs, stickers, wear, attachments, engravings, straps, decals, materials).
5. Note any visual uncertainties (glare, occlusion, angle, hidden labels, lighting casts) in uncertainties.
6. Provide a factual, concise objectDescription.`,
          },
        ],
      },
      config: {
        systemInstruction:
          'You are the TRACE AI Vision Agent. You produce factual, cautious, structured JSON descriptions of lost and found items without guessing unobservable details.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            category: { type: Type.STRING, description: 'Item category from the allowed list.' },
            primaryColor: { type: Type.STRING, description: 'Dominant visible color.' },
            secondaryColors: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Accent or trim colors.',
            },
            brand: {
              type: Type.STRING,
              description: 'Visible brand wordmark/logo, or empty string if not clearly visible.',
            },
            brandConfidence: {
              type: Type.STRING,
              description: 'One of: high, uncertain, not_visible.',
            },
            distinctiveFeatures: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Visible scratches, stickers, materials, attachments, or markings.',
            },
            observedCondition: {
              type: Type.STRING,
              description: 'Brief objective condition summary.',
            },
            objectDescription: {
              type: Type.STRING,
              description: 'Objective 1-2 sentence visual summary.',
            },
            uncertainties: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Lighting, angle, or occlusion caveats.',
            },
          },
        },
      },
    })
  );

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new GeminiServiceError('Vision Agent returned an empty response.', 502, 'EMPTY_AI_RESPONSE');
  }

  let parsed: RawVisionResponse;
  try {
    parsed = JSON.parse(rawText) as RawVisionResponse;
  } catch {
    throw new GeminiServiceError('Vision Agent returned invalid JSON.', 502, 'INVALID_AI_JSON');
  }

  const brandConfidence = normalizeConfidence(parsed.brandConfidence);
  const rawBrand = parsed.brand?.trim() ?? '';
  const cleanBrand =
    brandConfidence === 'not_visible' ||
    !rawBrand ||
    rawBrand.toLowerCase() === 'none' ||
    rawBrand.toLowerCase() === 'unknown' ||
    rawBrand.toLowerCase() === 'unidentifiable'
      ? null
      : rawBrand;

  return {
    category: normalizeCategory(parsed.category),
    primaryColor: parsed.primaryColor?.trim() || 'Unspecified',
    secondaryColors: Array.isArray(parsed.secondaryColors)
      ? parsed.secondaryColors.map((s) => String(s).trim()).filter(Boolean)
      : [],
    brand: cleanBrand,
    brandConfidence,
    distinctiveFeatures: Array.isArray(parsed.distinctiveFeatures)
      ? parsed.distinctiveFeatures.map((s) => String(s).trim()).filter(Boolean)
      : [],
    observedCondition: parsed.observedCondition?.trim() || 'Condition not clearly determinable',
    objectDescription:
      parsed.objectDescription?.trim() || 'Visual description unavailable from uploaded image.',
    uncertainties: Array.isArray(parsed.uncertainties)
      ? parsed.uncertainties.map((s) => String(s).trim()).filter(Boolean)
      : [],
    analyzedAt: new Date().toISOString(),
  };
}
