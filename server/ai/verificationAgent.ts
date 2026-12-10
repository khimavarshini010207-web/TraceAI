import { GenerateContentResponse, ThinkingLevel, Type } from '@google/genai';
import {
  ItemReport,
  VerificationAdvisoryMemo,
  VerificationAlignmentLevel,
} from '../../src/shared/types.js';
import { createGeminiClient, GEMINI_MODEL, GeminiServiceError, withGeminiRetry } from './geminiClient.js';

interface RawVerificationResponse {
  alignmentLevel?: string;
  observedMatches?: string[];
  discrepanciesOrGaps?: string[];
  recommendedHumanChecks?: string[];
  advisoryNote?: string;
}

function normalizeAlignment(raw?: string): VerificationAlignmentLevel {
  if (raw === 'strong' || raw === 'partial' || raw === 'weak' || raw === 'insufficient') {
    return raw;
  }
  return 'insufficient';
}

export async function evaluateOwnershipEvidence(params: {
  lostReport: ItemReport;
  foundReport: ItemReport;
  privateEvidence: string;
  serialOrUniqueId?: string;
}): Promise<VerificationAdvisoryMemo> {
  const ai = createGeminiClient();
  const { lostReport, foundReport, privateEvidence, serialOrUniqueId } = params;

  const context = {
    foundItemPublic: {
      itemName: foundReport.itemName,
      description: foundReport.description,
      category: foundReport.category,
      location: foundReport.location,
      eventDate: foundReport.eventDate,
      visionAnalysis: foundReport.visionAnalysis,
    },
    foundItemPrivateIntakeClues: foundReport.privateVerificationNotes || 'None recorded by finder.',
    lostItemContext: {
      itemName: lostReport.itemName,
      description: lostReport.description,
      privateOwnerNotes: lostReport.privateVerificationNotes || 'None recorded.',
      location: lostReport.location,
      eventDate: lostReport.eventDate,
    },
    claimantSubmission: {
      privateEvidence,
      serialOrUniqueId: serialOrUniqueId || 'Not provided',
    },
  };

  const response: GenerateContentResponse = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Evaluate the claimant's private ownership evidence against the found item intake record and lost report.
Important rules:
1. You are an advisory Verification Agent ONLY. You CANNOT approve ownership or authorize item release.
2. Compare specific hidden clues (serial numbers, pairing names, inside contents, hidden marks, undisclosed scratches) against foundItemPrivateIntakeClues and visionAnalysis.
3. Classify alignmentLevel strictly as one of: "strong", "partial", "weak", "insufficient".
4. List observedMatches, discrepanciesOrGaps, and concrete recommendedHumanChecks for the human coordinator to perform in person.
5. Keep advisoryNote explicit that human verification is mandatory.

Case Data:
${JSON.stringify(context, null, 2)}`,
      config: {
        systemInstruction:
          'You are the TRACE AI Verification Agent. You assist human lost-and-found coordinators by evaluating private ownership evidence objectively. You never approve ownership autonomously.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            alignmentLevel: {
              type: Type.STRING,
              description: 'One of: strong, partial, weak, insufficient.',
            },
            observedMatches: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            discrepanciesOrGaps: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            recommendedHumanChecks: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            advisoryNote: {
              type: Type.STRING,
            },
          },
        },
      },
    })
  );

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new GeminiServiceError(
      'Verification Agent returned an empty response.',
      502,
      'EMPTY_AI_RESPONSE'
    );
  }

  let parsed: RawVerificationResponse;
  try {
    parsed = JSON.parse(rawText) as RawVerificationResponse;
  } catch {
    throw new GeminiServiceError(
      'Verification Agent returned invalid JSON.',
      502,
      'INVALID_AI_JSON'
    );
  }

  return {
    alignmentLevel: normalizeAlignment(parsed.alignmentLevel),
    observedMatches: Array.isArray(parsed.observedMatches)
      ? parsed.observedMatches.filter(Boolean)
      : [],
    discrepanciesOrGaps: Array.isArray(parsed.discrepanciesOrGaps)
      ? parsed.discrepanciesOrGaps.filter(Boolean)
      : [],
    recommendedHumanChecks: Array.isArray(parsed.recommendedHumanChecks)
      ? parsed.recommendedHumanChecks.filter(Boolean)
      : ['Verify claimant government or campus photo ID at pickup desk.'],
    advisoryNote:
      parsed.advisoryNote?.trim() ||
      'Advisory evaluation only. Final ownership verification and item release require human coordinator approval.',
    evaluatedAt: new Date().toISOString(),
  };
}
