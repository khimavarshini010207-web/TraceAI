import { Firestore, WriteBatch } from '@google-cloud/firestore';
import {
  CandidateMatch,
  DashboardStats,
  ItemReport,
  NotificationItem,
  OwnershipClaim,
  StoreSnapshot,
} from '../../src/shared/types.js';
import { createDemoSeedData } from './demoSeed.js';
import type { TraceRepository } from './repository.js';

const COLLECTIONS = {
  reports: 'reports',
  matches: 'matches',
  claims: 'claims',
  notifications: 'notifications',
  systemConfig: 'system_config',
} as const;

const COORDINATOR_AUTH_DOC_ID = 'coordinator_auth';
const MAX_BATCH_OPS = 450;

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry !== undefined) {
        cleaned[key] = stripUndefined(entry);
      }
    }
    return cleaned as T;
  }
  return value;
}

/**
 * Google Cloud Firestore implementation of TraceRepository.
 * Collection structure: `reports`, `matches`, `claims`, `notifications`,
 * plus `system_config/coordinator_auth` for preview coordinator passcode state.
 */
export class FirestoreRepositoryAdapter implements TraceRepository {
  private db: Firestore | null = null;

  constructor(
    private readonly projectId?: string,
    injectedDb?: Firestore
  ) {
    if (injectedDb) {
      this.db = injectedDb;
    }
  }

  private getDb(): Firestore {
    if (!this.db) {
      this.db = new Firestore({
        ...(this.projectId ? { projectId: this.projectId } : {}),
        ignoreUndefinedProperties: true,
      });
    }
    return this.db;
  }

  private async commitInChunks(
    operations: Array<(batch: WriteBatch) => void>
  ): Promise<void> {
    if (operations.length === 0) return;
    const db = this.getDb();
    for (let i = 0; i < operations.length; i += MAX_BATCH_OPS) {
      const batch = db.batch();
      const slice = operations.slice(i, i + MAX_BATCH_OPS);
      for (const op of slice) {
        op(batch);
      }
      await batch.commit();
    }
  }

