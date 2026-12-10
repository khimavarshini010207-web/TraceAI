import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { QueryResult, QueryResultRow } from 'pg';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import {
  createRepository,
  SupabaseRepositoryAdapter,
} from '../server/storage/repository.js';
import type { SqlClient, SqlPool } from '../server/storage/supabaseRepository.js';
import { CandidateMatch, ItemReport, OwnershipClaim } from '../src/shared/types.js';

interface SqlRow {
  [key: string]: unknown;
}

interface FakePgState {
  reports: Map<string, SqlRow>;
  matches: Map<string, SqlRow>;
  claims: Map<string, SqlRow>;
  notifications: Map<string, SqlRow>;
  system_config: Map<string, SqlRow>;
}

function cloneState(s: FakePgState): FakePgState {
  return {
    reports: new Map(JSON.parse(JSON.stringify(Array.from(s.reports.entries())))),
    matches: new Map(JSON.parse(JSON.stringify(Array.from(s.matches.entries())))),
    claims: new Map(JSON.parse(JSON.stringify(Array.from(s.claims.entries())))),
    notifications: new Map(JSON.parse(JSON.stringify(Array.from(s.notifications.entries())))),
    system_config: new Map(JSON.parse(JSON.stringify(Array.from(s.system_config.entries())))),
  };
}

/**
 * Deterministic in-memory SQL test double implementing `SqlPool` (`query`, `connect`,
 * `BEGIN`, `COMMIT`, `ROLLBACK`, `FOR UPDATE`, `ON CONFLICT`) and recording executed SQL
 * so we can assert parameterized execution and ACID transaction rollback behavior.
 */
