import {
  AdminAuthStatus,
  CandidateMatch,
  DashboardStats,
  ItemReport,
  NotificationItem,
  OwnershipClaim,
  PublicClaimSummary,
  PublicItemReport,
  ReportType,
  VisionAnalysis,
} from '../shared/types';

export interface HealthPayload {
  ok: boolean;
  service: string;
  demoMode: boolean;
  demoResetEnabled: boolean;
  dbDriver: 'json' | 'supabase' | 'firestore';
  storageDriver: 'local' | 'gcs';
  geminiConfigured: boolean;
  supabaseConfigured?: boolean;
  maxUploadBytes: number;
}

export interface DashboardPayload {
  stats: DashboardStats;
  recentReports: PublicItemReport[];
  topMatches: CandidateMatch[];
  recentActivity: NotificationItem[];
  publicClaims: PublicClaimSummary[];
  reportsById: Record<string, PublicItemReport>;
}

export interface MatchesPayload {
  matches: CandidateMatch[];
  reportsById: Record<string, PublicItemReport>;
  publicClaims: PublicClaimSummary[];
}

export interface AdminOverviewPayload {
  reports: ItemReport[];
  matches: CandidateMatch[];
  claims: OwnershipClaim[];
  stats: DashboardStats;
  reportsById: Record<string, ItemReport>;
}

export interface CreateReportPayload {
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

export interface CreateReportResponse {
  report: PublicItemReport;
  matches: CandidateMatch[];
  aiMatchStatus: 'completed' | 'error' | 'no_candidates';
  aiMatchError?: string;
}

export interface CreateClaimPayload {
  matchId: string;
  claimantName: string;
  claimantEmail: string;
  claimantPhone?: string;
  privateEvidence: string;
  serialOrUniqueId?: string;
}

export interface CreateClaimResponse {
  claim: PublicClaimSummary;
  aiVerificationStatus: 'completed' | 'error';
  aiError?: string | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('X-Requested-With', 'trace-ai');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data?.error === 'string'
        ? data.error
        : `Request failed with status ${res.status}`;
    throw new ApiError(message, res.status, typeof data?.code === 'string' ? data.code : undefined);
  }
  return data as T;
}

export const api = {
  getHealth(): Promise<HealthPayload> {
    return requestJson<HealthPayload>('/api/health');
  },

  getDashboard(): Promise<DashboardPayload> {
    return requestJson<DashboardPayload>('/api/dashboard');
  },

  getReports(type?: ReportType): Promise<{ reports: PublicItemReport[] }> {
    const query = type ? `?type=${type}` : '';
    return requestJson<{ reports: PublicItemReport[] }>(`/api/reports${query}`);
  },

  uploadImage(
    file: File
  ): Promise<{ url: string; imageRef: string; mimeType: string; sizeBytes: number }> {
    const form = new FormData();
    form.append('image', file);
    return requestJson<{ url: string; imageRef: string; mimeType: string; sizeBytes: number }>(
      '/api/upload',
      { method: 'POST', body: form }
    );
  },

  analyzeImage(
    file: File
  ): Promise<{ analysis: VisionAnalysis; imageRef?: string; imageUrl?: string }> {
    const form = new FormData();
    form.append('image', file);
    return requestJson<{ analysis: VisionAnalysis; imageRef?: string; imageUrl?: string }>(
      '/api/vision/analyze',
      { method: 'POST', body: form }
    );
  },

  analyzeExistingImage(
    imageUrl: string
  ): Promise<{ analysis: VisionAnalysis; imageRef?: string; imageUrl?: string }> {
    return requestJson<{ analysis: VisionAnalysis; imageRef?: string; imageUrl?: string }>(
      '/api/vision/analyze',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl }),
      }
    );
  },

  createReport(payload: CreateReportPayload): Promise<CreateReportResponse> {
    return requestJson<CreateReportResponse>('/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getMatches(): Promise<MatchesPayload> {
    return requestJson<MatchesPayload>('/api/matches');
  },

  investigateReport(
    reportId: string
  ): Promise<{ matches: CandidateMatch[]; newlyFoundCount: number }> {
    return requestJson<{ matches: CandidateMatch[]; newlyFoundCount: number }>(
      `/api/matches/${encodeURIComponent(reportId)}/investigate`,
      { method: 'POST' }
    );
  },

  createClaim(payload: CreateClaimPayload): Promise<CreateClaimResponse> {
    return requestJson<CreateClaimResponse>('/api/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getNotifications(): Promise<{ notifications: NotificationItem[]; unreadCount: number }> {
    return requestJson<{ notifications: NotificationItem[]; unreadCount: number }>(
      '/api/notifications'
    );
  },

  markNotificationRead(id: string): Promise<{ notification: NotificationItem }> {
    return requestJson<{ notification: NotificationItem }>(
      `/api/notifications/${encodeURIComponent(id)}/read`,
      { method: 'POST' }
    );
  },

  markAllNotificationsRead(): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' });
  },

  resetDemoData(): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>('/api/demo/reset', { method: 'POST' });
  },

  // Admin Auth & Coordinator Endpoints
  getAdminAuthStatus(): Promise<AdminAuthStatus> {
    return requestJson<AdminAuthStatus>('/api/admin/auth/status');
  },

  setupAdminPasscode(passcode: string): Promise<{ authenticated: boolean; mode: string }> {
    return requestJson<{ authenticated: boolean; mode: string }>('/api/admin/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    });
  },

  loginAdmin(passcode: string): Promise<{ authenticated: boolean; mode: string }> {
    return requestJson<{ authenticated: boolean; mode: string }>('/api/admin/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    });
  },

  logoutAdmin(): Promise<{ ok: boolean; authenticated: boolean }> {
    return requestJson<{ ok: boolean; authenticated: boolean }>('/api/admin/auth/logout', {
      method: 'POST',
    });
  },

  getAdminOverview(): Promise<AdminOverviewPayload> {
    return requestJson<AdminOverviewPayload>('/api/admin/overview');
  },

  decideClaim(
    claimId: string,
    decision: 'approved' | 'rejected',
    reviewerNotes?: string
  ): Promise<{ claim: OwnershipClaim }> {
    return requestJson<{ claim: OwnershipClaim }>(
      `/api/admin/claims/${encodeURIComponent(claimId)}/decision`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reviewerNotes }),
      }
    );
  },

  rerunClaimVerification(claimId: string): Promise<{ claim: OwnershipClaim }> {
    return requestJson<{ claim: OwnershipClaim }>(
      `/api/admin/claims/${encodeURIComponent(claimId)}/verify-ai`,
      { method: 'POST' }
    );
  },

  dismissMatch(matchId: string): Promise<{ match: CandidateMatch }> {
    return requestJson<{ match: CandidateMatch }>(
      `/api/admin/matches/${encodeURIComponent(matchId)}/dismiss`,
      { method: 'POST' }
    );
  },
};
