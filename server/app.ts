import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import multer, { MulterError } from 'multer';
import { GeminiServiceError } from './ai/geminiClient.js';
import { runMatchingInvestigation } from './ai/matchingAgent.js';
import { evaluateOwnershipEvidence } from './ai/verificationAgent.js';
import { analyzeItemImage } from './ai/visionAgent.js';
import { CoordinatorAuthService } from './auth/coordinatorAuth.js';
import { ALLOWED_IMAGE_MIME_TYPES, MAX_UPLOAD_BYTES, ServerConfig } from './config.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { securityHeadersMiddleware } from './middleware/securityHeaders.js';
import {
  createMediaStorage,
  MediaStorageProvider,
  validateImageUpload,
} from './storage/mediaStorage.js';
import { createRepository, SupabaseRepositoryAdapter, TraceRepository } from './storage/repository.js';
import {
  isValidEntityId,
  normalizeStoredImageRef,
  sanitizeString,
  toPublicClaimSummary,
  toPublicReport,
  validateCreateClaimInput,
  validateCreateReportInput,
} from './utils/validation.js';
import {
  CandidateMatch,
  ItemReport,
  OwnershipClaim,
  PublicItemReport,
} from '../src/shared/types.js';

export interface AppDependencies {
  config: ServerConfig;
  repository?: TraceRepository;
  mediaStorage?: MediaStorageProvider;
}

function sanitizeErrorMessage(err: unknown): string {
  if (!(err instanceof Error)) {
    return 'An unexpected server error occurred.';
  }
  // Never expose filesystem paths, database connection strings, SQL internals, or env secrets
  const msg = err.message;
  if (
    msg.includes('/app/') ||
    msg.includes('ENOENT') ||
    msg.includes('EACCES') ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('ENOTFOUND') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ECONNRESET') ||
    msg.includes('postgresql://') ||
    msg.includes('postgres://') ||
    msg.includes('password authentication') ||
    msg.includes('no pg_hba.conf') ||
    msg.includes('relation "') ||
    msg.includes('certificate') ||
    msg.includes('connection terminated') ||
    msg.includes('timeout exceeded') ||
    msg.includes('remaining connection slots') ||
    msg.includes('supabase.co') ||
    /[A-Z]:\\/.test(msg)
  ) {
    return 'An internal storage or processing error occurred.';
  }
  return msg;
}