function createFakePgPool(options: { failOnSqlMatch?: RegExp } = {}) {
  let committed: FakePgState = {
    reports: new Map(),
    matches: new Map(),
    claims: new Map(),
    notifications: new Map(),
    system_config: new Map(),
  };

  const recordedQueries: Array<{ sql: string; params: unknown[] }> = [];
  const txEvents: string[] = [];

  function executeSql<R extends QueryResultRow = QueryResultRow>(
    state: FakePgState,
    rawSql: string,
    params: unknown[] = []
  ): QueryResult<R> {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    recordedQueries.push({ sql, params });

    if (options.failOnSqlMatch && options.failOnSqlMatch.test(sql)) {
      throw new Error('Simulated SQL failure at postgresql://user:secret@db.example.supabase.co:5432/postgres');
    }

    const ok = (rows: SqlRow[], rowCount = rows.length): QueryResult<R> =>
      ({ rows: rows as R[], rowCount, command: 'OK', oid: 0, fields: [] });

    // Reports
    if (sql.startsWith('SELECT * FROM reports ORDER BY created_at DESC')) {
      const rows = Array.from(state.reports.values()).sort((a, b) =>
        String(b.created_at).localeCompare(String(a.created_at))
      );
      return ok(rows);
    }
    if (sql.startsWith('SELECT * FROM reports WHERE id = $1')) {
      const row = state.reports.get(String(params[0]));
      return ok(row ? [row] : []);
    }
    if (sql.startsWith('INSERT INTO reports')) {
      const row: SqlRow = {
        id: params[0],
        type: params[1],
        item_name: params[2],
        description: params[3],
        category: params[4],
        location: params[5],
        location_zone: params[6],
        event_date: params[7],
        image_url: params[8],
        vision_analysis: params[9] ? JSON.parse(String(params[9])) : null,
        status: params[10],
        private_contact: JSON.parse(String(params[11])),
        private_verification_notes: params[12],
        is_demo: params[13],
        created_at: new Date(String(params[14])),
        updated_at: new Date(String(params[15])),
      };
      state.reports.set(String(row.id), row);
      return ok([row], 1);
    }
    if (sql.startsWith('UPDATE reports SET')) {
      const id = String(params[0]);
      const existing = state.reports.get(id);
      if (!existing) return ok([], 0);
      const updated: SqlRow = {
        ...existing,
        type: params[1],
        item_name: params[2],
        description: params[3],
        category: params[4],
        location: params[5],
        location_zone: params[6],
        event_date: params[7],
        image_url: params[8],
        vision_analysis: params[9] ? JSON.parse(String(params[9])) : null,
        status: params[10],
        private_contact: JSON.parse(String(params[11])),
        private_verification_notes: params[12],
        is_demo: params[13],
        updated_at: new Date(String(params[14])),
      };
      state.reports.set(id, updated);
      return ok([updated], 1);
    }

    // Matches
    if (sql.startsWith('SELECT * FROM matches ORDER BY similarity_index DESC')) {
      const rows = Array.from(state.matches.values()).sort(
        (a, b) => Number(b.similarity_index) - Number(a.similarity_index)
      );
      return ok(rows);
    }
    if (sql.startsWith('SELECT * FROM matches WHERE id = $1')) {
      const row = state.matches.get(String(params[0]));
      return ok(row ? [row] : []);
    }
    if (sql.startsWith('SELECT * FROM matches WHERE lost_report_id = $1 AND found_report_id = $2')) {
      const row = Array.from(state.matches.values()).find(
        (m) => m.lost_report_id === params[0] && m.found_report_id === params[1]
      );
      return ok(row ? [row] : []);
    }
    if (sql.startsWith('INSERT INTO matches')) {
      const pairConflict = Array.from(state.matches.values()).some(
        (m) => m.lost_report_id === params[1] && m.found_report_id === params[2]
      );
      if (pairConflict) throw new Error('duplicate key value violates unique constraint');
      const row: SqlRow = {
        id: params[0],
        lost_report_id: params[1],
        found_report_id: params[2],
        similarity_index: params[3],
        score_breakdown: JSON.parse(String(params[4])),
        reasons: JSON.parse(String(params[5])),
        uncertainties: JSON.parse(String(params[6])),
        agent_summary: params[7],
        status: params[8],
        is_demo: params[9],
        created_at: new Date(String(params[10])),
        updated_at: new Date(String(params[11])),
      };
      state.matches.set(String(row.id), row);
      return ok([row], 1);
    }
    if (sql.startsWith('UPDATE matches SET similarity_index = $2')) {
      const id = String(params[0]);
      const existing = state.matches.get(id);
      if (!existing) return ok([], 0);
      const updated: SqlRow = {
        ...existing,
        similarity_index: params[1],
        score_breakdown: JSON.parse(String(params[2])),
        reasons: JSON.parse(String(params[3])),
        uncertainties: JSON.parse(String(params[4])),
        agent_summary: params[5],
        status: params[6],
        is_demo: params[7],
        updated_at: new Date(String(params[8])),
      };
      state.matches.set(id, updated);
      return ok([updated], 1);
    }

    // Claims
    if (sql.startsWith('SELECT * FROM claims ORDER BY created_at DESC')) {
      const rows = Array.from(state.claims.values()).sort((a, b) =>
        String(b.created_at).localeCompare(String(a.created_at))
      );
      return ok(rows);
    }
    if (sql.startsWith('SELECT * FROM claims WHERE id = $1')) {
      const row = state.claims.get(String(params[0]));
      return ok(row ? [row] : []);
    }
    if (sql.startsWith('INSERT INTO claims')) {
      const row: SqlRow = {
        id: params[0],
        match_id: params[1],
        lost_report_id: params[2],
        found_report_id: params[3],
        claimant_name: params[4],
        claimant_email: params[5],
        claimant_phone: params[6],
        private_evidence: params[7],
        serial_or_unique_id: params[8],
        ai_verification_memo: params[9] ? JSON.parse(String(params[9])) : null,
        ai_error: params[10],
        status: params[11],
        reviewer_notes: params[12],
        reviewed_at: params[13] ? new Date(String(params[13])) : null,
        is_demo: params[14],
        created_at: new Date(String(params[15])),
        updated_at: new Date(String(params[16])),
      };
      state.claims.set(String(row.id), row);
      return ok([row], 1);
    }
    if (sql.startsWith('UPDATE claims SET')) {
      const id = String(params[0]);
      const existing = state.claims.get(id);
      if (!existing) return ok([], 0);
      const updated: SqlRow = {
        ...existing,
        claimant_name: params[1],
        claimant_email: params[2],
        claimant_phone: params[3],
        private_evidence: params[4],
        serial_or_unique_id: params[5],
        ai_verification_memo: params[6] ? JSON.parse(String(params[6])) : null,
        ai_error: params[7],
        status: params[8],
        reviewer_notes: params[9],
        reviewed_at: params[10] ? new Date(String(params[10])) : null,
        is_demo: params[11],
        updated_at: new Date(String(params[12])),
      };
      state.claims.set(id, updated);
      return ok([updated], 1);
    }

    // Notifications
    if (sql.startsWith('SELECT * FROM notifications ORDER BY created_at DESC')) {
      const rows = Array.from(state.notifications.values()).sort((a, b) =>
        String(b.created_at).localeCompare(String(a.created_at))
      );
      return ok(rows);
    }
    if (sql.startsWith('INSERT INTO notifications')) {
      const row: SqlRow = {
        id: params[0],
        type: params[1],
        title: params[2],
        message: params[3],
        investigation_status: params[4],
        report_id: params[5],
        match_id: params[6],
        claim_id: params[7],
        read: params[8],
        is_demo: params[9],
        created_at: new Date(String(params[10])),
      };
      state.notifications.set(String(row.id), row);
      return ok([row], 1);
    }
    if (sql.startsWith('UPDATE notifications SET read = TRUE WHERE id = $1')) {
      const existing = state.notifications.get(String(params[0]));
      if (!existing) return ok([], 0);
      const updated = { ...existing, read: true };
      state.notifications.set(String(params[0]), updated);
      return ok([updated], 1);
    }
    if (sql.startsWith('UPDATE notifications SET read = TRUE WHERE read = FALSE')) {
      let count = 0;
      for (const [k, v] of state.notifications.entries()) {
        if (!v.read) {
          state.notifications.set(k, { ...v, read: true });
          count += 1;
        }
      }
      return ok([], count);
    }

    // Dashboard stats aggregate
    if (sql.includes('AS total_reports')) {
      const reports = Array.from(state.reports.values());
      const matches = Array.from(state.matches.values());
      const claims = Array.from(state.claims.values());
      return ok([
        {
          total_reports: reports.length,
          lost_count: reports.filter((r) => r.type === 'lost').length,
          found_count: reports.filter((r) => r.type === 'found').length,
          potential_matches_count: matches.filter(
            (m) => m.status === 'candidate' || m.status === 'claim_submitted'
          ).length,
          pending_claims_count: claims.filter((c) => c.status === 'pending_review').length,
          recovered_count: reports.filter((r) => r.status === 'recovered' && r.type === 'lost')
            .length,
          demo_records_count: reports.filter((r) => Boolean(r.is_demo)).length,
        },
      ]);
    }

    // Reset deletes
    if (sql === 'DELETE FROM notifications') {
      state.notifications.clear();
      return ok([], 0);
    }
    if (sql === 'DELETE FROM claims') {
      state.claims.clear();
      return ok([], 0);
    }
    if (sql === 'DELETE FROM matches') {
      state.matches.clear();
      return ok([], 0);
    }
    if (sql === 'DELETE FROM reports') {
      state.reports.clear();
      return ok([], 0);
    }

    // system_config
    if (sql.startsWith('SELECT value FROM system_config WHERE key = $1')) {
      const row = state.system_config.get(String(params[0]));
      return ok(row ? [{ value: row.value }] : []);
    }
    if (sql.startsWith('INSERT INTO system_config')) {
      const key = String(params[0]);
      if (state.system_config.has(key)) {
        return ok([], 0);
      }
      const row = { key, value: params[1], updated_at: new Date() };
      state.system_config.set(key, row);
      return ok([{ key }], 1);
    }

    // Connectivity & RLS inspection queries
    if (sql.startsWith('SELECT current_database()')) {
      return ok([
        {
          database_name: 'postgres',
          user_name: 'postgres',
          pg_version: 'PostgreSQL 15.8 on x86_64-pc-linux-gnu',
        },
      ]);
    }
    if (sql.includes('FROM pg_class c')) {
      const requested = Array.isArray(params[0]) ? (params[0] as string[]) : [];
      return ok(
        requested.map((name) => ({
          table_name: name,
          rls_enabled: true,
        }))
      );
    }

    throw new Error(`Unhandled SQL in fake pool: ${sql}`);
  }

  const pool: SqlPool = {
    async query<R extends QueryResultRow = QueryResultRow>(
      text: string,
      values: unknown[] = []
    ): Promise<QueryResult<R>> {
      return executeSql<R>(committed, text, values);
    },
    async connect(): Promise<SqlClient> {
      let working: FakePgState | null = null;
      return {
        async query<R extends QueryResultRow = QueryResultRow>(
          text: string,
          values: unknown[] = []
        ): Promise<QueryResult<R>> {
          const cmd = text.trim().toUpperCase();
          if (cmd === 'BEGIN') {
            txEvents.push('BEGIN');
            working = cloneState(committed);
            return { rows: [], rowCount: 0, command: 'BEGIN', oid: 0, fields: [] };
          }
          if (cmd === 'COMMIT') {
            txEvents.push('COMMIT');
            if (working) {
              committed = working;
              working = null;
            }
            return { rows: [], rowCount: 0, command: 'COMMIT', oid: 0, fields: [] };
          }
          if (cmd === 'ROLLBACK') {
            txEvents.push('ROLLBACK');
            working = null;
            return { rows: [], rowCount: 0, command: 'ROLLBACK', oid: 0, fields: [] };
          }
          return executeSql<R>(working ?? committed, text, values);
        },
        release() {
          working = null;
        },
      };
    },
    async end() {},
  };

  return { pool, recordedQueries, txEvents };
}

