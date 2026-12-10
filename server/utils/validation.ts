import {
  BrandConfidence,
  ItemReport,
  OwnershipClaim,
  PublicClaimSummary,
  PublicItemReport,
  ReportType,
  VisionAnalysis,
} from '../../src/shared/types.js';

export const ITEM_CATEGORIES = [
  'Electronics',
  'Bags & Luggage',
  'Keys & Access Cards',
  'Drinkware & Gear',
  'Wallets & IDs',
  'Accessories & Jewelry',
  'Books & Documents',
  'Clothing',
  'Other',
] as const;

export const CAMPUS_ZONES = [
  'North Campus',
  'Central Quad',
  'South Academic',
  'West Athletics',
  'East Transit Hub',
  'Off-Campus / Public Space',
] as const;

export interface CreateReportInput {
  type: ReportType;
  itemName: string;
  description: string;
  category: string;
  location: string;
  locationZone: string;
  eventDate: string;
  imageUrl?: string | null;
  visionAnalysis?: VisionAnalysis | null;
  privateContact: {
    name: string;
    email: string;
    phone?: string;
  };
  privateVerificationNotes?: string;
}

export interface CreateClaimInput {
  matchId: string;
  claimantName: string;
  claimantEmail: string;
  claimantPhone?: string;
  privateEvidence: string;
  serialOrUniqueId?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ENTITY_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

export function isValidEntityId(id: unknown): id is string {
  return typeof id === 'string' && ENTITY_ID_RE.test(id);
}

export function sanitizeString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

/**
 * Strips any signed query parameters from an internal image path so stored URLs are canonical.
 */
export function normalizeStoredImageRef(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const basePath = trimmed.split('?')[0];
  if (
    /^\/api\/uploads\/[a-zA-Z0-9._-]+$/.test(basePath) ||
    /^\/src\/assets\/images\/[a-zA-Z0-9._-]+$/.test(basePath)
  ) {
    return basePath;
  }
  return null;
}

function sanitizeVisionAnalysis(raw: unknown): VisionAnalysis | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const confidenceRaw = sanitizeString(v.brandConfidence, 20);
  const brandConfidence: BrandConfidence =
    confidenceRaw === 'high' || confidenceRaw === 'uncertain' || confidenceRaw === 'not_visible'
      ? confidenceRaw
      : 'not_visible';

  const category = sanitizeString(v.category, 60) || 'Other';
  const primaryColor = sanitizeString(v.primaryColor, 60) || 'Unspecified';
  const brand = sanitizeString(v.brand, 80) || null;
  const observedCondition = sanitizeString(v.observedCondition, 200) || 'Unspecified';
  const objectDescription = sanitizeString(v.objectDescription, 600);
  if (!objectDescription) return null;

  const sanitizeList = (arr: unknown, maxItems: number, maxLen: number): string[] =>
    Array.isArray(arr)
      ? arr
          .map((item) => sanitizeString(item, maxLen))
          .filter(Boolean)
          .slice(0, maxItems)
      : [];

  return {
    category,
    primaryColor,
    secondaryColors: sanitizeList(v.secondaryColors, 6, 40),
    brand,
    brandConfidence,
    distinctiveFeatures: sanitizeList(v.distinctiveFeatures, 10, 160),
    observedCondition,
    objectDescription,
    uncertainties: sanitizeList(v.uncertainties, 6, 200),
    analyzedAt: sanitizeString(v.analyzedAt, 40) || new Date().toISOString(),
  };
}

