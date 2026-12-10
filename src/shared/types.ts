export type ReportType = 'lost' | 'found';

export type ReportStatus = 'open' | 'matched' | 'claim_pending' | 'recovered' | 'archived';

export type BrandConfidence = 'high' | 'uncertain' | 'not_visible';

export interface VisionAnalysis {
  category: string;
  primaryColor: string;
  secondaryColors: string[];
  brand: string | null;
  brandConfidence: BrandConfidence;
  distinctiveFeatures: string[];
  observedCondition: string;
  objectDescription: string;
  uncertainties: string[];
  analyzedAt: string;
}

export interface PrivateContactInfo {
  name: string;
  email: string;
  phone?: string;
}

export interface ItemReport {
  id: string;
  type: ReportType;
  itemName: string;
  description: string;
  category: string;
  location: string;
  locationZone: string;
  eventDate: string; // ISO date string YYYY-MM-DD
  imageUrl: string | null;
  visionAnalysis: VisionAnalysis | null;
  status: ReportStatus;
  privateContact: PrivateContactInfo;
  privateVerificationNotes?: string;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Sanitized public representation of a report.
 * Never includes privateContact or privateVerificationNotes.
 */
export interface PublicItemReport {
  id: string;
  type: ReportType;
  itemName: string;
  description: string;
  category: string;
  location: string;
  locationZone: string;
  eventDate: string;
  imageUrl: string | null;
  visionAnalysis: VisionAnalysis | null;
  status: ReportStatus;
  hasPrivateContact: boolean;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MatchScoreBreakdown {
  visualCharacteristics: number;
  semanticDescription: number;
  categoryAlignment: number;
  locationProximity: number;
  temporalProximity: number;
}

export type MatchStatus = 'candidate' | 'claim_submitted' | 'approved' | 'rejected' | 'dismissed';

export interface CandidateMatch {
  id: string;
  lostReportId: string;
  foundReportId: string;
  /**
   * Similarity Index (0-100) reflecting visual and contextual alignment.
   * Never presented as a probability of ownership.
   */
  similarityIndex: number;
  scoreBreakdown: MatchScoreBreakdown;
  reasons: string[];
  uncertainties: string[];
  agentSummary: string;
  status: MatchStatus;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export type VerificationAlignmentLevel = 'strong' | 'partial' | 'weak' | 'insufficient';

export interface VerificationAdvisoryMemo {
  alignmentLevel: VerificationAlignmentLevel;
  observedMatches: string[];
  discrepanciesOrGaps: string[];
  recommendedHumanChecks: string[];
  advisoryNote: string;
  evaluatedAt: string;
}

export type ClaimStatus = 'pending_review' | 'approved' | 'rejected';

export interface OwnershipClaim {
  id: string;
  matchId: string;
  lostReportId: string;
  foundReportId: string;
  claimantName: string;
  claimantEmail: string;
  claimantPhone?: string;
  privateEvidence: string;
  serialOrUniqueId?: string;
  aiVerificationMemo: VerificationAdvisoryMemo | null;
  aiError?: string | null;
  status: ClaimStatus;
  reviewerNotes?: string;
  reviewedAt?: string;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicClaimSummary {
  id: string;
  matchId: string;
  lostReportId: string;
  foundReportId: string;
  status: ClaimStatus;
  alignmentLevel: VerificationAlignmentLevel | null;
  reviewedAt?: string;
  isDemo: boolean;
  createdAt: string;
}

export type NotificationType =
  | 'candidate_match'
  | 'claim_submitted'
  | 'claim_approved'
  | 'claim_rejected'
  | 'report_logged';

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  investigationStatus: string;
  reportId?: string;
  matchId?: string;
  claimId?: string;
  read: boolean;
  isDemo: boolean;
  createdAt: string;
}

export interface DashboardStats {
  totalReports: number;
  lostCount: number;
  foundCount: number;
  potentialMatchesCount: number;
  pendingClaimsCount: number;
  recoveredCount: number;
  demoRecordsCount: number;
}

export type AdminAuthMode =
  | 'authenticated'
  | 'login_required'
  | 'setup_required'
  | 'disabled_in_production';

export interface AdminAuthStatus {
  authenticated: boolean;
  mode: AdminAuthMode;
  canBootstrap: boolean;
  isProduction: boolean;
}

export interface StoreSnapshot {
  reports: ItemReport[];
  matches: CandidateMatch[];
  claims: OwnershipClaim[];
  notifications: NotificationItem[];
  adminCredentialHash?: string;
}

