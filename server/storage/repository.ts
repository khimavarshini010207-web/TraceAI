import fs from 'fs';
import path from 'path';
import {
  CandidateMatch,
  DashboardStats,
  ItemReport,
  NotificationItem,
  OwnershipClaim,
  StoreSnapshot,
} from '../../src/shared/types.js';
import { createDemoSeedData } from './demoSeed.js';
import { FirestoreRepositoryAdapter } from './firestoreRepository.js';
import { SupabaseRepositoryAdapter } from './supabaseRepository.js';
import type { DbDriver } from '../config.js';

export { FirestoreRepositoryAdapter, SupabaseRepositoryAdapter };

export interface TraceRepository {
  getReports(): Promise<ItemReport[]>;
  getReportById(id: string): Promise<ItemReport | null>;
  createReport(report: ItemReport): Promise<ItemReport>;
  updateReport(id: string, patch: Partial<ItemReport>): Promise<ItemReport | null>;
  getMatches(): Promise<CandidateMatch[]>;
  getMatchById(id: string): Promise<CandidateMatch | null>;
  upsertMatches(matches: CandidateMatch[]): Promise<void>;
  updateMatch(id: string, patch: Partial<CandidateMatch>): Promise<CandidateMatch | null>;
  getClaims(): Promise<OwnershipClaim[]>;
  getClaimById(id: string): Promise<OwnershipClaim | null>;
  createClaim(claim: OwnershipClaim): Promise<OwnershipClaim>;
  updateClaim(id: string, patch: Partial<OwnershipClaim>): Promise<OwnershipClaim | null>;
  getNotifications(): Promise<NotificationItem[]>;
  createNotification(notification: NotificationItem): Promise<NotificationItem>;
  markNotificationRead(id: string): Promise<NotificationItem | null>;
  markAllNotificationsRead(): Promise<void>;
  getDashboardStats(): Promise<DashboardStats>;
  resetDemoData(): Promise<StoreSnapshot>;
  getAdminCredentialHash(): Promise<string | null>;
  setAdminCredentialHashIfUnset(hash: string): Promise<boolean>;
  close?(): Promise<void>;
}

/**
 * File-backed JSON repository for zero-config MVP execution.
 * Mirrors Firestore collections (`reports`, `matches`, `claims`, `notifications`).
 */
export class JsonFileRepository implements TraceRepository {
  private readonly filePath: string;
  private writeQueue: Promise<void> = Promise.resolve();
  private state: StoreSnapshot;

  constructor(dataDir: string) {
    fs.mkdirSync(path.resolve(dataDir), { recursive: true });
    this.filePath = path.join(path.resolve(dataDir), 'trace-store.json');
    this.state = this.loadOrSeed();
  }