describe('TRACE AI — Supabase PostgreSQL Repository & Schema', () => {
  it('contains a valid Supabase SQL schema with RLS enabled and unique match pair constraint', () => {
    const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
    assert.equal(fs.existsSync(schemaPath), true);
    const sql = fs.readFileSync(schemaPath, 'utf-8');

    for (const table of ['reports', 'matches', 'claims', 'notifications', 'system_config']) {
      assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `Missing table ${table}`);
      assert.ok(
        sql.includes(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`),
        `Missing RLS on ${table}`
      );
    }
    assert.ok(sql.includes('UNIQUE (lost_report_id, found_report_id)'));
  });

  it('configures supabase driver cleanly in production and preserves JSON demo mode in development', () => {
    const devFallback = loadConfig({
      NODE_ENV: 'development',
      DB_DRIVER: 'supabase',
    });
    assert.equal(devFallback.dbDriver, 'json');
    assert.equal(devFallback.demoMode, true);
    assert.ok(devFallback.configWarnings.some((w) => w.includes('SUPABASE_DB_URL')));

    const prodExplicit = loadConfig({
      NODE_ENV: 'production',
      DB_DRIVER: 'supabase',
      SUPABASE_DB_URL: 'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres',
    });
    assert.equal(prodExplicit.dbDriver, 'supabase');
    assert.equal(prodExplicit.demoMode, false);

    const prodAuto = loadConfig({
      NODE_ENV: 'production',
      SUPABASE_DB_URL: 'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres',
    });
    assert.equal(prodAuto.dbDriver, 'supabase');

    const repo = createRepository('supabase', '/tmp/unused', {
      supabaseDbUrl: 'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres',
    });
    assert.ok(repo instanceof SupabaseRepositoryAdapter);
  });

  it('executes parameterized queries, transactions, CRUD, upsert status preservation, and atomic credential lock', async () => {
    const { pool, recordedQueries, txEvents } = createFakePgPool();
    const adapter = new SupabaseRepositoryAdapter({ pool });

    const rLost: ItemReport = {
      id: 'rep-lost-sb-1',
      type: 'lost',
      itemName: "Black O'Reilly Field Backpack",
      description: 'Matte black backpack with brass zipper',
      category: 'Bags & Luggage',
      location: 'Student Union',
      locationZone: 'Central Quad',
      eventDate: '2026-12-09',
      imageUrl: null,
      visionAnalysis: null,
      status: 'open',
      privateContact: { name: 'Alex Rivera', email: 'alex@uni.edu' },
      privateVerificationNotes: 'Hidden luggage tag inside sleeve',
      isDemo: false,
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
    };
    const rFound: ItemReport = {
      ...rLost,
      id: 'rep-found-sb-2',
      type: 'found',
      itemName: 'Found Black Backpack',
      createdAt: '2026-12-09T12:00:00.000Z',
      updatedAt: '2026-12-09T12:00:00.000Z',
    };

    await adapter.createReport(rLost);
    await adapter.createReport(rFound);

    // Ensure user strings with apostrophes are passed via $params and never interpolated into SQL
    const insertCall = recordedQueries.find((q) => q.sql.startsWith('INSERT INTO reports'));
    assert.ok(insertCall);
    assert.equal(insertCall.sql.includes("O'Reilly"), false);
    assert.equal(insertCall.params[2], "Black O'Reilly Field Backpack");

    const reports = await adapter.getReports();
    assert.equal(reports.length, 2);
    assert.equal(reports[0].id, 'rep-found-sb-2');

    const updated = await adapter.updateReport('rep-lost-sb-1', { status: 'matched' });
    assert.equal(updated?.status, 'matched');
    assert.equal(await adapter.updateReport('missing-id', { status: 'matched' }), null);

    // Match upsert preserves existing id and progressed status
    const match: CandidateMatch = {
      id: 'match-sb-1',
      lostReportId: rLost.id,
      foundReportId: rFound.id,
      similarityIndex: 89,
      scoreBreakdown: {
        visualCharacteristics: 90,
        semanticDescription: 88,
        categoryAlignment: 100,
        locationProximity: 90,
        temporalProximity: 85,
      },
      reasons: ['Matching bag color and zone'],
      uncertainties: ['No photo uploaded'],
      agentSummary: 'High contextual match',
      status: 'candidate',
      isDemo: false,
      createdAt: '2026-12-09T12:05:00.000Z',
      updatedAt: '2026-12-09T12:05:00.000Z',
    };
    await adapter.upsertMatches([match]);
    await adapter.updateMatch('match-sb-1', { status: 'claim_submitted' });
    await adapter.upsertMatches([
      { ...match, id: 'match-sb-new', similarityIndex: 94, status: 'candidate' },
    ]);

    const matches = await adapter.getMatches();
    assert.equal(matches.length, 1);
    assert.equal(matches[0].id, 'match-sb-1');
    assert.equal(matches[0].status, 'claim_submitted');
    assert.equal(matches[0].similarityIndex, 94);

    // Claims + clearing aiError with null
    const claim: OwnershipClaim = {
      id: 'claim-sb-1',
      matchId: 'match-sb-1',
      lostReportId: rLost.id,
      foundReportId: rFound.id,
      claimantName: 'Alex Rivera',
      claimantEmail: 'alex@uni.edu',
      privateEvidence: 'Luggage tag reads AR-2026 inside front zippered pocket',
      aiVerificationMemo: null,
      aiError: 'Previous timeout',
      status: 'pending_review',
      isDemo: false,
      createdAt: '2026-12-09T13:00:00.000Z',
      updatedAt: '2026-12-09T13:00:00.000Z',
    };
    await adapter.createClaim(claim);
    const updatedClaim = await adapter.updateClaim(claim.id, { aiError: null });
    assert.equal(updatedClaim?.aiError, null);

    // Notifications
    const notif = await adapter.createNotification({
      id: 'notif-sb-1',
      type: 'claim_submitted',
      title: 'Claim logged',
      message: 'Awaiting coordinator review',
      investigationStatus: 'Pending Human Review',
      read: false,
      isDemo: false,
      createdAt: '2026-12-09T13:05:00.000Z',
    });
    assert.equal(notif.read, false);
    const readOne = await adapter.markNotificationRead('notif-sb-1');
    assert.equal(readOne?.read, true);

    // Stats
    const stats = await adapter.getDashboardStats();
    assert.equal(stats.totalReports, 2);
    assert.equal(stats.potentialMatchesCount, 1);
    assert.equal(stats.pendingClaimsCount, 1);

    // Atomic coordinator hash + resetDemoData preserves hash
    assert.equal(await adapter.getAdminCredentialHash(), null);
    assert.equal(await adapter.setAdminCredentialHashIfUnset('scrypt-hash-1'), true);
    assert.equal(await adapter.setAdminCredentialHashIfUnset('scrypt-hash-2'), false);
    assert.equal(await adapter.getAdminCredentialHash(), 'scrypt-hash-1');

    const snapshot = await adapter.resetDemoData();
    assert.ok(snapshot.reports.length >= 6);
    assert.equal(snapshot.adminCredentialHash, 'scrypt-hash-1');
    assert.equal(await adapter.getAdminCredentialHash(), 'scrypt-hash-1');
    assert.ok(txEvents.includes('BEGIN') && txEvents.includes('COMMIT'));
  });

  it('rolls back transactions cleanly on SQL failure and sanitizes DB connection errors in HTTP responses', async () => {
    const { pool, txEvents } = createFakePgPool({ failOnSqlMatch: /INSERT INTO matches/ });
    const adapter = new SupabaseRepositoryAdapter({ pool });
    await adapter.createReport({
      id: 'rep-keep-1',
      type: 'lost',
      itemName: 'Kept Report',
      description: 'Should survive failed reset transaction',
      category: 'Other',
      location: 'Library',
      locationZone: 'North Campus',
      eventDate: '2026-12-09',
      imageUrl: null,
      visionAnalysis: null,
      status: 'open',
      privateContact: { name: 'Pat', email: 'pat@uni.edu' },
      isDemo: false,
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
    });

    await assert.rejects(
      () => adapter.resetDemoData(),
      (err: Error) => {
        assert.equal(err.message, 'A database connection error occurred.');
        assert.equal(err.message.includes('secret'), false);
        assert.equal(err.message.includes('postgresql://'), false);
        return true;
      }
    );
    assert.equal(txEvents[txEvents.length - 1], 'ROLLBACK');
    // Pre-existing report must still be intact after rollback
    assert.ok(await adapter.getReportById('rep-keep-1'));

    // Also verify missing SUPABASE_DB_URL fails closed without leaking secrets
    const unconfigured = new SupabaseRepositoryAdapter({});
    await assert.rejects(() => unconfigured.getReports(), /SUPABASE_DB_URL.*not configured/);

    // Verify HTTP layer sanitizes Postgres connection URI errors
    const config = loadConfig({
      NODE_ENV: 'production',
      DB_DRIVER: 'supabase',
      SUPABASE_DB_URL: 'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres',
      ADMIN_PASSCODE: 'prod-pass-1234',
    });
    const app = createApp({ config, repository: adapter });
    let srv!: http.Server;
    let baseUrl = '';
    await new Promise<void>((resolve) => {
      srv = app.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    try {
      const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
        body: JSON.stringify({ passcode: 'prod-pass-1234' }),
      });
      assert.equal(loginRes.status, 200);

      const healthRes = await fetch(`${baseUrl}/api/health`);
      const health = (await healthRes.json()) as { dbDriver: string; demoMode: boolean };
      assert.equal(health.dbDriver, 'supabase');
      assert.equal(health.demoMode, false);

      // Verify public reports never leak privateContact or privateVerificationNotes
      const reportsRes = await fetch(`${baseUrl}/api/reports`);
      assert.equal(reportsRes.status, 200);
      const body = (await reportsRes.json()) as { reports: Array<Record<string, unknown>> };
      assert.equal(body.reports[0].privateContact, undefined);
      assert.equal(body.reports[0].privateVerificationNotes, undefined);

      // Verify /api/admin/db/verify is protected and reports table/RLS check when authenticated
      const unauthDbVerify = await fetch(`${baseUrl}/api/admin/db/verify`);
      assert.equal(unauthDbVerify.status, 401);

      const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
      const authDbVerify = await fetch(`${baseUrl}/api/admin/db/verify`, {
        headers: { Cookie: cookie },
      });
      assert.equal(authDbVerify.status, 200);
      const dbStatus = (await authDbVerify.json()) as {
        connected: boolean;
        allTablesPresent: boolean;
        allRlsEnabled: boolean;
        tables: Array<{ tableName: string; rlsEnabled: boolean }>;
      };
      assert.equal(dbStatus.connected, true);
      assert.equal(dbStatus.allTablesPresent, true);
      assert.equal(dbStatus.allRlsEnabled, true);
      assert.equal(dbStatus.tables.length, 5);

      // Verify unauthorized admin access remains 401
      const unauthAdmin = await fetch(`${baseUrl}/api/admin/overview`);
      assert.equal(unauthAdmin.status, 401);

      // Verify graceful repository close hook exists and resolves cleanly
      const closeRepo = app.locals.closeRepository as (() => Promise<void>) | undefined;
      assert.equal(typeof closeRepo, 'function');
      await closeRepo?.();
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