export function createApiRouter(deps: AppDependencies) {
  const { config } = deps;
  const repo =
    deps.repository ??
    createRepository(config.dbDriver, config.dataDir, {
      firestoreProjectId: config.firestoreProjectId,
      supabaseDbUrl: config.supabaseDbUrl,
      supabaseDbSsl: config.supabaseDbSsl,
      supabaseDbCaCert: config.supabaseDbCaCert,
    });
  const mediaStorage =
    deps.mediaStorage ??
    createMediaStorage(config.storageDriver, config.uploadsDir, config.gcsBucket);
  const authService = new CoordinatorAuthService(config, repo);

  const signImage = (ref: string) => authService.signImageRef(ref);

  const router = express.Router();
  router.use(securityHeadersMiddleware);
  router.use(express.json({ limit: '2mb' }));

  const uploadLimiter = createRateLimiter({
    bucket: 'upload',
    windowMs: config.rateLimits.uploadWindowMs,
    maxRequests: config.rateLimits.uploadMaxRequests,
    message: 'Upload rate limit exceeded. Please wait before uploading additional images.',
  });

  const aiLimiter = createRateLimiter({
    bucket: 'ai',
    windowMs: config.rateLimits.aiWindowMs,
    maxRequests: config.rateLimits.aiMaxRequests,
    message: 'AI investigation rate limit exceeded. Please wait briefly before retrying.',
  });

  const authLimiter = createRateLimiter({
    bucket: 'auth',
    windowMs: config.rateLimits.authWindowMs,
    maxRequests: config.rateLimits.authMaxRequests,
    message: 'Too many authentication attempts. Please wait before trying again.',
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadBytes, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (
        ALLOWED_IMAGE_MIME_TYPES.includes(
          file.mimetype as (typeof ALLOWED_IMAGE_MIME_TYPES)[number]
        )
      ) {
        cb(null, true);
      } else {
        cb(new Error('Unsupported image format. Allowed formats: JPEG, PNG, WebP, GIF.'));
      }
    },
  });

  // Health & architecture readiness check (non-sensitive status only)
  router.get('/health', (_req, res) => {
    const hasKey =
      Boolean(process.env.GEMINI_API_KEY?.trim()) &&
      process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY';
    res.json({
      ok: true,
      service: 'trace-ai-api',
      demoMode: config.demoMode,
      demoResetEnabled: !config.isProduction,
      dbDriver: config.dbDriver,
      storageDriver: config.storageDriver,
      geminiConfigured: hasKey,
      supabaseConfigured: Boolean(config.supabaseDbUrl),
      maxUploadBytes: MAX_UPLOAD_BYTES,
    });
  });

  // Coordinator Authentication Endpoints
  router.get('/admin/auth/status', async (req, res, next) => {
    try {
      const status = await authService.getAuthStatus(req);
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  router.post('/admin/auth/setup', authLimiter, async (req, res, next) => {
    try {
      if (!authService.verifyCsrfForCookieMutation(req)) {
        res.status(403).json({ error: 'Request origin or CSRF header check failed.' });
        return;
      }

      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      const setup = await authService.bootstrapPreviewPasscode(passcode);
      if (!setup.ok) {
        res.status(setup.statusCode || 400).json({ error: setup.error });
        return;
      }

      const token = authService.issueSessionToken();
      authService.setSessionCookie(req, res, token);
      res.status(201).json({
        authenticated: true,
        mode: 'authenticated',
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/admin/auth/login', authLimiter, async (req, res, next) => {
    try {
      if (!authService.verifyCsrfForCookieMutation(req)) {
        res.status(403).json({ error: 'Request origin or CSRF header check failed.' });
        return;
      }

      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      const result = await authService.verifyCoordinatorPasscode(passcode);
      if (!result.ok) {
        if (result.reason === 'not_configured') {
          res.status(config.isProduction ? 503 : 400).json({
            error: config.isProduction
              ? 'Coordinator authentication is not configured on this server.'
              : 'Coordinator passcode has not been set up yet.',
          });
          return;
        }
        res.status(401).json({ error: 'Invalid coordinator passcode.' });
        return;
      }

      const token = authService.issueSessionToken();
      authService.setSessionCookie(req, res, token);
      res.json({
        authenticated: true,
        mode: 'authenticated',
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/admin/auth/logout', (req, res) => {
    if (!authService.verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'Request origin or CSRF header check failed.' });
      return;
    }
    authService.revokeSessionFromRequest(req);
    authService.clearSessionCookie(req, res);
    res.json({ ok: true, authenticated: false });
  });

  // Private image access endpoint — requires coordinator session OR signed media token
  router.get('/uploads/:filename', async (req, res, next) => {
    try {
      const filename = req.params.filename;
      if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
        res.status(400).json({ error: 'Invalid image identifier.' });
        return;
      }

      const hasCoordinatorSession = Boolean(authService.verifySessionFromRequest(req));
      const accessToken = typeof req.query.access === 'string' ? req.query.access : undefined;
      const hasValidSignedToken = authService.verifyMediaAccessToken(filename, accessToken);

      if (!hasCoordinatorSession && !hasValidSignedToken) {
        res.status(401).json({
          error: 'Authorization required to access private uploaded media.',
          code: 'MEDIA_UNAUTHORIZED',
        });
        return;
      }

      const image = await mediaStorage.readImage(`/api/uploads/${filename}`);
      if (!image) {
        res.status(404).json({ error: 'Image not found.' });
        return;
      }

      res.setHeader('Content-Type', image.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(image.buffer);
    } catch (err) {
      next(err);
    }
  });

  // Upload image (rate-limited, 5 MB + magic-byte validation, returns signed preview URL + canonical imageRef)
  router.post('/upload', uploadLimiter, upload.single('image'), async (req, res, next) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please select an image file to upload.' });
        return;
      }
      const saved = await mediaStorage.saveImage(req.file.buffer, req.file.mimetype);
      res.status(201).json({
        ...saved,
        url: signImage(saved.imageRef),
      });
    } catch (err) {
      next(err);
    }
  });

  // Vision Agent image analysis (rate-limited)
  router.post('/vision/analyze', aiLimiter, upload.single('image'), async (req, res, next) => {
    try {
      let buffer: Buffer;
      let mimeType: string;
      let canonicalImageRef: string | undefined;

      if (req.file) {
        validateImageUpload(req.file.buffer, req.file.mimetype);
        buffer = req.file.buffer;
        mimeType = req.file.mimetype;
        const saved = await mediaStorage.saveImage(buffer, mimeType);
        canonicalImageRef = saved.imageRef;
      } else if (typeof req.body?.imageUrl === 'string' && req.body.imageUrl.trim()) {
        const rawImageUrl = req.body.imageUrl.trim();
        const normalized = normalizeStoredImageRef(rawImageUrl);
        if (!normalized) {
          res.status(400).json({ error: 'Invalid image reference provided.' });
          return;
        }

        if (normalized.startsWith('/api/uploads/')) {
          const filename = normalized.slice('/api/uploads/'.length);
          const hasCoordinatorSession = Boolean(authService.verifySessionFromRequest(req));
          const queryIdx = rawImageUrl.indexOf('?');
          const accessToken =
            queryIdx >= 0
              ? (new URLSearchParams(rawImageUrl.slice(queryIdx + 1)).get('access') ?? undefined)
              : undefined;
          const hasValidSignedToken = authService.verifyMediaAccessToken(filename, accessToken);
          if (!hasCoordinatorSession && !hasValidSignedToken) {
            res.status(401).json({
              error: 'Authorization required to analyze private uploaded media.',
              code: 'MEDIA_UNAUTHORIZED',
            });
            return;
          }
        }

        const loaded = await mediaStorage.readImage(normalized);
        if (!loaded) {
          res.status(400).json({ error: 'Referenced image could not be loaded for analysis.' });
          return;
        }
        buffer = loaded.buffer;
        mimeType = loaded.mimeType;
        canonicalImageRef = normalized;
      } else {
        res.status(400).json({ error: 'Provide an image file or valid imageUrl for Vision analysis.' });
        return;
      }

      const analysis = await analyzeItemImage(buffer, mimeType);
      res.json({
        analysis,
        imageRef: canonicalImageRef,
        imageUrl: canonicalImageRef ? signImage(canonicalImageRef) : undefined,
      });
    } catch (err) {
      next(err);
    }
  });

  // Dashboard summary
  router.get('/dashboard', async (_req, res, next) => {
    try {
      const [stats, reports, matches, notifications, claims] = await Promise.all([
        repo.getDashboardStats(),
        repo.getReports(),
        repo.getMatches(),
        repo.getNotifications(),
        repo.getClaims(),
      ]);

      const publicReports = reports.map((r) => toPublicReport(r, signImage));
      const reportsById: Record<string, PublicItemReport> = {};
      for (const r of publicReports) {
        reportsById[r.id] = r;
      }

      res.json({
        stats,
        recentReports: publicReports.slice(0, 6),
        topMatches: matches.filter((m) => m.status !== 'dismissed').slice(0, 5),
        recentActivity: notifications.slice(0, 8),
        publicClaims: claims.map(toPublicClaimSummary),
        reportsById,
      });
    } catch (err) {
      next(err);
    }
  });

  // Public reports list (never leaks private contact or private clues)
  router.get('/reports', async (req, res, next) => {
    try {
      const all = await repo.getReports();
      const typeFilter = req.query.type;
      const filtered =
        typeFilter === 'lost' || typeFilter === 'found'
          ? all.filter((r) => r.type === typeFilter)
          : all;
      res.json({ reports: filtered.map((r) => toPublicReport(r, signImage)) });
    } catch (err) {
      next(err);
    }
  });

  // Create Lost or Found report + trigger Matching Agent (rate-limited)
  router.post('/reports', aiLimiter, async (req, res, next) => {
    try {
      const validation = validateCreateReportInput(req.body);
      if (!validation.valid) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const input = validation.data;
      const now = new Date().toISOString();
      const prefix = input.type === 'lost' ? 'rep-lost' : 'rep-found';
      const newReport: ItemReport = {
        id: `${prefix}-${crypto.randomUUID().slice(0, 8)}`,
        type: input.type,
        itemName: input.itemName,
        description: input.description,
        category: input.category,
        location: input.location,
        locationZone: input.locationZone,
        eventDate: input.eventDate,
        imageUrl: input.imageUrl ?? null,
        visionAnalysis: input.visionAnalysis ?? null,
        status: 'open',
        privateContact: input.privateContact,
        privateVerificationNotes: input.privateVerificationNotes,
        isDemo: false,
        createdAt: now,
        updatedAt: now,
      };

      const saved = await repo.createReport(newReport);

      await repo.createNotification({
        id: `notif-${crypto.randomUUID().slice(0, 8)}`,
        type: 'report_logged',
        title: `${input.type === 'lost' ? 'Lost' : 'Found'} item report logged`,
        message: `"${saved.itemName}" at ${saved.location} is now active for automated matching.`,
        investigationStatus: 'Scanning Matches',
        reportId: saved.id,
        read: false,
        isDemo: false,
        createdAt: now,
      });

      // Run Matching Agent without fabricating fallback matches if Gemini fails
      let discoveredMatches: CandidateMatch[] = [];
      let aiMatchStatus: 'completed' | 'error' | 'no_candidates' = 'no_candidates';
      let aiMatchError: string | undefined;

      try {
        const allReports = await repo.getReports();
        discoveredMatches = await runMatchingInvestigation(saved, allReports, mediaStorage);

        if (discoveredMatches.length > 0) {
          await repo.upsertMatches(discoveredMatches);
          await repo.updateReport(saved.id, { status: 'matched' });
          for (const m of discoveredMatches) {
            const partnerId = m.lostReportId === saved.id ? m.foundReportId : m.lostReportId;
            const partner = await repo.getReportById(partnerId);
            if (partner && partner.status === 'open') {
              await repo.updateReport(partner.id, { status: 'matched' });
            }
          }

          const top = discoveredMatches[0];
          await repo.createNotification({
            id: `notif-${crypto.randomUUID().slice(0, 8)}`,
            type: 'candidate_match',
            title: `${discoveredMatches.length} candidate match${discoveredMatches.length > 1 ? 'es' : ''} found (Top Index: ${top.similarityIndex})`,
            message: `Matching Agent surfaced ${discoveredMatches.length} candidate pair${discoveredMatches.length > 1 ? 's' : ''} for "${saved.itemName}". Review explanations before submitting a claim.`,
            investigationStatus: 'Candidate Match Found',
            reportId: saved.id,
            matchId: top.id,
            read: false,
            isDemo: false,
            createdAt: new Date().toISOString(),
          });
          aiMatchStatus = 'completed';
        }
      } catch (err) {
        aiMatchStatus = 'error';
        aiMatchError = sanitizeErrorMessage(err);
      }

      const refreshed = (await repo.getReportById(saved.id)) ?? saved;
      res.status(201).json({
        report: toPublicReport(refreshed, signImage),
        matches: discoveredMatches,
        aiMatchStatus,
        aiMatchError,
      });
    } catch (err) {
      next(err);
    }
  });

  // Public candidate matches list + sanitized reports map
  router.get('/matches', async (_req, res, next) => {
    try {
      const [matches, reports, claims] = await Promise.all([
        repo.getMatches(),
        repo.getReports(),
        repo.getClaims(),
      ]);

      const reportsById: Record<string, PublicItemReport> = {};
      for (const r of reports) {
        reportsById[r.id] = toPublicReport(r, signImage);
      }

      res.json({
        matches: matches.filter((m) => m.status !== 'dismissed'),
        reportsById,
        publicClaims: claims.map(toPublicClaimSummary),
      });
    } catch (err) {
      next(err);
    }
  });

  // On-demand Matching Agent investigation for a specific report (rate-limited)
  router.post('/matches/:reportId/investigate', aiLimiter, async (req, res, next) => {
    try {
      if (!isValidEntityId(req.params.reportId)) {
        res.status(400).json({ error: 'Invalid report identifier.' });
        return;
      }

      const target = await repo.getReportById(req.params.reportId);
      if (!target) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }

      const allReports = await repo.getReports();
      const discovered = await runMatchingInvestigation(target, allReports, mediaStorage);

      if (discovered.length > 0) {
        await repo.upsertMatches(discovered);
        if (target.status === 'open') {
          await repo.updateReport(target.id, { status: 'matched' });
        }
        const top = discovered[0];
        await repo.createNotification({
          id: `notif-${crypto.randomUUID().slice(0, 8)}`,
          type: 'candidate_match',
          title: `Investigation refreshed for "${target.itemName}"`,
          message: `Matching Agent identified ${discovered.length} candidate pair${discovered.length > 1 ? 's' : ''} (Top Similarity Index: ${top.similarityIndex}).`,
          investigationStatus: 'Candidate Match Found',
          reportId: target.id,
          matchId: top.id,
          read: false,
          isDemo: false,
          createdAt: new Date().toISOString(),
        });
      }

      const updatedMatches = (await repo.getMatches()).filter(
        (m) =>
          (m.lostReportId === target.id || m.foundReportId === target.id) &&
          m.status !== 'dismissed'
      );

      res.json({
        matches: updatedMatches,
        newlyFoundCount: discovered.length,
      });
    } catch (err) {
      next(err);
    }
  });

  // Submit private ownership claim (enters pending_review; AI never auto-approves; rate-limited)
  router.post('/claims', aiLimiter, async (req, res, next) => {
    try {
      const validation = validateCreateClaimInput(req.body);
      if (!validation.valid) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const input = validation.data;
      const match = await repo.getMatchById(input.matchId);
      if (!match) {
        res.status(404).json({ error: 'Candidate match not found.' });
        return;
      }
      if (match.status === 'approved') {
        res.status(409).json({ error: 'This item match has already been recovered and closed.' });
        return;
      }

      const [lostReport, foundReport] = await Promise.all([
        repo.getReportById(match.lostReportId),
        repo.getReportById(match.foundReportId),
      ]);
      if (!lostReport || !foundReport) {
        res.status(404).json({ error: 'Associated lost or found report was not found.' });
        return;
      }

      let aiVerificationMemo: OwnershipClaim['aiVerificationMemo'] = null;
      let aiError: string | null = null;
      try {
        aiVerificationMemo = await evaluateOwnershipEvidence({
          lostReport,
          foundReport,
          privateEvidence: input.privateEvidence,
          serialOrUniqueId: input.serialOrUniqueId,
        });
      } catch (err) {
        aiError = sanitizeErrorMessage(err);
      }

      const now = new Date().toISOString();
      const newClaim: OwnershipClaim = {
        id: `claim-${crypto.randomUUID().slice(0, 8)}`,
        matchId: match.id,
        lostReportId: lostReport.id,
        foundReportId: foundReport.id,
        claimantName: input.claimantName,
        claimantEmail: input.claimantEmail,
        claimantPhone: input.claimantPhone,
        privateEvidence: input.privateEvidence,
        serialOrUniqueId: input.serialOrUniqueId,
        aiVerificationMemo,
        aiError,
        status: 'pending_review',
        isDemo: false,
        createdAt: now,
        updatedAt: now,
      };

      await repo.createClaim(newClaim);
      await repo.updateMatch(match.id, { status: 'claim_submitted' });
      await repo.updateReport(lostReport.id, { status: 'claim_pending' });
      await repo.updateReport(foundReport.id, { status: 'claim_pending' });

      await repo.createNotification({
        id: `notif-${crypto.randomUUID().slice(0, 8)}`,
        type: 'claim_submitted',
        title: `Ownership claim submitted for "${foundReport.itemName}"`,
        message:
          'Private evidence has been logged into the review queue. A human coordinator will review the claim before authorizing release.',
        investigationStatus: 'Pending Human Review',
        reportId: foundReport.id,
        matchId: match.id,
        claimId: newClaim.id,
        read: false,
        isDemo: false,
        createdAt: now,
      });

      res.status(201).json({
        claim: toPublicClaimSummary(newClaim),
        aiVerificationStatus: aiVerificationMemo ? 'completed' : 'error',
        aiError,
      });
    } catch (err) {
      next(err);
    }
  });

  // Notifications
  router.get('/notifications', async (_req, res, next) => {
    try {
      const notifications = await repo.getNotifications();
      const unreadCount = notifications.filter((n) => !n.read).length;
      res.json({ notifications, unreadCount });
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/:id/read', async (req, res, next) => {
    try {
      if (!isValidEntityId(req.params.id)) {
        res.status(400).json({ error: 'Invalid notification identifier.' });
        return;
      }
      const updated = await repo.markNotificationRead(req.params.id);
      if (!updated) {
        res.status(404).json({ error: 'Notification not found.' });
        return;
      }
      res.json({ notification: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/read-all', async (_req, res, next) => {
    try {
      await repo.markAllNotificationsRead();
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Demo reset — disabled in production, requires coordinator authorization in development
  router.post('/demo/reset', (req, res, next) => {
    if (config.isProduction) {
      res.status(403).json({
        error: 'Demo data reset is disabled in production.',
        code: 'DEMO_RESET_DISABLED',
      });
      return;
    }
    authService.requireCoordinator(req, res, async () => {
      try {
        await repo.resetDemoData();
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    });
  });

  // Protected Admin Coordinator Desk endpoints (all /api/admin/* routes below require session auth)
  const adminRouter = express.Router();
  adminRouter.use(authService.requireCoordinator);

  adminRouter.get('/overview', async (_req, res, next) => {
    try {
      const [reports, matches, claims, stats] = await Promise.all([
        repo.getReports(),
        repo.getMatches(),
        repo.getClaims(),
        repo.getDashboardStats(),
      ]);

      const reportsById: Record<string, ItemReport> = {};
      for (const r of reports) {
        reportsById[r.id] = r;
      }

      res.json({
        reports,
        matches,
        claims,
        stats,
        reportsById,
      });
    } catch (err) {
      next(err);
    }
  });

  adminRouter.post('/claims/:id/verify-ai', aiLimiter, async (req, res, next) => {
    try {
      if (!isValidEntityId(req.params.id)) {
        res.status(400).json({ error: 'Invalid claim identifier.' });
        return;
      }
      const claim = await repo.getClaimById(req.params.id);
      if (!claim) {
        res.status(404).json({ error: 'Claim not found.' });
        return;
      }
      const [lostReport, foundReport] = await Promise.all([
        repo.getReportById(claim.lostReportId),
        repo.getReportById(claim.foundReportId),
      ]);
      if (!lostReport || !foundReport) {
        res.status(404).json({ error: 'Associated reports not found.' });
        return;
      }

      const memo = await evaluateOwnershipEvidence({
        lostReport,
        foundReport,
        privateEvidence: claim.privateEvidence,
        serialOrUniqueId: claim.serialOrUniqueId,
      });

      const updated = await repo.updateClaim(claim.id, {
        aiVerificationMemo: memo,
        aiError: null,
      });
      res.json({ claim: updated });
    } catch (err) {
      next(err);
    }
  });

  adminRouter.post('/claims/:id/decision', async (req, res, next) => {
    try {
      if (!isValidEntityId(req.params.id)) {
        res.status(400).json({ error: 'Invalid claim identifier.' });
        return;
      }
      const decision = req.body?.decision;
      if (decision !== 'approved' && decision !== 'rejected') {
        res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
        return;
      }

      const claim = await repo.getClaimById(req.params.id);
      if (!claim) {
        res.status(404).json({ error: 'Ownership claim not found.' });
        return;
      }
      if (claim.status !== 'pending_review') {
        res.status(409).json({ error: 'This claim has already been reviewed.' });
        return;
      }

      const reviewerNotes = sanitizeString(req.body?.reviewerNotes, 1000) || undefined;
      const now = new Date().toISOString();

      const updatedClaim = await repo.updateClaim(claim.id, {
        status: decision,
        reviewerNotes,
        reviewedAt: now,
      });

      const [lostReport, foundReport] = await Promise.all([
        repo.getReportById(claim.lostReportId),
        repo.getReportById(claim.foundReportId),
      ]);

      if (decision === 'approved') {
        await repo.updateMatch(claim.matchId, { status: 'approved' });
        if (lostReport) await repo.updateReport(lostReport.id, { status: 'recovered' });
        if (foundReport) await repo.updateReport(foundReport.id, { status: 'recovered' });

        await repo.createNotification({
          id: `notif-${crypto.randomUUID().slice(0, 8)}`,
          type: 'claim_approved',
          title: `Claim approved — Item marked Recovered`,
          message: `Coordinator approved ownership claim for "${foundReport?.itemName || 'Item'}" and authorized release.`,
          investigationStatus: 'Recovered',
          reportId: foundReport?.id,
          matchId: claim.matchId,
          claimId: claim.id,
          read: false,
          isDemo: false,
          createdAt: now,
        });
      } else {
        await repo.updateMatch(claim.matchId, { status: 'candidate' });
        if (lostReport) await repo.updateReport(lostReport.id, { status: 'matched' });
        if (foundReport) await repo.updateReport(foundReport.id, { status: 'matched' });

        await repo.createNotification({
          id: `notif-${crypto.randomUUID().slice(0, 8)}`,
          type: 'claim_rejected',
          title: `Ownership claim rejected`,
          message: `Coordinator rejected a claim for "${foundReport?.itemName || 'Item'}" due to insufficient verification alignment.`,
          investigationStatus: 'Returned to Candidate Pool',
          reportId: foundReport?.id,
          matchId: claim.matchId,
          claimId: claim.id,
          read: false,
          isDemo: false,
          createdAt: now,
        });
      }

      res.json({ claim: updatedClaim });
    } catch (err) {
      next(err);
    }
  });

  adminRouter.post('/matches/:id/dismiss', async (req, res, next) => {
    try {
      if (!isValidEntityId(req.params.id)) {
        res.status(400).json({ error: 'Invalid match identifier.' });
        return;
      }
      const updated = await repo.updateMatch(req.params.id, { status: 'dismissed' });
      if (!updated) {
        res.status(404).json({ error: 'Candidate match not found.' });
        return;
      }
      res.json({ match: updated });
    } catch (err) {
      next(err);
    }
  });

  adminRouter.get('/db/verify', async (_req, res, next) => {
    try {
      if (!(repo instanceof SupabaseRepositoryAdapter)) {
        res.status(409).json({
          error: `Active database driver is "${config.dbDriver}", not "supabase".`,
          dbDriver: config.dbDriver,
        });
        return;
      }
      const status = await repo.verifyConnectivity();
      res.json({
        dbDriver: config.dbDriver,
        demoMode: config.demoMode,
        ...status,
      });
    } catch (err) {
      next(err);
    }
  });

  router.use('/admin', adminRouter);

  // Centralized API error handler (never exposes secrets, stacks, or filesystem paths)
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ error: 'Image exceeds the 5 MB maximum file size limit.' });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }

    if (err instanceof GeminiServiceError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }

    const message = sanitizeErrorMessage(err);
    const statusCode =
      message.includes('Unsupported image') ||
      message.includes('5 MB') ||
      message.includes('magic') ||
      message.includes('declared image format')
        ? 400
        : 500;
    res.status(statusCode).json({ error: message });
  });

  return router;
}

export function createApp(deps: AppDependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);
  const sharedRepo =
    deps.repository ??
    createRepository(deps.config.dbDriver, deps.config.dataDir, {
      firestoreProjectId: deps.config.firestoreProjectId,
      supabaseDbUrl: deps.config.supabaseDbUrl,
      supabaseDbSsl: deps.config.supabaseDbSsl,
      supabaseDbCaCert: deps.config.supabaseDbCaCert,
    });
  app.locals.closeRepository = () => sharedRepo.close?.() ?? Promise.resolve();
  app.use('/api', createApiRouter({ ...deps, repository: sharedRepo }));
  return app;
}
