import { Pool, QueryResult, QueryResultRow } from 'pg';
import {
  CandidateMatch,
  DashboardStats,
  ItemReport,
  MatchScoreBreakdown,
  NotificationItem,
  OwnershipClaim,
  PrivateContactInfo,
  StoreSnapshot,
  VerificationAdvisoryMemo,
  VisionAnalysis,
} from '../../src/shared/types.js';
import { createDemoSeedData } from './demoSeed.js';
import type { TraceRepository } from './repository.js';

const COORDINATOR_AUTH_CONFIG_KEY = 'coordinator_auth';

export interface SqlQueryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<R>>;
}

export interface SqlClient extends SqlQueryable {
  release(): void;
}

export interface SqlPool extends SqlQueryable {
  connect(): Promise<SqlClient>;
  end(): Promise<void>;
}

export interface SupabaseRepositoryOptions {
  connectionString?: string;
  sslMode?: 'require' | 'disable';
  caCert?: string;
  pool?: SqlPool;
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (typeof val === 'string' && val.length > 0) {
    return val;
  }
  return new Date().toISOString();
}

function toOptionalIsoString(val: unknown): string | undefined {
  if (val === null || val === undefined) return undefined;
  return toIsoString(val);
}

function isLocalPostgresUrl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

function normalizeConnectionUrlForSsl(
  connectionString: string,
  hasExplicitSsl: boolean
): string {
  if (!hasExplicitSsl) return connectionString;
  try {
    const parsed = new URL(connectionString);
    if (parsed.searchParams.has('sslmode')) {
      parsed.searchParams.delete('sslmode');
      return parsed.toString();
    }
  } catch {
    // Keep original connectionString if URL parsing fails
  }
  return connectionString;
}

function buildSslConfig(
  connectionString: string,
  sslMode: 'require' | 'disable',
  caCert?: string
): false | { rejectUnauthorized: boolean; ca?: string } {
  if (sslMode === 'disable' || isLocalPostgresUrl(connectionString)) {
    return false;
  }
  if (caCert) {
    return {
      ca: caCert.replace(/\\n/g, '\n'),
      rejectUnauthorized: true,
    };
  }
  return {
    rejectUnauthorized: false,
  };
}

function sanitizePgError(err: unknown): Error {
  if (!(err instanceof Error)) {
    return new Error('Database operation failed.');
  }
  const pgErr = err as Error & { code?: string };
  const msg = pgErr.message || '';
  const code = pgErr.code || '';

  if (code === '28P01' || code === '28000' || msg.includes('password authentication')) {
    return new Error('Database authentication failed. Check SUPABASE_DB_URL credentials.', {
      cause: err,
    });
  }
  if (code === '42P01' || msg.includes('relation "')) {
    return new Error(
      'Required database table was not found. Ensure supabase/schema.sql has been executed.',
      { cause: err }
    );
  }
  if (
    code === 'ENOTFOUND' ||
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    msg.includes('ENOTFOUND') ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('timeout exceeded') ||
    msg.includes('connection terminated')
  ) {
    return new Error('Unable to reach Supabase PostgreSQL database.', { cause: err });
  }
  if (msg.includes('certificate') || msg.includes('SSL')) {
    return new Error('PostgreSQL SSL/TLS connection error. Check SUPABASE_DB_SSL or CA cert.', {
      cause: err,
    });
  }
  if (msg.includes('postgresql://') || msg.includes('postgres://')) {
    return new Error('A database connection error occurred.', { cause: err });
  }
  return err;
}

