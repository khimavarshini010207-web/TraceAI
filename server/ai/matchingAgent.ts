import crypto from 'crypto';
import { GenerateContentResponse, ThinkingLevel, Type } from '@google/genai';
import { CandidateMatch, ItemReport, MatchScoreBreakdown } from '../../src/shared/types.js';
import { MediaStorageProvider } from '../storage/mediaStorage.js';
import { createGeminiClient, GEMINI_MODEL, GeminiServiceError, withGeminiRetry } from './geminiClient.js';

export interface HeuristicSignals {
  categoryScore: number;
  locationScore: number;
  temporalScore: number;
  tokenOverlapScore: number;
  preliminaryScore: number;
  temporalNote: string;
}

const ADJACENT_ZONES: Record<string, string[]> = {
  'North Campus': ['Central Quad'],
  'Central Quad': ['North Campus', 'South Academic', 'West Athletics', 'East Transit Hub'],
  'South Academic': ['Central Quad', 'East Transit Hub'],
  'West Athletics': ['Central Quad'],
  'East Transit Hub': ['Central Quad', 'South Academic'],
  'Off-Campus / Public Space': [],
};

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
}

/**
 * Computes deterministic domain heuristics for pre-ranking and explainability bounds.
 */
export function computeHeuristicSignals(
  lostReport: ItemReport,
  foundReport: ItemReport
): HeuristicSignals {
  // 1. Category alignment
  const sameCategory =
    lostReport.category.toLowerCase() === foundReport.category.toLowerCase();
  const categoryScore = sameCategory ? 100 : 25;

  // 2. Location proximity
  let locationScore = 30;
  if (lostReport.location.toLowerCase() === foundReport.location.toLowerCase()) {
    locationScore = 98;
  } else if (lostReport.locationZone === foundReport.locationZone) {
    locationScore = 85;
  } else if (ADJACENT_ZONES[lostReport.locationZone]?.includes(foundReport.locationZone)) {
    locationScore = 62;
  }

  // 3. Temporal proximity
  const lostMs = Date.parse(lostReport.eventDate);
  const foundMs = Date.parse(foundReport.eventDate);
  let temporalScore = 50;
  let temporalNote = 'Dates compared';

  if (!Number.isNaN(lostMs) && !Number.isNaN(foundMs)) {
    const diffDays = (foundMs - lostMs) / (1000 * 60 * 60 * 24);
    if (diffDays >= 0 && diffDays <= 1) {
      temporalScore = 96;
      temporalNote = 'Found within 24 hours after reported loss';
    } else if (diffDays > 1 && diffDays <= 4) {
      temporalScore = 84;
      temporalNote = `Found ${Math.round(diffDays)} days after reported loss`;
    } else if (diffDays > 4 && diffDays <= 14) {
      temporalScore = 65;
      temporalNote = `Found ${Math.round(diffDays)} days after reported loss`;
    } else if (diffDays < 0 && diffDays >= -1) {
      temporalScore = 55;
      temporalNote = 'Found date is 1 day prior to reported loss (possible date estimation variance)';
    } else if (diffDays < -1) {
      temporalScore = 15;
      temporalNote = `Found ${Math.abs(Math.round(diffDays))} days before reported loss date`;
    } else {
      temporalScore = 35;
      temporalNote = `${Math.round(diffDays)} days elapsed between loss and recovery`;
    }
  }

  // 4. Lexical overlap
  const lostTokens = tokenize(
    `${lostReport.itemName} ${lostReport.description} ${lostReport.visionAnalysis?.objectDescription ?? ''} ${(lostReport.visionAnalysis?.distinctiveFeatures ?? []).join(' ')} ${lostReport.visionAnalysis?.primaryColor ?? ''} ${lostReport.visionAnalysis?.brand ?? ''}`
  );
  const foundTokens = tokenize(
    `${foundReport.itemName} ${foundReport.description} ${foundReport.visionAnalysis?.objectDescription ?? ''} ${(foundReport.visionAnalysis?.distinctiveFeatures ?? []).join(' ')} ${foundReport.visionAnalysis?.primaryColor ?? ''} ${foundReport.visionAnalysis?.brand ?? ''}`
  );

  let overlapCount = 0;
  for (const tok of lostTokens) {
    if (foundTokens.has(tok)) overlapCount++;
  }
  const unionSize = Math.max(1, new Set([...lostTokens, ...foundTokens]).size);
  const tokenOverlapScore = Math.min(100, Math.round((overlapCount / unionSize) * 260));

  const preliminaryScore = Math.round(
    categoryScore * 0.3 + locationScore * 0.2 + temporalScore * 0.15 + tokenOverlapScore * 0.35
  );

  return {
    categoryScore,
    locationScore,
    temporalScore,
    tokenOverlapScore,
    preliminaryScore,
    temporalNote,
  };
}

