import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import type { Firestore } from '@google-cloud/firestore';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { createRepository, FirestoreRepositoryAdapter } from '../server/storage/repository.js';
import { CandidateMatch, ItemReport, OwnershipClaim } from '../src/shared/types.js';

type RecordData = Record<string, unknown>;

function cloneData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Lightweight in-memory Firestore-compatible fake for deterministic repository unit/API tests.
 * Rejects `undefined` values like real Firestore when `ignoreUndefinedProperties` is off.
 */
function assertNoUndefined(val: unknown, path = ''): void {
  if (val === undefined) {
    throw new Error(`Cannot use "undefined" as a Firestore value at ${path || 'root'}`);
  }
  if (Array.isArray(val)) {
    val.forEach((item, idx) => assertNoUndefined(item, `${path}[${idx}]`));
    return;
  }
  if (val !== null && typeof val === 'object') {
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      assertNoUndefined(v, path ? `${path}.${k}` : k);
    }
  }
}

function createFakeFirestore(): Firestore {
  const store = new Map<string, Map<string, RecordData>>();

  const getColMap = (name: string): Map<string, RecordData> => {
    let col = store.get(name);
    if (!col) {
      col = new Map();
      store.set(name, col);
    }
    return col;
  };

  const makeDocRef = (colName: string, id: string) => ({
    id,
    colName,
    async get() {
      const data = getColMap(colName).get(id);
      return {
        id,
        exists: Boolean(data),
        ref: makeDocRef(colName, id),
        data: () => (data ? cloneData(data) : undefined),
      };
    },
    async set(data: RecordData) {
      assertNoUndefined(data);
      getColMap(colName).set(id, cloneData(data));
    },
    async update(patch: RecordData) {
      assertNoUndefined(patch);
      const existing = getColMap(colName).get(id);
      if (!existing) throw new Error(`Document ${colName}/${id} does not exist`);
      getColMap(colName).set(id, { ...existing, ...cloneData(patch) });
    },
    async delete() {
      getColMap(colName).delete(id);
    },
  });

  const makeQuery = (
    colName: string,
    filters: Array<{ field: string; value: unknown }> = [],
    order?: { field: string; dir: 'asc' | 'desc' }
  ) => ({
    where(field: string, _op: string, value: unknown) {
      return makeQuery(colName, [...filters, { field, value }], order);
    },
    orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
      return makeQuery(colName, filters, { field, dir });
    },
    async get() {
      const col = getColMap(colName);
      let entries = Array.from(col.entries()).filter(([, data]) =>
        filters.every((f) => data[f.field] === f.value)
      );
      if (order) {
        entries.sort(([, a], [, b]) => {
          const av = a[order.field];
          const bv = b[order.field];
          const cmp =
            typeof av === 'number' && typeof bv === 'number'
              ? av - bv
              : String(av ?? '').localeCompare(String(bv ?? ''));
          return order.dir === 'desc' ? -cmp : cmp;
        });
      }
      const docs = entries.map(([docId, data]) => ({
        id: docId,
        exists: true,
        ref: makeDocRef(colName, docId),
        data: () => cloneData(data),
      }));
      return { empty: docs.length === 0, docs };
    },
  });

  const fake = {
    collection(name: string) {
      return {
        doc(id: string) {
          return makeDocRef(name, id);
        },
        where(field: string, op: string, value: unknown) {
          return makeQuery(name, [{ field, value }]);
        },
        orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
          return makeQuery(name, [], { field, dir });
        },
        async get() {
          return makeQuery(name).get();
        },
      };
    },
    batch() {
      const ops: Array<() => Promise<void>> = [];
      return {
        set(ref: ReturnType<typeof makeDocRef>, data: RecordData) {
          assertNoUndefined(data);
          ops.push(() => ref.set(data));
        },
        update(ref: ReturnType<typeof makeDocRef>, patch: RecordData) {
          assertNoUndefined(patch);
          ops.push(() => ref.update(patch));
        },
        delete(ref: ReturnType<typeof makeDocRef>) {
          ops.push(() => ref.delete());
        },
        async commit() {
          for (const op of ops) {
            await op();
          }
        },
      };
    },
    async runTransaction<T>(
      fn: (tx: {
        get: (ref: ReturnType<typeof makeDocRef>) => ReturnType<ReturnType<typeof makeDocRef>['get']>;
        set: (ref: ReturnType<typeof makeDocRef>, data: RecordData) => void;
      }) => Promise<T>
    ): Promise<T> {
      const writes: Array<() => Promise<void>> = [];
      const tx = {
        get: (ref: ReturnType<typeof makeDocRef>) => ref.get(),
        set: (ref: ReturnType<typeof makeDocRef>, data: RecordData) => {
          assertNoUndefined(data);
          writes.push(() => ref.set(data));
        },
      };
      const result = await fn(tx);
      for (const w of writes) {
        await w();
      }
      return result;
    },
  };

  return fake as unknown as Firestore;
}