function mapReportRow(row: Record<string, unknown>): ItemReport {
  return {
    id: String(row.id),
    type: row.type as ItemReport['type'],
    itemName: String(row.item_name),
    description: String(row.description),
    category: String(row.category),
    location: String(row.location),
    locationZone: String(row.location_zone),
    eventDate: String(row.event_date),
    imageUrl: (row.image_url as string | null) ?? null,
    visionAnalysis: (row.vision_analysis as VisionAnalysis | null) ?? null,
    status: row.status as ItemReport['status'],
    privateContact: row.private_contact as PrivateContactInfo,
    privateVerificationNotes:
      typeof row.private_verification_notes === 'string'
        ? row.private_verification_notes
        : undefined,
    isDemo: Boolean(row.is_demo),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapMatchRow(row: Record<string, unknown>): CandidateMatch {
  return {
    id: String(row.id),
    lostReportId: String(row.lost_report_id),
    foundReportId: String(row.found_report_id),
    similarityIndex: Number(row.similarity_index),
    scoreBreakdown: row.score_breakdown as MatchScoreBreakdown,
    reasons: Array.isArray(row.reasons) ? (row.reasons as string[]) : [],
    uncertainties: Array.isArray(row.uncertainties) ? (row.uncertainties as string[]) : [],
    agentSummary: String(row.agent_summary),
    status: row.status as CandidateMatch['status'],
    isDemo: Boolean(row.is_demo),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapClaimRow(row: Record<string, unknown>): OwnershipClaim {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    lostReportId: String(row.lost_report_id),
    foundReportId: String(row.found_report_id),
    claimantName: String(row.claimant_name),
    claimantEmail: String(row.claimant_email),
    claimantPhone: typeof row.claimant_phone === 'string' ? row.claimant_phone : undefined,
    privateEvidence: String(row.private_evidence),
    serialOrUniqueId:
      typeof row.serial_or_unique_id === 'string' ? row.serial_or_unique_id : undefined,
    aiVerificationMemo: (row.ai_verification_memo as VerificationAdvisoryMemo | null) ?? null,
    aiError: row.ai_error === null ? null : typeof row.ai_error === 'string' ? row.ai_error : undefined,
    status: row.status as OwnershipClaim['status'],
    reviewerNotes: typeof row.reviewer_notes === 'string' ? row.reviewer_notes : undefined,
    reviewedAt: toOptionalIsoString(row.reviewed_at),
    isDemo: Boolean(row.is_demo),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapNotificationRow(row: Record<string, unknown>): NotificationItem {
  return {
    id: String(row.id),
    type: row.type as NotificationItem['type'],
    title: String(row.title),
    message: String(row.message),
    investigationStatus: String(row.investigation_status),
    reportId: typeof row.report_id === 'string' ? row.report_id : undefined,
    matchId: typeof row.match_id === 'string' ? row.match_id : undefined,
    claimId: typeof row.claim_id === 'string' ? row.claim_id : undefined,
    read: Boolean(row.read),
    isDemo: Boolean(row.is_demo),
    createdAt: toIsoString(row.created_at),
  };
}

/**
 * Supabase PostgreSQL implementation of TraceRepository.
 * Uses parameterized SQL queries and ACID transactions via `pg.Pool`.
 * Connects lazily on first database call (no eager startup probes).
 */
export class SupabaseRepositoryAdapter implements TraceRepository {
  private pool: SqlPool | null = null;
  private readonly connectionString: string | undefined;
  private readonly sslMode: 'require' | 'disable';
  private readonly caCert: string | undefined;

  constructor(options: SupabaseRepositoryOptions = {}) {
    this.connectionString = options.connectionString?.trim() || undefined;
    this.sslMode = options.sslMode ?? 'require';
    this.caCert = options.caCert;
    if (options.pool) {
      this.pool = options.pool;
    }
  }

  private getPool(): SqlPool {
    if (!this.pool) {
      if (!this.connectionString) {
        throw new Error(
          'Supabase PostgreSQL connection string (SUPABASE_DB_URL) is not configured.'
        );
      }
      const ssl = buildSslConfig(this.connectionString, this.sslMode, this.caCert);
      const effectiveUrl = normalizeConnectionUrlForSsl(this.connectionString, ssl !== false);
      const pgPool = new Pool({
        connectionString: effectiveUrl,
        ssl,
        max: 10,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 10_000,
      });
      pgPool.on('error', (err) => {
        console.error('[TRACE AI postgres pool]', sanitizePgError(err).message);
      });
      this.pool = pgPool as unknown as SqlPool;
    }
    return this.pool;
  }

  private async runQuery<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<R>> {
    try {
      return await this.getPool().query<R>(text, values);
    } catch (err) {
      throw sanitizePgError(err);
    }
  }

  private async withTransaction<T>(fn: (client: SqlClient) => Promise<T>): Promise<T> {
    let client: SqlClient;
    try {
      client = await this.getPool().connect();
    } catch (err) {
      throw sanitizePgError(err);
    }
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure if connection dropped
      }
      throw sanitizePgError(err);
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  /**
   * Read-only PostgreSQL connectivity, schema table, and RLS verification
   * using the active pg.Pool. Never writes test data or exposes credentials/hosts.
   */
  async verifyConnectivity(): Promise<{
    connected: true;
    databaseName: string;
    currentUser: string;
    postgresVersion: string;
    tables: Array<{ tableName: string; rlsEnabled: boolean }>;
    allTablesPresent: boolean;
    allRlsEnabled: boolean;
  }> {
    const requiredTables = ['reports', 'matches', 'claims', 'notifications', 'system_config'];

    const infoRes = await this.runQuery(
      'SELECT current_database() AS database_name, current_user AS user_name, version() AS pg_version'
    );
    const infoRow = infoRes.rows[0] ?? {};

    const tableRes = await this.runQuery(
      `SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind = 'r'
         AND c.relname = ANY($1::text[])
       ORDER BY c.relname`,
      [requiredTables]
    );

    const tables = tableRes.rows.map((row) => ({
      tableName: String(row.table_name),
      rlsEnabled: Boolean(row.rls_enabled),
    }));
    const foundNames = new Set(tables.map((t) => t.tableName));
    const allTablesPresent = requiredTables.every((name) => foundNames.has(name));
    const allRlsEnabled = allTablesPresent && tables.every((t) => t.rlsEnabled);

    return {
      connected: true,
      databaseName: String(infoRow.database_name ?? ''),
      currentUser: String(infoRow.user_name ?? ''),
      postgresVersion: String(infoRow.pg_version ?? '').split(',')[0],
      tables,
      allTablesPresent,
      allRlsEnabled,
    };
  }

  async getReports(): Promise<ItemReport[]> {
    const res = await this.runQuery(
      'SELECT * FROM reports ORDER BY created_at DESC'
    );
    return res.rows.map((row) => mapReportRow(row));
  }

  async getReportById(id: string): Promise<ItemReport | null> {
    const res = await this.runQuery(
      'SELECT * FROM reports WHERE id = $1',
      [id]
    );
    return res.rows[0] ? mapReportRow(res.rows[0]) : null;
  }

  async createReport(report: ItemReport): Promise<ItemReport> {
    const res = await this.runQuery(
      `INSERT INTO reports (
        id, type, item_name, description, category, location, location_zone,
        event_date, image_url, vision_analysis, status, private_contact,
        private_verification_notes, is_demo, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10::jsonb, $11, $12::jsonb,
        $13, $14, $15::timestamptz, $16::timestamptz
      )
      RETURNING *`,
      [
        report.id,
        report.type,
        report.itemName,
        report.description,
        report.category,
        report.location,
        report.locationZone,
        report.eventDate,
        report.imageUrl,
        report.visionAnalysis ? JSON.stringify(report.visionAnalysis) : null,
        report.status,
        JSON.stringify(report.privateContact),
        report.privateVerificationNotes ?? null,
        report.isDemo,
        report.createdAt,
        report.updatedAt,
      ]
    );
    return mapReportRow(res.rows[0]);
  }

  async updateReport(id: string, patch: Partial<ItemReport>): Promise<ItemReport | null> {
    return this.withTransaction(async (client) => {
      const existingRes = await client.query(
        'SELECT * FROM reports WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (!existingRes.rows[0]) {
        return null;
      }
      const current = mapReportRow(existingRes.rows[0]);
      const now = new Date().toISOString();
      const updated: ItemReport = {
        ...current,
        ...patch,
        id: current.id,
        updatedAt: now,
      };

      const res = await client.query(
        `UPDATE reports
         SET type = $2,
             item_name = $3,
             description = $4,
             category = $5,
             location = $6,
             location_zone = $7,
             event_date = $8,
             image_url = $9,
             vision_analysis = $10::jsonb,
             status = $11,
             private_contact = $12::jsonb,
             private_verification_notes = $13,
             is_demo = $14,
             updated_at = $15::timestamptz
         WHERE id = $1
         RETURNING *`,
        [
          updated.id,
          updated.type,
          updated.itemName,
          updated.description,
          updated.category,
          updated.location,
          updated.locationZone,
          updated.eventDate,
          updated.imageUrl,
          updated.visionAnalysis ? JSON.stringify(updated.visionAnalysis) : null,
          updated.status,
          JSON.stringify(updated.privateContact),
          updated.privateVerificationNotes ?? null,
          updated.isDemo,
          updated.updatedAt,
        ]
      );
      return mapReportRow(res.rows[0]);
    });
  }

  async getMatches(): Promise<CandidateMatch[]> {
    const res = await this.runQuery(
      'SELECT * FROM matches ORDER BY similarity_index DESC, created_at DESC'
    );
    return res.rows.map((row) => mapMatchRow(row));
  }

  async getMatchById(id: string): Promise<CandidateMatch | null> {
    const res = await this.runQuery(
      'SELECT * FROM matches WHERE id = $1',
      [id]
    );
    return res.rows[0] ? mapMatchRow(res.rows[0]) : null;
  }

  async upsertMatches(incoming: CandidateMatch[]): Promise<void> {
    if (incoming.length === 0) return;

    await this.withTransaction(async (client) => {
      for (const candidate of incoming) {
        const existingRes = await client.query(
          `SELECT * FROM matches
           WHERE lost_report_id = $1 AND found_report_id = $2
           FOR UPDATE`,
          [candidate.lostReportId, candidate.foundReportId]
        );

        if (existingRes.rows[0]) {
          const existing = mapMatchRow(existingRes.rows[0]);
          const preservedStatus =
            existing.status !== 'candidate' ? existing.status : candidate.status;
          const updatedAt = new Date().toISOString();

          await client.query(
            `UPDATE matches
             SET similarity_index = $2,
                 score_breakdown = $3::jsonb,
                 reasons = $4::jsonb,
                 uncertainties = $5::jsonb,
                 agent_summary = $6,
                 status = $7,
                 is_demo = $8,
                 updated_at = $9::timestamptz
             WHERE id = $1`,
            [
              existing.id,
              candidate.similarityIndex,
              JSON.stringify(candidate.scoreBreakdown),
              JSON.stringify(candidate.reasons),
              JSON.stringify(candidate.uncertainties),
              candidate.agentSummary,
              preservedStatus,
              candidate.isDemo,
              updatedAt,
            ]
          );
        } else {
          await client.query(
            `INSERT INTO matches (
              id, lost_report_id, found_report_id, similarity_index,
              score_breakdown, reasons, uncertainties, agent_summary,
              status, is_demo, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4,
              $5::jsonb, $6::jsonb, $7::jsonb, $8,
              $9, $10, $11::timestamptz, $12::timestamptz
            )`,
            [
              candidate.id,
              candidate.lostReportId,
              candidate.foundReportId,
              candidate.similarityIndex,
              JSON.stringify(candidate.scoreBreakdown),
              JSON.stringify(candidate.reasons),
              JSON.stringify(candidate.uncertainties),
              candidate.agentSummary,
              candidate.status,
              candidate.isDemo,
              candidate.createdAt,
              candidate.updatedAt,
            ]
          );
        }
      }
    });
  }

  async updateMatch(id: string, patch: Partial<CandidateMatch>): Promise<CandidateMatch | null> {
    return this.withTransaction(async (client) => {
      const existingRes = await client.query(
        'SELECT * FROM matches WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (!existingRes.rows[0]) {
        return null;
      }
      const current = mapMatchRow(existingRes.rows[0]);
      const updated: CandidateMatch = {
        ...current,
        ...patch,
        id: current.id,
        updatedAt: new Date().toISOString(),
      };

      const res = await client.query(
        `UPDATE matches
         SET similarity_index = $2,
             score_breakdown = $3::jsonb,
             reasons = $4::jsonb,
             uncertainties = $5::jsonb,
             agent_summary = $6,
             status = $7,
             is_demo = $8,
             updated_at = $9::timestamptz
         WHERE id = $1
         RETURNING *`,
        [
          updated.id,
          updated.similarityIndex,
          JSON.stringify(updated.scoreBreakdown),
          JSON.stringify(updated.reasons),
          JSON.stringify(updated.uncertainties),
          updated.agentSummary,
          updated.status,
          updated.isDemo,
          updated.updatedAt,
        ]
      );
      return mapMatchRow(res.rows[0]);
    });
  }

  async getClaims(): Promise<OwnershipClaim[]> {
    const res = await this.runQuery(
      'SELECT * FROM claims ORDER BY created_at DESC'
    );
    return res.rows.map((row) => mapClaimRow(row));
  }

  async getClaimById(id: string): Promise<OwnershipClaim | null> {
    const res = await this.runQuery(
      'SELECT * FROM claims WHERE id = $1',
      [id]
    );
    return res.rows[0] ? mapClaimRow(res.rows[0]) : null;
  }

  async createClaim(claim: OwnershipClaim): Promise<OwnershipClaim> {
    const res = await this.runQuery(
      `INSERT INTO claims (
        id, match_id, lost_report_id, found_report_id,
        claimant_name, claimant_email, claimant_phone,
        private_evidence, serial_or_unique_id, ai_verification_memo,
        ai_error, status, reviewer_notes, reviewed_at,
        is_demo, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4,
        $5, $6, $7,
        $8, $9, $10::jsonb,
        $11, $12, $13, $14::timestamptz,
        $15, $16::timestamptz, $17::timestamptz
      )
      RETURNING *`,
      [
        claim.id,
        claim.matchId,
        claim.lostReportId,
        claim.foundReportId,
        claim.claimantName,
        claim.claimantEmail,
        claim.claimantPhone ?? null,
        claim.privateEvidence,
        claim.serialOrUniqueId ?? null,
        claim.aiVerificationMemo ? JSON.stringify(claim.aiVerificationMemo) : null,
        claim.aiError ?? null,
        claim.status,
        claim.reviewerNotes ?? null,
        claim.reviewedAt ?? null,
        claim.isDemo,
        claim.createdAt,
        claim.updatedAt,
      ]
    );
    return mapClaimRow(res.rows[0]);
  }

  async updateClaim(id: string, patch: Partial<OwnershipClaim>): Promise<OwnershipClaim | null> {
    return this.withTransaction(async (client) => {
      const existingRes = await client.query(
        'SELECT * FROM claims WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (!existingRes.rows[0]) {
        return null;
      }
      const current = mapClaimRow(existingRes.rows[0]);
      const updated: OwnershipClaim = {
        ...current,
        ...patch,
        id: current.id,
        updatedAt: new Date().toISOString(),
      };

      const res = await client.query(
        `UPDATE claims
         SET claimant_name = $2,
             claimant_email = $3,
             claimant_phone = $4,
             private_evidence = $5,
             serial_or_unique_id = $6,
             ai_verification_memo = $7::jsonb,
             ai_error = $8,
             status = $9,
             reviewer_notes = $10,
             reviewed_at = $11::timestamptz,
             is_demo = $12,
             updated_at = $13::timestamptz
         WHERE id = $1
         RETURNING *`,
        [
          updated.id,
          updated.claimantName,
          updated.claimantEmail,
          updated.claimantPhone ?? null,
          updated.privateEvidence,
          updated.serialOrUniqueId ?? null,
          updated.aiVerificationMemo ? JSON.stringify(updated.aiVerificationMemo) : null,
          updated.aiError ?? null,
          updated.status,
          updated.reviewerNotes ?? null,
          updated.reviewedAt ?? null,
          updated.isDemo,
          updated.updatedAt,
        ]
      );
      return mapClaimRow(res.rows[0]);
    });
  }

  async getNotifications(): Promise<NotificationItem[]> {
    const res = await this.runQuery(
      'SELECT * FROM notifications ORDER BY created_at DESC'
    );
    return res.rows.map((row) => mapNotificationRow(row));
  }

  async createNotification(notification: NotificationItem): Promise<NotificationItem> {
    const res = await this.runQuery(
      `INSERT INTO notifications (
        id, type, title, message, investigation_status,
        report_id, match_id, claim_id, read, is_demo, created_at
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9, $10, $11::timestamptz
      )
      RETURNING *`,
      [
        notification.id,
        notification.type,
        notification.title,
        notification.message,
        notification.investigationStatus,
        notification.reportId ?? null,
        notification.matchId ?? null,
        notification.claimId ?? null,
        notification.read,
        notification.isDemo,
        notification.createdAt,
      ]
    );
    return mapNotificationRow(res.rows[0]);
  }

  async markNotificationRead(id: string): Promise<NotificationItem | null> {
    const res = await this.runQuery(
      'UPDATE notifications SET read = TRUE WHERE id = $1 RETURNING *',
      [id]
    );
    return res.rows[0] ? mapNotificationRow(res.rows[0]) : null;
  }

  async markAllNotificationsRead(): Promise<void> {
    await this.runQuery(
      'UPDATE notifications SET read = TRUE WHERE read = FALSE'
    );
  }

  async getDashboardStats(): Promise<DashboardStats> {
    const res = await this.runQuery(
      `SELECT
        (SELECT COUNT(*)::int FROM reports) AS total_reports,
        (SELECT COUNT(*)::int FROM reports WHERE type = 'lost') AS lost_count,
        (SELECT COUNT(*)::int FROM reports WHERE type = 'found') AS found_count,
        (SELECT COUNT(*)::int FROM matches WHERE status IN ('candidate', 'claim_submitted')) AS potential_matches_count,
        (SELECT COUNT(*)::int FROM claims WHERE status = 'pending_review') AS pending_claims_count,
        (SELECT COUNT(*)::int FROM reports WHERE status = 'recovered' AND type = 'lost') AS recovered_count,
        (SELECT COUNT(*)::int FROM reports WHERE is_demo = TRUE) AS demo_records_count`
    );
    const row = res.rows[0] ?? {};
    return {
      totalReports: Number(row.total_reports ?? 0),
      lostCount: Number(row.lost_count ?? 0),
      foundCount: Number(row.found_count ?? 0),
      potentialMatchesCount: Number(row.potential_matches_count ?? 0),
      pendingClaimsCount: Number(row.pending_claims_count ?? 0),
      recoveredCount: Number(row.recovered_count ?? 0),
      demoRecordsCount: Number(row.demo_records_count ?? 0),
    };
  }

  async resetDemoData(): Promise<StoreSnapshot> {
    const seeded = createDemoSeedData();

    const preservedHash = await this.withTransaction(async (client) => {
      await client.query('DELETE FROM notifications');
      await client.query('DELETE FROM claims');
      await client.query('DELETE FROM matches');
      await client.query('DELETE FROM reports');

      for (const r of seeded.reports) {
        await client.query(
          `INSERT INTO reports (
            id, type, item_name, description, category, location, location_zone,
            event_date, image_url, vision_analysis, status, private_contact,
            private_verification_notes, is_demo, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8, $9, $10::jsonb, $11, $12::jsonb,
            $13, $14, $15::timestamptz, $16::timestamptz
          )`,
          [
            r.id,
            r.type,
            r.itemName,
            r.description,
            r.category,
            r.location,
            r.locationZone,
            r.eventDate,
            r.imageUrl,
            r.visionAnalysis ? JSON.stringify(r.visionAnalysis) : null,
            r.status,
            JSON.stringify(r.privateContact),
            r.privateVerificationNotes ?? null,
            r.isDemo,
            r.createdAt,
            r.updatedAt,
          ]
        );
      }

      for (const m of seeded.matches) {
        await client.query(
          `INSERT INTO matches (
            id, lost_report_id, found_report_id, similarity_index,
            score_breakdown, reasons, uncertainties, agent_summary,
            status, is_demo, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4,
            $5::jsonb, $6::jsonb, $7::jsonb, $8,
            $9, $10, $11::timestamptz, $12::timestamptz
          )`,
          [
            m.id,
            m.lostReportId,
            m.foundReportId,
            m.similarityIndex,
            JSON.stringify(m.scoreBreakdown),
            JSON.stringify(m.reasons),
            JSON.stringify(m.uncertainties),
            m.agentSummary,
            m.status,
            m.isDemo,
            m.createdAt,
            m.updatedAt,
          ]
        );
      }

      for (const c of seeded.claims) {
        await client.query(
          `INSERT INTO claims (
            id, match_id, lost_report_id, found_report_id,
            claimant_name, claimant_email, claimant_phone,
            private_evidence, serial_or_unique_id, ai_verification_memo,
            ai_error, status, reviewer_notes, reviewed_at,
            is_demo, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4,
            $5, $6, $7,
            $8, $9, $10::jsonb,
            $11, $12, $13, $14::timestamptz,
            $15, $16::timestamptz, $17::timestamptz
          )`,
          [
            c.id,
            c.matchId,
            c.lostReportId,
            c.foundReportId,
            c.claimantName,
            c.claimantEmail,
            c.claimantPhone ?? null,
            c.privateEvidence,
            c.serialOrUniqueId ?? null,
            c.aiVerificationMemo ? JSON.stringify(c.aiVerificationMemo) : null,
            c.aiError ?? null,
            c.status,
            c.reviewerNotes ?? null,
            c.reviewedAt ?? null,
            c.isDemo,
            c.createdAt,
            c.updatedAt,
          ]
        );
      }

      for (const n of seeded.notifications) {
        await client.query(
          `INSERT INTO notifications (
            id, type, title, message, investigation_status,
            report_id, match_id, claim_id, read, is_demo, created_at
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10, $11::timestamptz
          )`,
          [
            n.id,
            n.type,
            n.title,
            n.message,
            n.investigationStatus,
            n.reportId ?? null,
            n.matchId ?? null,
            n.claimId ?? null,
            n.read,
            n.isDemo,
            n.createdAt,
          ]
        );
      }

      const authRes = await client.query(
        'SELECT value FROM system_config WHERE key = $1',
        [COORDINATOR_AUTH_CONFIG_KEY]
      );
      return typeof authRes.rows[0]?.value === 'string' && authRes.rows[0].value.length > 0
        ? String(authRes.rows[0].value)
        : undefined;
    });

    return {
      ...seeded,
      ...(preservedHash ? { adminCredentialHash: preservedHash } : {}),
    };
  }

  async getAdminCredentialHash(): Promise<string | null> {
    const res = await this.runQuery(
      'SELECT value FROM system_config WHERE key = $1',
      [COORDINATOR_AUTH_CONFIG_KEY]
    );
    const val = res.rows[0]?.value;
    return typeof val === 'string' && val.length > 0 ? val : null;
  }

  async setAdminCredentialHashIfUnset(hash: string): Promise<boolean> {
    const res = await this.runQuery(
      `INSERT INTO system_config (key, value, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO NOTHING
       RETURNING key`,
      [COORDINATOR_AUTH_CONFIG_KEY, hash]
    );
    return (res.rowCount ?? res.rows.length) === 1;
  }
}
