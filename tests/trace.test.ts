import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.js';
import { computeHeuristicSignals } from '../server/ai/matchingAgent.js';
import { loadConfig, MAX_UPLOAD_BYTES } from '../server/config.js';
import { LocalDiskMediaStorage, validateImageUpload } from '../server/storage/mediaStorage.js';
import { toPublicReport, validateCreateReportInput } from '../server/utils/validation.js';
import { ItemReport } from '../src/shared/types.js';

// Minimal valid 1x1 PNG binary
const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

function extractCookiePair(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  return setCookieHeader.split(';')[0];
}

async function startTestServer(configOverrides: Partial<ReturnType<typeof loadConfig>> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-ai-test-'));
  const baseConfig = loadConfig({ NODE_ENV: 'development', ADMIN_PASSCODE: 'test-coord-pass-2026' });
  const testConfig = {
    ...baseConfig,
    dataDir: dir,
    uploadsDir: path.join(dir, 'uploads'),
    ...configOverrides,
  };
  const app = createApp({ config: testConfig });
  let srv!: http.Server;
  let url = '';
  await new Promise<void>((resolve) => {
    srv = app.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        url = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  return {
    baseUrl: url,
    dir,
    close: async () => {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe('TRACE AI — Core Security, Auth, Private Media & Workflow Tests', () => {
  let mainCtx: Awaited<ReturnType<typeof startTestServer>>;

  before(async () => {
    mainCtx = await startTestServer();
  });

  after(async () => {
    await mainCtx.close();
  });

  it('strips private contact info and private verification clues from public report DTOs', () => {
    const sample: ItemReport = {
      id: 'rep-test-1',
      type: 'found',
      itemName: 'Test Camera',
      description: 'Black compact camera found near fountain',
      category: 'Electronics',
      location: 'Central Quad',
      locationZone: 'Central Quad',
      eventDate: '2026-12-09',
      imageUrl: null,
      visionAnalysis: null,
      status: 'open',
      privateContact: {
        name: 'Secret Finder',
        email: 'secret@university.edu',
        phone: '555-1234',
      },
      privateVerificationNotes: 'SD card contains photo of golden retriever',
      isDemo: false,
      createdAt: '2026-12-09T00:00:00.000Z',
      updatedAt: '2026-12-09T00:00:00.000Z',
    };

    const publicDto = toPublicReport(sample) as unknown as Record<string, unknown>;
    assert.equal(publicDto.hasPrivateContact, true);
    assert.equal(publicDto.privateContact, undefined);
    assert.equal(publicDto.privateVerificationNotes, undefined);
  });

  it('rejects oversized uploads (> 5 MB), spoofed MIME files, path traversal, and reads asynchronously via readImage', async () => {
    const oversized = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0xff);
    assert.throws(() => validateImageUpload(oversized, 'image/jpeg'), /5 MB/);

    const spoofedText = Buffer.from('this is plain text pretending to be png');
    assert.throws(() => validateImageUpload(spoofedText, 'image/png'), /do not match/);

    const storage = new LocalDiskMediaStorage(path.join(mainCtx.dir, 'unit-uploads'));
    assert.equal(storage.resolveSafeFilePath('../../etc/passwd'), null);
    assert.equal(storage.resolveSafeFilePath('../trace-store.json'), null);

    const saved = await storage.saveImage(VALID_PNG_BYTES, 'image/png');
    const readBack = await storage.readImage(saved.imageRef);
    assert.ok(readBack);
    assert.equal(readBack.mimeType, 'image/png');
    assert.equal(readBack.buffer.equals(VALID_PNG_BYTES), true);
  });

  it('computes higher heuristic similarity for aligned category, zone, and post-loss timing', () => {
    const baseLost: ItemReport = {
      id: 'l1',
      type: 'lost',
      itemName: 'Sony Black Wireless Headphones',
      description: 'Matte black Sony over-ear headphones with scuffed left earcup',
      category: 'Electronics',
      location: 'Science Library',
      locationZone: 'North Campus',
      eventDate: '2026-12-07',
      imageUrl: null,
      visionAnalysis: null,
      status: 'open',
      privateContact: { name: 'A', email: 'a@b.edu' },
      isDemo: false,
      createdAt: '2026-12-07T00:00:00.000Z',
      updatedAt: '2026-12-07T00:00:00.000Z',
    };

    const strongFound: ItemReport = {
      ...baseLost,
      id: 'f1',
      type: 'found',
      itemName: 'Black Sony Wireless Headphones',
      description: 'Over-ear matte black headphones with earcup scuff turned in at Science Library',
      eventDate: '2026-12-08',
    };

    const weakFound: ItemReport = {
      ...baseLost,
      id: 'f2',
      type: 'found',
      itemName: 'Blue Ceramic Coffee Mug',
      description: 'Small blue mug found in gym',
      category: 'Drinkware & Gear',
      location: 'Athletics Center',
      locationZone: 'West Athletics',
      eventDate: '2026-12-01',
    };

    const strongSignals = computeHeuristicSignals(baseLost, strongFound);
    const weakSignals = computeHeuristicSignals(baseLost, weakFound);

    assert.ok(strongSignals.preliminaryScore > weakSignals.preliminaryScore);
    assert.equal(strongSignals.categoryScore, 100);
    assert.ok(strongSignals.temporalScore > weakSignals.temporalScore);
  });

  it('blocks unauthorized admin & demo reset requests, enforces CSRF/cookies, and allows authenticated coordinator workflow', async () => {
    // Unauthorized admin requests must fail with 401
    const unauthOverview = await fetch(`${mainCtx.baseUrl}/api/admin/overview`);
    assert.equal(unauthOverview.status, 401);

    const unauthDecision = await fetch(`${mainCtx.baseUrl}/api/admin/claims/claim-401/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(unauthDecision.status, 401);

    const unauthReset = await fetch(`${mainCtx.baseUrl}/api/demo/reset`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'trace-ai' },
    });
    assert.equal(unauthReset.status, 401);

    // Wrong passcode -> 401
    const badLogin = await fetch(`${mainCtx.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
      body: JSON.stringify({ passcode: 'wrong-passcode' }),
    });
    assert.equal(badLogin.status, 401);

    // Valid coordinator login -> 200 + HttpOnly cookie
    const goodLogin = await fetch(`${mainCtx.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
      body: JSON.stringify({ passcode: 'test-coord-pass-2026' }),
    });
    assert.equal(goodLogin.status, 200);
    const setCookie = goodLogin.headers.get('set-cookie');
    assert.ok(setCookie?.includes('HttpOnly'));
    const sessionCookie = extractCookiePair(setCookie);

    // Authorized overview works
    const authOverview = await fetch(`${mainCtx.baseUrl}/api/admin/overview`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(authOverview.status, 200);

    // Cookie mutation without CSRF header or matching Origin -> 403
    const csrfBlocked = await fetch(`${mainCtx.baseUrl}/api/demo/reset`, {
      method: 'POST',
      headers: { Cookie: sessionCookie },
    });
    assert.equal(csrfBlocked.status, 403);

    // Authorized demo reset works in development
    const resetOk = await fetch(`${mainCtx.baseUrl}/api/demo/reset`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'X-Requested-With': 'trace-ai' },
    });
    assert.equal(resetOk.status, 200);

    // Logout invalidates session token
    const logoutRes = await fetch(`${mainCtx.baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'X-Requested-With': 'trace-ai' },
    });
    assert.equal(logoutRes.status, 200);

    const reusedCookie = await fetch(`${mainCtx.baseUrl}/api/admin/overview`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(reusedCookie.status, 401);
  });

  it('requires authorization for /api/uploads/*, validates uploads, and enforces production fail-closed rules', async () => {
    // Upload a valid PNG
    const form = new FormData();
    form.append('image', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'test.png');
    const uploadRes = await fetch(`${mainCtx.baseUrl}/api/upload`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'trace-ai' },
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as { url: string; imageRef: string };
    assert.ok(uploaded.imageRef.startsWith('/api/uploads/'));
    assert.ok(uploaded.url.includes('?access='));

    // Direct unrestricted access without token or session -> 401
    const unauthImg = await fetch(`${mainCtx.baseUrl}${uploaded.imageRef}`);
    assert.equal(unauthImg.status, 401);

    // Tampered token -> 401
    const badTokenImg = await fetch(`${mainCtx.baseUrl}${uploaded.imageRef}?access=tampered.token`);
    assert.equal(badTokenImg.status, 401);

    // Valid signed access URL -> 200 with image bytes
    const signedImg = await fetch(`${mainCtx.baseUrl}${uploaded.url}`);
    assert.equal(signedImg.status, 200);
    assert.equal(signedImg.headers.get('x-content-type-options'), 'nosniff');

    // Authenticated coordinator can fetch canonical imageRef directly
    const loginRes = await fetch(`${mainCtx.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
      body: JSON.stringify({ passcode: 'test-coord-pass-2026' }),
    });
    const cookie = extractCookiePair(loginRes.headers.get('set-cookie'));
    const coordImg = await fetch(`${mainCtx.baseUrl}${uploaded.imageRef}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(coordImg.status, 200);

    // Vision analyze must also reject unauthorized unsigned /api/uploads/ references
    const unauthVision = await fetch(`${mainCtx.baseUrl}/api/vision/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
      body: JSON.stringify({ imageUrl: uploaded.imageRef }),
    });
    assert.equal(unauthVision.status, 401);

    // Spoofed upload rejected with 400
    const badForm = new FormData();
    badForm.append('image', new Blob([Buffer.from('not-an-image')], { type: 'image/png' }), 'fake.png');
    const badUpload = await fetch(`${mainCtx.baseUrl}/api/upload`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'trace-ai' },
      body: badForm,
    });
    assert.equal(badUpload.status, 400);
  });

  it('fails closed in production when ADMIN_PASSCODE is unset and disables demo reset and setup', async () => {
    const prodCtx = await startTestServer({
      nodeEnv: 'production',
      isProduction: true,
      adminPasscode: undefined,
      demoMode: false,
    });

    try {
      const statusRes = await fetch(`${prodCtx.baseUrl}/api/admin/auth/status`);
      const statusJson = (await statusRes.json()) as { mode: string; canBootstrap: boolean };
      assert.equal(statusJson.mode, 'disabled_in_production');
      assert.equal(statusJson.canBootstrap, false);

      const setupRes = await fetch(`${prodCtx.baseUrl}/api/admin/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
        body: JSON.stringify({ passcode: 'some-passcode-123' }),
      });
      assert.equal(setupRes.status, 403);

      const adminRes = await fetch(`${prodCtx.baseUrl}/api/admin/overview`);
      assert.equal(adminRes.status, 503);

      const resetRes = await fetch(`${prodCtx.baseUrl}/api/demo/reset`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'trace-ai' },
      });
      assert.equal(resetRes.status, 403);
    } finally {
      await prodCtx.close();
    }
  });

  it('supports one-time preview setup when ADMIN_PASSCODE is unset in development and enforces rate limiting', async () => {
    const previewCtx = await startTestServer({
      nodeEnv: 'development',
      isProduction: false,
      adminPasscode: undefined,
      rateLimits: {
        aiWindowMs: 60_000,
        aiMaxRequests: 2,
        uploadWindowMs: 60_000,
        uploadMaxRequests: 2,
        authWindowMs: 60_000,
        authMaxRequests: 10,
      },
    });

    try {
      // First-run setup allowed once
      const setup1 = await fetch(`${previewCtx.baseUrl}/api/admin/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
        body: JSON.stringify({ passcode: 'preview-coord-88' }),
      });
      assert.equal(setup1.status, 201);

      // Second setup attempt locked out
      const setup2 = await fetch(`${previewCtx.baseUrl}/api/admin/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
        body: JSON.stringify({ passcode: 'another-pass-99' }),
      });
      assert.equal(setup2.status, 409);

      // Rate limiting kicks in on 3rd upload within window
      const makeForm = () => {
        const f = new FormData();
        f.append('image', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'a.png');
        return f;
      };
      const u1 = await fetch(`${previewCtx.baseUrl}/api/upload`, { method: 'POST', body: makeForm() });
      const u2 = await fetch(`${previewCtx.baseUrl}/api/upload`, { method: 'POST', body: makeForm() });
      const u3 = await fetch(`${previewCtx.baseUrl}/api/upload`, { method: 'POST', body: makeForm() });
      assert.equal(u1.status, 201);
      assert.equal(u2.status, 201);
      assert.equal(u3.status, 429);
      assert.ok(u3.headers.get('retry-after'));
    } finally {
      await previewCtx.close();
    }
  });

  it('validates report payloads and enforces human-in-the-loop claim approval end to end', async () => {
    const badValidation = validateCreateReportInput({
      type: 'lost',
      itemName: 'Wallet',
      description: 'Brown leather bifold wallet lost in cafeteria',
      category: 'Wallets & IDs',
      location: 'Cafeteria',
      locationZone: 'Central Quad',
      eventDate: '2026-12-09',
      privateContact: { name: 'Alex', email: 'not-an-email' },
    });
    assert.equal(badValidation.valid, false);

    // Public reports endpoint hides private contact details
    const reportsRes = await fetch(`${mainCtx.baseUrl}/api/reports`);
    assert.equal(reportsRes.status, 200);
    const reportsJson = (await reportsRes.json()) as { reports: Array<Record<string, unknown>> };
    assert.ok(reportsJson.reports.length > 0);
    for (const r of reportsJson.reports) {
      assert.equal(r.privateContact, undefined);
      assert.equal(r.privateVerificationNotes, undefined);
    }

    // Create report
    const createRes = await fetch(`${mainCtx.baseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'lost',
        itemName: 'Graphite Mechanical Keyboard',
        description: 'Compact 65 percent mechanical keyboard with lime green escape keycap',
        category: 'Electronics',
        location: 'Engineering Lab 202',
        locationZone: 'Central Quad',
        eventDate: '2026-12-09',
        privateContact: { name: 'Jordan Lee', email: 'jordan@university.edu' },
        privateVerificationNotes: 'Serial tail 9942 on bottom aluminum plate',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = (await createRes.json()) as {
      report: { id: string; privateContact?: unknown };
    };
    assert.equal(createdJson.report.privateContact, undefined);

    // Submit claim -> enters pending_review
    const claimRes = await fetch(`${mainCtx.baseUrl}/api/claims`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        matchId: 'match-301',
        claimantName: 'Maya Lin',
        claimantEmail: 'maya.lin@university.edu',
        privateEvidence: 'Bluetooth pairing name is Maya-XM4-Studio with tape on left slider.',
        serialOrUniqueId: 'Maya-XM4-Studio',
      }),
    });
    assert.equal(claimRes.status, 201);
    const claimJson = (await claimRes.json()) as { claim: { id: string; status: string } };
    assert.equal(claimJson.claim.status, 'pending_review');

    // Coordinator signs in and approves claim
    const loginRes = await fetch(`${mainCtx.baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'trace-ai' },
      body: JSON.stringify({ passcode: 'test-coord-pass-2026' }),
    });
    const cookie = extractCookiePair(loginRes.headers.get('set-cookie'));

    const decisionRes = await fetch(
      `${mainCtx.baseUrl}/api/admin/claims/${claimJson.claim.id}/decision`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          'X-Requested-With': 'trace-ai',
        },
        body: JSON.stringify({
          decision: 'approved',
          reviewerNotes: 'Verified BT pairing live at Security Desk.',
        }),
      }
    );
    assert.equal(decisionRes.status, 200);
    const decisionJson = (await decisionRes.json()) as { claim: { status: string } };
    assert.equal(decisionJson.claim.status, 'approved');
  });

  it('defaults to safe local demo mode without requiring FIRESTORE_PROJECT_ID or GCS_BUCKET', () => {
    const emptyConfig = loadConfig({});
    assert.equal(emptyConfig.dbDriver, 'json');
    assert.equal(emptyConfig.storageDriver, 'local');
    assert.equal(emptyConfig.demoMode, true);
    assert.equal(emptyConfig.firestoreProjectId, undefined);
    assert.equal(emptyConfig.gcsBucket, undefined);
    assert.equal(emptyConfig.configWarnings.length, 0);

    const fallbackConfig = loadConfig({
      NODE_ENV: 'development',
      DB_DRIVER: 'firestore',
      STORAGE_DRIVER: 'gcs',
    });
    assert.equal(fallbackConfig.dbDriver, 'json');
    assert.equal(fallbackConfig.storageDriver, 'local');
    assert.equal(fallbackConfig.demoMode, true);
    assert.equal(fallbackConfig.configWarnings.length, 2);

    const prodConfig = loadConfig({
      NODE_ENV: 'production',
      DB_DRIVER: 'firestore',
      STORAGE_DRIVER: 'gcs',
      FIRESTORE_PROJECT_ID: 'my-gcp-project',
      GCS_BUCKET: 'my-trace-uploads',
    });
    assert.equal(prodConfig.dbDriver, 'firestore');
    assert.equal(prodConfig.storageDriver, 'gcs');
    assert.equal(prodConfig.demoMode, false);
  });
});