  async getReports(): Promise<ItemReport[]> {
    const snap = await this.getDb()
      .collection(COLLECTIONS.reports)
      .orderBy('createdAt', 'desc')
      .get();
    const reports = snap.docs.map((doc) => doc.data() as ItemReport);
    return reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getReportById(id: string): Promise<ItemReport | null> {
    const snap = await this.getDb().collection(COLLECTIONS.reports).doc(id).get();
    if (!snap.exists) return null;
    return snap.data() as ItemReport;
  }

  async createReport(report: ItemReport): Promise<ItemReport> {
    const sanitized = stripUndefined(report);
    await this.getDb().collection(COLLECTIONS.reports).doc(report.id).set(sanitized);
    return report;
  }

  async updateReport(id: string, patch: Partial<ItemReport>): Promise<ItemReport | null> {
    const db = this.getDb();
    const ref = db.collection(COLLECTIONS.reports).doc(id);
    const cleanedPatch = stripUndefined(patch);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const current = snap.data() as ItemReport;
      const updated: ItemReport = {
        ...current,
        ...cleanedPatch,
        id: current.id,
        updatedAt: new Date().toISOString(),
      };
      tx.set(ref, stripUndefined(updated));
      return updated;
    });
  }

  async getMatches(): Promise<CandidateMatch[]> {
    const snap = await this.getDb()
      .collection(COLLECTIONS.matches)
      .orderBy('similarityIndex', 'desc')
      .get();
    const matches = snap.docs.map((doc) => doc.data() as CandidateMatch);
    return matches.sort((a, b) => b.similarityIndex - a.similarityIndex);
  }

  async getMatchById(id: string): Promise<CandidateMatch | null> {
    const snap = await this.getDb().collection(COLLECTIONS.matches).doc(id).get();
    if (!snap.exists) return null;
    return snap.data() as CandidateMatch;
  }

  async upsertMatches(incoming: CandidateMatch[]): Promise<void> {
    if (incoming.length === 0) return;

    const db = this.getDb();
    const matchesCol = db.collection(COLLECTIONS.matches);

    // Query existing matches per unique lostReportId using a single-field filter (no composite index needed)
    const uniqueLostIds = Array.from(new Set(incoming.map((m) => m.lostReportId)));
    const existingByPair = new Map<string, CandidateMatch>();

    await Promise.all(
      uniqueLostIds.map(async (lostId) => {
        const snap = await matchesCol.where('lostReportId', '==', lostId).get();
        for (const doc of snap.docs) {
          const data = doc.data() as CandidateMatch;
          existingByPair.set(`${data.lostReportId}::${data.foundReportId}`, data);
        }
      })
    );

    const operations: Array<(batch: WriteBatch) => void> = [];
    for (const candidate of incoming) {
      const pairKey = `${candidate.lostReportId}::${candidate.foundReportId}`;
      const existing = existingByPair.get(pairKey);
      if (existing) {
        // Preserve claim/approval status if already progressed beyond candidate
        const preservedStatus =
          existing.status !== 'candidate' ? existing.status : candidate.status;
        const merged: CandidateMatch = {
          ...existing,
          ...stripUndefined(candidate),
          id: existing.id,
          createdAt: existing.createdAt,
          status: preservedStatus,
          updatedAt: new Date().toISOString(),
        };
        existingByPair.set(pairKey, merged);
        operations.push((batch) => batch.set(matchesCol.doc(existing.id), stripUndefined(merged)));
      } else {
        const cleanCandidate = stripUndefined(candidate);
        existingByPair.set(pairKey, cleanCandidate);
        operations.push((batch) => batch.set(matchesCol.doc(cleanCandidate.id), cleanCandidate));
      }
    }

    await this.commitInChunks(operations);
  }

  async updateMatch(id: string, patch: Partial<CandidateMatch>): Promise<CandidateMatch | null> {
    const db = this.getDb();
    const ref = db.collection(COLLECTIONS.matches).doc(id);
    const cleanedPatch = stripUndefined(patch);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const current = snap.data() as CandidateMatch;
      const updated: CandidateMatch = {
        ...current,
        ...cleanedPatch,
        id: current.id,
        updatedAt: new Date().toISOString(),
      };
      tx.set(ref, stripUndefined(updated));
      return updated;
    });
  }

  async getClaims(): Promise<OwnershipClaim[]> {
    const snap = await this.getDb()
      .collection(COLLECTIONS.claims)
      .orderBy('createdAt', 'desc')
      .get();
    const claims = snap.docs.map((doc) => doc.data() as OwnershipClaim);
    return claims.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getClaimById(id: string): Promise<OwnershipClaim | null> {
    const snap = await this.getDb().collection(COLLECTIONS.claims).doc(id).get();
    if (!snap.exists) return null;
    return snap.data() as OwnershipClaim;
  }

  async createClaim(claim: OwnershipClaim): Promise<OwnershipClaim> {
    const sanitized = stripUndefined(claim);
    await this.getDb().collection(COLLECTIONS.claims).doc(claim.id).set(sanitized);
    return claim;
  }

  async updateClaim(id: string, patch: Partial<OwnershipClaim>): Promise<OwnershipClaim | null> {
    const db = this.getDb();
    const ref = db.collection(COLLECTIONS.claims).doc(id);
    const cleanedPatch = stripUndefined(patch);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const current = snap.data() as OwnershipClaim;
      const updated: OwnershipClaim = {
        ...current,
        ...cleanedPatch,
        id: current.id,
        updatedAt: new Date().toISOString(),
      };
      tx.set(ref, stripUndefined(updated));
      return updated;
    });
  }

  async getNotifications(): Promise<NotificationItem[]> {
    const snap = await this.getDb()
      .collection(COLLECTIONS.notifications)
      .orderBy('createdAt', 'desc')
      .get();
    const notifications = snap.docs.map((doc) => doc.data() as NotificationItem);
    return notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createNotification(notification: NotificationItem): Promise<NotificationItem> {
    const sanitized = stripUndefined(notification);
    await this.getDb().collection(COLLECTIONS.notifications).doc(notification.id).set(sanitized);
    return notification;
  }

  async markNotificationRead(id: string): Promise<NotificationItem | null> {
    const db = this.getDb();
    const ref = db.collection(COLLECTIONS.notifications).doc(id);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const current = snap.data() as NotificationItem;
      const updated: NotificationItem = { ...current, read: true };
      tx.set(ref, stripUndefined(updated));
      return updated;
    });
  }

  async markAllNotificationsRead(): Promise<void> {
    const db = this.getDb();
    const snap = await db
      .collection(COLLECTIONS.notifications)
      .where('read', '==', false)
      .get();
    if (snap.empty) return;

    const operations = snap.docs.map((doc) => (batch: WriteBatch) => {
      batch.update(doc.ref, { read: true });
    });
    await this.commitInChunks(operations);
  }

  async getDashboardStats(): Promise<DashboardStats> {
    const [reports, matches, claims] = await Promise.all([
      this.getReports(),
      this.getMatches(),
      this.getClaims(),
    ]);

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
    const db = this.getDb();
    const collectionsToReset = [
      COLLECTIONS.reports,
      COLLECTIONS.matches,
      COLLECTIONS.claims,
      COLLECTIONS.notifications,
    ] as const;

    const deleteOps: Array<(batch: WriteBatch) => void> = [];
    for (const colName of collectionsToReset) {
      const snap = await db.collection(colName).get();
      for (const doc of snap.docs) {
        deleteOps.push((batch) => batch.delete(doc.ref));
      }
    }
    await this.commitInChunks(deleteOps);

    const seeded = createDemoSeedData();
    const writeOps: Array<(batch: WriteBatch) => void> = [];
    for (const r of seeded.reports) {
      writeOps.push((batch) =>
        batch.set(db.collection(COLLECTIONS.reports).doc(r.id), stripUndefined(r))
      );
    }
    for (const m of seeded.matches) {
      writeOps.push((batch) =>
        batch.set(db.collection(COLLECTIONS.matches).doc(m.id), stripUndefined(m))
      );
    }
    for (const c of seeded.claims) {
      writeOps.push((batch) =>
        batch.set(db.collection(COLLECTIONS.claims).doc(c.id), stripUndefined(c))
      );
    }
    for (const n of seeded.notifications) {
      writeOps.push((batch) =>
        batch.set(db.collection(COLLECTIONS.notifications).doc(n.id), stripUndefined(n))
      );
    }
    await this.commitInChunks(writeOps);

    const preservedHash = await this.getAdminCredentialHash();
    return {
      ...seeded,
      ...(preservedHash ? { adminCredentialHash: preservedHash } : {}),
    };
  }

  async getAdminCredentialHash(): Promise<string | null> {
    const snap = await this.getDb()
      .collection(COLLECTIONS.systemConfig)
      .doc(COORDINATOR_AUTH_DOC_ID)
      .get();
    if (!snap.exists) return null;
    const data = snap.data() as { adminCredentialHash?: string } | undefined;
    return typeof data?.adminCredentialHash === 'string' && data.adminCredentialHash.length > 0
      ? data.adminCredentialHash
      : null;
  }

  async setAdminCredentialHashIfUnset(hash: string): Promise<boolean> {
    const db = this.getDb();
    const ref = db.collection(COLLECTIONS.systemConfig).doc(COORDINATOR_AUTH_DOC_ID);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists
        ? (snap.data() as { adminCredentialHash?: string } | undefined)
        : undefined;
      if (data?.adminCredentialHash) {
        return false;
      }
      tx.set(ref, {
        adminCredentialHash: hash,
        updatedAt: new Date().toISOString(),
      });
      return true;
    });
  }
}