function clampScore(n: unknown): number {
  const num = Number(n);
  if (Number.isNaN(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

async function loadReportImageForGemini(
  imageUrl: string | null,
  mediaStorage: MediaStorageProvider
): Promise<{ mimeType: string; data: string } | null> {
  if (!imageUrl) return null;
  try {
    const img = await mediaStorage.readImage(imageUrl);
    if (!img) return null;
    return { mimeType: img.mimeType, data: img.buffer.toString('base64') };
  } catch {
    return null;
  }
}

function sanitizePublicContext(report: ItemReport) {
  return {
    id: report.id,
    type: report.type,
    itemName: report.itemName,
    description: report.description,
    category: report.category,
    location: report.location,
    locationZone: report.locationZone,
    eventDate: report.eventDate,
    visionAnalysis: report.visionAnalysis
      ? {
          category: report.visionAnalysis.category,
          primaryColor: report.visionAnalysis.primaryColor,
          secondaryColors: report.visionAnalysis.secondaryColors,
          brand: report.visionAnalysis.brand,
          brandConfidence: report.visionAnalysis.brandConfidence,
          distinctiveFeatures: report.visionAnalysis.distinctiveFeatures,
          observedCondition: report.visionAnalysis.observedCondition,
          objectDescription: report.visionAnalysis.objectDescription,
          uncertainties: report.visionAnalysis.uncertainties,
        }
      : null,
  };
}

interface RawGeminiMatchEvaluation {
  candidateReportId: string;
  similarityIndex: number;
  scoreBreakdown: MatchScoreBreakdown;
  reasons: string[];
  uncertainties: string[];
  agentSummary: string;
}

export async function runMatchingInvestigation(
  targetReport: ItemReport,
  allReports: ItemReport[],
  mediaStorage: MediaStorageProvider
): Promise<CandidateMatch[]> {
  const oppositeType = targetReport.type === 'lost' ? 'found' : 'lost';
  const eligibleCounterparts = allReports.filter(
    (r) =>
      r.id !== targetReport.id &&
      r.type === oppositeType &&
      r.status !== 'recovered' &&
      r.status !== 'archived'
  );

  if (eligibleCounterparts.length === 0) {
    return [];
  }

  // Pre-rank counterparts with deterministic heuristics and inspect top 6 via Gemini
  const rankedPairs = eligibleCounterparts
    .map((candidate) => {
      const lost = targetReport.type === 'lost' ? targetReport : candidate;
      const found = targetReport.type === 'found' ? targetReport : candidate;
      return {
        candidate,
        signals: computeHeuristicSignals(lost, found),
      };
    })
    .sort((a, b) => b.signals.preliminaryScore - a.signals.preliminaryScore)
    .slice(0, 6);

  const ai = createGeminiClient();
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  const targetImage = await loadReportImageForGemini(targetReport.imageUrl, mediaStorage);
  if (targetImage) {
    parts.push({ text: `TARGET REPORT PHOTOGRAPH (${targetReport.id}):` });
    parts.push({ inlineData: targetImage });
  }

  for (const { candidate } of rankedPairs) {
    const img = await loadReportImageForGemini(candidate.imageUrl, mediaStorage);
    if (img) {
      parts.push({ text: `CANDIDATE REPORT PHOTOGRAPH (${candidate.id}):` });
      parts.push({ inlineData: img });
    }
  }

  const promptPayload = {
    targetReport: sanitizePublicContext(targetReport),
    candidates: rankedPairs.map(({ candidate, signals }) => ({
      report: sanitizePublicContext(candidate),
      deterministicSignals: signals,
    })),
  };

  parts.push({
    text: `Evaluate the TARGET REPORT against each CANDIDATE REPORT to discover potential lost-and-found matches.
Compare all five dimensions:
1. visualCharacteristics (0-100): color, material, shape, scuffs, stickers, visible brand alignment from photos/visionAnalysis.
2. semanticDescription (0-100): meaning and details in itemName & description.
3. categoryAlignment (0-100): item type compatibility.
4. locationProximity (0-100): building, campus zone, and realistic transit between locations.
5. temporalProximity (0-100): whether found date plausibly follows lost date and how close in time they are.

Rules:
- similarityIndex (0-100) is a weighted multi-factor Similarity Index, NEVER a probability of ownership.
- Only include candidates that represent plausible matches (similarityIndex >= 35). If none are plausible, return an empty array [].
- Always list concrete reasons AND honest uncertainties/differences (e.g., color uncertainty, different building, missing photo).
- Keep agentSummary to 1-2 crisp sentences.

Input JSON:
${JSON.stringify(promptPayload, null, 2)}`,
  });

  const response: GenerateContentResponse = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          'You are the TRACE AI Matching Agent. You investigate lost-and-found reports objectively, produce explainable similarity indices (never ownership probabilities), and explicitly surface uncertainties.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              candidateReportId: { type: Type.STRING },
              similarityIndex: { type: Type.INTEGER },
              scoreBreakdown: {
                type: Type.OBJECT,
                properties: {
                  visualCharacteristics: { type: Type.INTEGER },
                  semanticDescription: { type: Type.INTEGER },
                  categoryAlignment: { type: Type.INTEGER },
                  locationProximity: { type: Type.INTEGER },
                  temporalProximity: { type: Type.INTEGER },
                },
              },
              reasons: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              uncertainties: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              agentSummary: { type: Type.STRING },
            },
          },
        },
      },
    })
  );

  const rawText = response.text?.trim() || '[]';
  let evaluations: RawGeminiMatchEvaluation[];
  try {
    evaluations = JSON.parse(rawText) as RawGeminiMatchEvaluation[];
  } catch {
    throw new GeminiServiceError('Matching Agent returned invalid JSON.', 502, 'INVALID_AI_JSON');
  }

  if (!Array.isArray(evaluations)) {
    return [];
  }

  const now = new Date().toISOString();
  const validCandidateIds = new Set(rankedPairs.map((p) => p.candidate.id));

  return evaluations
    .filter((ev) => validCandidateIds.has(ev.candidateReportId) && clampScore(ev.similarityIndex) >= 35)
    .map((ev) => {
      const lostReportId =
        targetReport.type === 'lost' ? targetReport.id : ev.candidateReportId;
      const foundReportId =
        targetReport.type === 'found' ? targetReport.id : ev.candidateReportId;

      return {
        id: `match-${crypto.randomUUID().slice(0, 8)}`,
        lostReportId,
        foundReportId,
        similarityIndex: clampScore(ev.similarityIndex),
        scoreBreakdown: {
          visualCharacteristics: clampScore(ev.scoreBreakdown?.visualCharacteristics),
          semanticDescription: clampScore(ev.scoreBreakdown?.semanticDescription),
          categoryAlignment: clampScore(ev.scoreBreakdown?.categoryAlignment),
          locationProximity: clampScore(ev.scoreBreakdown?.locationProximity),
          temporalProximity: clampScore(ev.scoreBreakdown?.temporalProximity),
        },
        reasons: Array.isArray(ev.reasons) ? ev.reasons.filter(Boolean).slice(0, 5) : [],
        uncertainties: Array.isArray(ev.uncertainties)
          ? ev.uncertainties.filter(Boolean).slice(0, 4)
          : [],
        agentSummary: ev.agentSummary?.trim() || 'Candidate pair flagged for human review.',
        status: 'candidate' as const,
        isDemo: false,
        createdAt: now,
        updatedAt: now,
      };
    })
    .sort((a, b) => b.similarityIndex - a.similarityIndex);
}