export function validateCreateReportInput(body: unknown): {
  valid: true;
  data: CreateReportInput;
} | {
  valid: false;
  error: string;
} {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Invalid request payload.' };
  }
  const b = body as Record<string, unknown>;
  const type = b.type;
  if (type !== 'lost' && type !== 'found') {
    return { valid: false, error: 'Report type must be "lost" or "found".' };
  }

  const itemName = sanitizeString(b.itemName, 120);
  if (itemName.length < 3) {
    return { valid: false, error: 'Item name must be at least 3 characters.' };
  }

  const description = sanitizeString(b.description, 1500);
  if (description.length < 10) {
    return { valid: false, error: 'Description must be at least 10 characters.' };
  }

  const categoryRaw = sanitizeString(b.category, 60);
  const category = ITEM_CATEGORIES.includes(categoryRaw as (typeof ITEM_CATEGORIES)[number])
    ? categoryRaw
    : 'Other';

  const location = sanitizeString(b.location, 160);
  if (location.length < 3) {
    return { valid: false, error: 'Location must be at least 3 characters.' };
  }

  const zoneRaw = sanitizeString(b.locationZone, 80);
  const locationZone = CAMPUS_ZONES.includes(zoneRaw as (typeof CAMPUS_ZONES)[number])
    ? zoneRaw
    : 'Central Quad';

  const eventDate = sanitizeString(b.eventDate, 20);
  if (!DATE_RE.test(eventDate)) {
    return { valid: false, error: 'Please provide a valid date in YYYY-MM-DD format.' };
  }

  const contactRaw = b.privateContact;
  if (!contactRaw || typeof contactRaw !== 'object') {
    return { valid: false, error: 'Private contact details are required.' };
  }
  const c = contactRaw as Record<string, unknown>;
  const contactName = sanitizeString(c.name, 100);
  const contactEmail = sanitizeString(c.email, 160);
  const contactPhone = sanitizeString(c.phone, 40);

  if (contactName.length < 2) {
    return { valid: false, error: 'Contact name must be at least 2 characters.' };
  }
  if (!EMAIL_RE.test(contactEmail)) {
    return { valid: false, error: 'Please provide a valid contact email address.' };
  }

  let imageUrl: string | null = null;
  if (typeof b.imageUrl === 'string' && b.imageUrl.trim().length > 0) {
    const normalized = normalizeStoredImageRef(b.imageUrl);
    if (!normalized) {
      return { valid: false, error: 'Invalid image URL reference.' };
    }
    imageUrl = normalized;
  }

  const privateVerificationNotes = sanitizeString(b.privateVerificationNotes, 1000) || undefined;

  return {
    valid: true,
    data: {
      type,
      itemName,
      description,
      category,
      location,
      locationZone,
      eventDate,
      imageUrl,
      visionAnalysis: sanitizeVisionAnalysis(b.visionAnalysis),
      privateContact: {
        name: contactName,
        email: contactEmail,
        phone: contactPhone || undefined,
      },
      privateVerificationNotes,
    },
  };
}

export function validateCreateClaimInput(body: unknown): {
  valid: true;
  data: CreateClaimInput;
} | {
  valid: false;
  error: string;
} {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Invalid claim payload.' };
  }
  const b = body as Record<string, unknown>;
  const matchId = sanitizeString(b.matchId, 80);
  if (!isValidEntityId(matchId)) {
    return { valid: false, error: 'A valid candidate match ID is required.' };
  }

  const claimantName = sanitizeString(b.claimantName, 100);
  const claimantEmail = sanitizeString(b.claimantEmail, 160);
  const claimantPhone = sanitizeString(b.claimantPhone, 40);
  const privateEvidence = sanitizeString(b.privateEvidence, 2000);
  const serialOrUniqueId = sanitizeString(b.serialOrUniqueId, 160);

  if (claimantName.length < 2) {
    return { valid: false, error: 'Your full name is required.' };
  }
  if (!EMAIL_RE.test(claimantEmail)) {
    return { valid: false, error: 'Please provide a valid email address.' };
  }
  if (privateEvidence.length < 12) {
    return {
      valid: false,
      error: 'Please provide detailed private ownership evidence (at least 12 characters).',
    };
  }

  return {
    valid: true,
    data: {
      matchId,
      claimantName,
      claimantEmail,
      claimantPhone: claimantPhone || undefined,
      privateEvidence,
      serialOrUniqueId: serialOrUniqueId || undefined,
    },
  };
}

/**
 * Strips private contact info and private verification clues before public serialization.
 */
export function toPublicReport(
  report: ItemReport,
  signImageUrl?: (imageRef: string) => string
): PublicItemReport {
  const imageUrl =
    report.imageUrl && signImageUrl ? signImageUrl(report.imageUrl) : report.imageUrl;

  return {
    id: report.id,
    type: report.type,
    itemName: report.itemName,
    description: report.description,
    category: report.category,
    location: report.location,
    locationZone: report.locationZone,
    eventDate: report.eventDate,
    imageUrl,
    visionAnalysis: report.visionAnalysis,
    status: report.status,
    hasPrivateContact: Boolean(report.privateContact?.email),
    isDemo: report.isDemo,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
  };
}

export function toPublicClaimSummary(claim: OwnershipClaim): PublicClaimSummary {
  return {
    id: claim.id,
    matchId: claim.matchId,
    lostReportId: claim.lostReportId,
    foundReportId: claim.foundReportId,
    status: claim.status,
    alignmentLevel: claim.aiVerificationMemo?.alignmentLevel ?? null,
    reviewedAt: claim.reviewedAt,
    isDemo: claim.isDemo,
    createdAt: claim.createdAt,
  };
}