describe('TRACE AI — FirestoreRepositoryAdapter', () => {
  it('instantiates FirestoreRepositoryAdapter when dbDriver is firestore', () => {
    const repo = createRepository('firestore', '/tmp/unused', 'demo-gcp-project');
    assert.ok(repo instanceof FirestoreRepositoryAdapter);
  });

  it('persists reports, matches, claims, notifications, stats, and admin hash without undefined leaks', async () => {
    const adapter = new FirestoreRepositoryAdapter('test-project', createFakeFirestore());

    // Reports CRUD + undefined stripping
    const rLost: ItemReport = {
      id: 'rep-lost-fs-1',
      type: 'lost',
      itemName: 'Silver Laptop',
      description: 'Silver 14-inch laptop left in lecture hall',
      category: 'Electronics',
      location: 'Hall A',
      locationZone: 'North Campus',
      eventDate: '2026-12-09',
      imageUrl: null,
      visionAnalysis: null,
      status: 'open',
      privateContact: { name: 'Sam', email: 'sam@uni.edu', phone: undefined },
      privateVerificationNotes: undefined,
      isDemo: false,
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
    };
    const rFound: ItemReport = {
      ...rLost,
      id: 'rep-found-fs-2',
      type: 'found',
      itemName: 'Found Silver Laptop',
      createdAt: '2026-12-09T12:00:00.000Z',
      updatedAt: '2026-12-09T12:00:00.000Z',
    };

    await adapter.createReport(rLost);
    await adapter.createReport(rFound);

    const reports = await adapter.getReports();
    assert.equal(reports.length, 2);
    assert.equal(reports[0].id, 'rep-found-fs-2'); // newest first

    const updated = await adapter.updateReport('rep-lost-fs-1', { status: 'matched' });
    assert.equal(updated?.status, 'matched');
    assert.equal(await adapter.updateReport('non-existent', { status: 'matched' }), null);

    // Matches upsert preserves progressed status & existing id
    const match1: CandidateMatch = {
      id: 'match-fs-1',
      lostReportId: rLost.id,
      foundReportId: rFound.id,
      similarityIndex: 88,
      scoreBreakdown: {
        visualCharacteristics: 85,
        semanticDescription: 90,
        categoryAlignment: 100,
        locationProximity: 90,
        temporalProximity: 80,
      },
      reasons: ['Same lecture hall and electronics category'],
      uncertainties: ['No photo uploaded'],
      agentSummary: 'Strong contextual candidate',
      status: 'candidate',
      isDemo: false,
      createdAt: '2026-12-09T12:05:00.000Z',
      updatedAt: '2026-12-09T12:05:00.000Z',
    };
    await adapter.upsertMatches([match1]);
    await adapter.updateMatch('match-fs-1', { status: 'claim_submitted' });

    // Re-upserting same pair with status 'candidate' must preserve 'claim_submitted' and 'match-fs-1'
    await adapter.upsertMatches([
      { ...match1, id: 'match-fs-new-id', similarityIndex: 92, status: 'candidate' },
    ]);
    const matches = await adapter.getMatches();
    assert.equal(matches.length, 1);
    assert.equal(matches[0].id, 'match-fs-1');
    assert.equal(matches[0].status, 'claim_submitted');
    assert.equal(matches[0].similarityIndex, 92);

    // Claims + null aiError patch
    const claim: OwnershipClaim = {
      id: 'claim-fs-1',
      matchId: 'match-fs-1',
      lostReportId: rLost.id,
      foundReportId: rFound.id,
      claimantName: 'Sam',
      claimantEmail: 'sam@uni.edu',
      privateEvidence: 'Sticker of a compass under the trackpad corner',
      aiVerificationMemo: null,
      aiError: 'Temporary error',
      status: 'pending_review',
      isDemo: false,
      createdAt: '2026-12-09T13:00:00.000Z',
      updatedAt: '2026-12-09T13:00:00.000Z',
    };
    await adapter.createClaim(claim);
    const updatedClaim = await adapter.updateClaim(claim.id, { aiError: null });
    assert.equal(updatedClaim?.aiError, null);

    // Notifications + mark all read
    await adapter.createNotification({
      id: 'notif-fs-1',
      type: 'claim_submitted',
      title: 'Claim submitted',
      message: 'Pending coordinator review',
      investigationStatus: 'Pending Human Review',
      read: false,
      isDemo: false,
      createdAt: '2026-12-09T13:01:00.000Z',
    });
    await adapter.markAllNotificationsRead();
    const notifs = await adapter.getNotifications();
    assert.equal(notifs[0].read, true);

    // Dashboard stats
    const stats = await adapter.getDashboardStats();
    assert.equal(stats.totalReports, 2);
    assert.equal(stats.lostCount, 1);
    assert.equal(stats.foundCount, 1);
    assert.equal(stats.potentialMatchesCount, 1);
    assert.equal(stats.pendingClaimsCount, 1);

    // Atomic admin credential hash + resetDemoData preserves hash
    assert.equal(await adapter.getAdminCredentialHash(), null);
    assert.equal(await adapter.setAdminCredentialHashIfUnset('hash-v1'), true);
    assert.equal(await adapter.setAdminCredentialHashIfUnset('hash-v2'), false);
    assert.equal(await adapter.getAdminCredentialHash(), 'hash-v1');

    const snapshot = await adapter.resetDemoData();
    assert.ok(snapshot.reports.length >= 6);
    assert.equal(snapshot.adminCredentialHash, 'hash-v1');
    assert.equal(await adapter.getAdminCredentialHash(), 'hash-v1');
  });

  it('works end-to-end behind createApp in Firestore mode', async () => {
    const adapter = new FirestoreRepositoryAdapter('test-project', createFakeFirestore());
    await adapter.resetDemoData();

    const config = loadConfig({
      NODE_ENV: 'production',
      DB_DRIVER: 'firestore',
      FIRESTORE_PROJECT_ID: 'test-project',
      STORAGE_DRIVER: 'local',
      ADMIN_PASSCODE: 'coord-prod-pass-99',
    });

    const app = createApp({ config, repository: adapter });
    let srv!: http.Server;
    let baseUrl = '';
    await new Promise<void>((resolve) => {
      srv = app.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    try {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      const health = (await healthRes.json()) as { dbDriver: string; demoMode: boolean };
      assert.equal(health.dbDriver, 'firestore');
      assert.equal(health.demoMode, false);

      const reportsRes = await fetch(`${baseUrl}/api/reports`);
      assert.equal(reportsRes.status, 200);
      const reportsBody = (await reportsRes.json()) as { reports: unknown[] };
      assert.ok(reportsBody.reports.length > 0);

      const unauthAdmin = await fetch(`${baseUrl}/api/admin/overview`);
      assert.equal(unauthAdmin.status, 401);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