  private loadOrSeed(): StoreSnapshot {
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as StoreSnapshot;
        if (
          Array.isArray(parsed.reports) &&
          Array.isArray(parsed.matches) &&
          Array.isArray(parsed.claims) &&
          Array.isArray(parsed.notifications)
        ) {
          return parsed;
        }
      } catch {
        // Fall through to re-seed if file is corrupted
      }
    }
    const seeded = createDemoSeedData();
    fs.writeFileSync(this.filePath, JSON.stringify(seeded, null, 2), 'utf-8');
    return seeded;
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.state, null, 2);
    this.writeQueue = this.writeQueue.then(() =>
      fs.promises.writeFile(this.filePath, snapshot, 'utf-8')
    );
    return this.writeQueue;
  }

  async getReports(): Promise<ItemReport[]> {
    return [...this.state.reports].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getReportById(id: string): Promise<ItemReport | null> {
    return this.state.reports.find((r) => r.id === id) ?? null;
  }

  async createReport(report: ItemReport): Promise<ItemReport> {
    this.state.reports.unshift(report);
    await this.persist();
    return report;
  }

  async updateReport(id: string, patch: Partial<ItemReport>): Promise<ItemReport | null> {
    const idx = this.state.reports.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    this.state.reports[idx] = {
      ...this.state.reports[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.persist();
    return this.state.reports[idx];
  }

  async getMatches(): Promise<CandidateMatch[]> {
    return [...this.state.matches].sort((a, b) => b.similarityIndex - a.similarityIndex);
  }

  async getMatchById(id: string): Promise<CandidateMatch | null> {
    return this.state.matches.find((m) => m.id === id) ?? null;
  }

  async upsertMatches(incoming: CandidateMatch[]): Promise<void> {
    for (const candidate of incoming) {
      const existingIdx = this.state.matches.findIndex(
        (m) =>
          m.lostReportId === candidate.lostReportId &&
          m.foundReportId === candidate.foundReportId
      );
      if (existingIdx >= 0) {
        const existing = this.state.matches[existingIdx];
        // Preserve claim/approval status if already progressed
        const preservedStatus =
          existing.status !== 'candidate' ? existing.status : candidate.status;
        this.state.matches[existingIdx] = {
          ...existing,
          ...candidate,
          id: existing.id,
          status: preservedStatus,
          updatedAt: new Date().toISOString(),
        };
      } else {
        this.state.matches.unshift(candidate);
      }
    }
    await this.persist();
  }

  async updateMatch(id: string, patch: Partial<CandidateMatch>): Promise<CandidateMatch | null> {
    const idx = this.state.matches.findIndex((m) => m.id === id);
    if (idx === -1) return null;
    this.state.matches[idx] = {
      ...this.state.matches[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.persist();
    return this.state.matches[idx];
  }

  async getClaims(): Promise<OwnershipClaim[]> {
    return [...this.state.claims].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getClaimById(id: string): Promise<OwnershipClaim | null> {
    return this.state.claims.find((c) => c.id === id) ?? null;
  }

  async createClaim(claim: OwnershipClaim): Promise<OwnershipClaim> {
    this.state.claims.unshift(claim);
    await this.persist();
    return claim;
  }

  async updateClaim(id: string, patch: Partial<OwnershipClaim>): Promise<OwnershipClaim | null> {
    const idx = this.state.claims.findIndex((c) => c.id === id);
    if (idx === -1) return null;
    this.state.claims[idx] = {
      ...this.state.claims[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.persist();
    return this.state.claims[idx];
  }

  async getNotifications(): Promise<NotificationItem[]> {
    return [...this.state.notifications].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createNotification(notification: NotificationItem): Promise<NotificationItem> {
    this.state.notifications.unshift(notification);
    await this.persist();
    return notification;
  }

  async markNotificationRead(id: string): Promise<NotificationItem | null> {
    const idx = this.state.notifications.findIndex((n) => n.id === id);
    if (idx === -1) return null;
    this.state.notifications[idx] = { ...this.state.notifications[idx], read: true };
    await this.persist();
    return this.state.notifications[idx];
  }

  async markAllNotificationsRead(): Promise<void> {
    this.state.notifications = this.state.notifications.map((n) => ({ ...n, read: true }));
    await this.persist();
  }

  async getDashboardStats(): Promise<DashboardStats> {
    const reports = this.state.reports;
    const matches = this.state.matches;
    const claims = this.state.claims;
    return {
      totalReports: reports.length,
      lostCount: reports.filter((r) => r.type === 'lost').length,
      foundCount: reports.filter((r) => r.type === 'found').length,
      potentialMatchesCount: matches.filter(
        (m) => m.status === 'candidate' || m.status === 'claim_submitted'
      ).length,
      pendingClaimsCount: claims.filter((c) => c.status === 'pending_review').length,
      recoveredCount: reports.filter((r) => r.status === 'recovered' && r.type === 'lost').length,
      demoRecordsCount: reports.filter((r) => r.isDemo).length,
    };
  }

  async resetDemoData(): Promise<StoreSnapshot> {
    const preservedHash = this.state.adminCredentialHash;
    this.state = {
      ...createDemoSeedData(),
      ...(preservedHash ? { adminCredentialHash: preservedHash } : {}),
    };
    await this.persist();
    return this.state;
  }

  async getAdminCredentialHash(): Promise<string | null> {
    return this.state.adminCredentialHash ?? null;
  }

  async setAdminCredentialHashIfUnset(hash: string): Promise<boolean> {
    if (this.state.adminCredentialHash) {
      return false;
    }
    this.state.adminCredentialHash = hash;
    await this.persist();
    return true;
  }
}

export interface CreateRepositoryOptions {
  firestoreProjectId?: string;
  supabaseDbUrl?: string;
  supabaseDbSsl?: 'require' | 'disable';
  supabaseDbCaCert?: string;
}

export function createRepository(
  driver: DbDriver,
  dataDir: string,
  optionsOrProjectId?: string | CreateRepositoryOptions
): TraceRepository {
  const options: CreateRepositoryOptions =
    typeof optionsOrProjectId === 'string'
      ? { firestoreProjectId: optionsOrProjectId }
      : (optionsOrProjectId ?? {});

  if (driver === 'supabase') {
    return new SupabaseRepositoryAdapter({
      connectionString: options.supabaseDbUrl,
      sslMode: options.supabaseDbSsl,
      caCert: options.supabaseDbCaCert,
    });
  }
  if (driver === 'firestore') {
    return new FirestoreRepositoryAdapter(options.firestoreProjectId);
  }
  return new JsonFileRepository(dataDir);
}
