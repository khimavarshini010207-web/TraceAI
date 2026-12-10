import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { ServerConfig } from '../config.js';
import { TraceRepository } from '../storage/repository.js';
import { AdminAuthStatus } from '../../src/shared/types.js';

export const COORDINATOR_COOKIE_NAME = 'trace_coordinator_session';

interface SessionPayload {
  sid: string;
  role: 'coordinator';
  iat: number;
  exp: number;
}

interface MediaTokenPayload {
  f: string; // filename
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, 'base64url');
}

function hmacSign(data: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasscodeHash(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(passcode, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function parseCookies(headerValue: string | undefined): Record<string, string> {
  if (!headerValue) return {};
  const result: Record<string, string> = {};
  for (const part of headerValue.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (name) {
      result[name] = decodeURIComponent(val);
    }
  }
  return result;
}

export class CoordinatorAuthService {
  private readonly revokedSessionIds = new Set<string>();

  constructor(
    private readonly config: ServerConfig,
    private readonly repo: TraceRepository
  ) {}

  async getAuthStatus(req: Request): Promise<AdminAuthStatus> {
    if (this.verifySessionFromRequest(req)) {
      return {
        authenticated: true,
        mode: 'authenticated',
        canBootstrap: false,
        isProduction: this.config.isProduction,
      };
    }

    if (this.config.adminPasscode) {
      return {
        authenticated: false,
        mode: 'login_required',
        canBootstrap: false,
        isProduction: this.config.isProduction,
      };
    }

    // Fail closed in production when ADMIN_PASSCODE is not configured
    if (this.config.isProduction) {
      return {
        authenticated: false,
        mode: 'disabled_in_production',
        canBootstrap: false,
        isProduction: true,
      };
    }

    const storedHash = await this.repo.getAdminCredentialHash();
    if (storedHash) {
      return {
        authenticated: false,
        mode: 'login_required',
        canBootstrap: false,
        isProduction: false,
      };
    }

    return {
      authenticated: false,
      mode: 'setup_required',
      canBootstrap: true,
      isProduction: false,
    };
  }

  async verifyCoordinatorPasscode(passcode: string): Promise<{
    ok: boolean;
    reason?: 'not_configured' | 'invalid';
  }> {
    if (!passcode || typeof passcode !== 'string') {
      return { ok: false, reason: 'invalid' };
    }

    // Environment ADMIN_PASSCODE always takes precedence over preview setup hash
    if (this.config.adminPasscode) {
      return safeEqualStrings(passcode, this.config.adminPasscode)
        ? { ok: true }
        : { ok: false, reason: 'invalid' };
    }

    if (this.config.isProduction) {
      return { ok: false, reason: 'not_configured' };
    }

    const storedHash = await this.repo.getAdminCredentialHash();
    if (!storedHash) {
      return { ok: false, reason: 'not_configured' };
    }

    return verifyPasscodeHash(passcode, storedHash)
      ? { ok: true }
      : { ok: false, reason: 'invalid' };
  }

  async bootstrapPreviewPasscode(passcode: string): Promise<{
    ok: boolean;
    error?: string;
    statusCode?: number;
  }> {
    if (this.config.isProduction) {
      return {
        ok: false,
        statusCode: 403,
        error: 'First-run coordinator setup is disabled in production.',
      };
    }
    if (this.config.adminPasscode) {
      return {
        ok: false,
        statusCode: 409,
        error: 'ADMIN_PASSCODE is already configured on the server.',
      };
    }
    const trimmed = passcode.trim();
    if (trimmed.length < 8 || trimmed.length > 128) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Passcode must be between 8 and 128 characters.',
      };
    }

    const hash = hashPasscode(trimmed);
    const claimed = await this.repo.setAdminCredentialHashIfUnset(hash);
    if (!claimed) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Coordinator passcode has already been claimed. Please sign in instead.',
      };
    }
    return { ok: true };
  }

  issueSessionToken(): string {
    const now = Date.now();
    const payload: SessionPayload = {
      sid: crypto.randomUUID(),
      role: 'coordinator',
      iat: now,
      exp: now + this.config.sessionTtlMs,
    };
    const encoded = base64UrlEncode(JSON.stringify(payload));
    const sig = hmacSign(encoded, this.config.sessionSecret);
    return `${encoded}.${sig}`;
  }

  verifySessionToken(token: string | undefined): SessionPayload | null {
    if (!token) return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const encoded = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    if (!encoded || !sig) return null;

    const expectedSig = hmacSign(encoded, this.config.sessionSecret);
    if (!safeEqualStrings(sig, expectedSig)) {
      return null;
    }

    try {
      const parsed = JSON.parse(base64UrlDecode(encoded).toString('utf-8')) as SessionPayload;
      if (
        parsed.role !== 'coordinator' ||
        typeof parsed.sid !== 'string' ||
        typeof parsed.exp !== 'number' ||
        Date.now() > parsed.exp
      ) {
        return null;
      }
      if (this.revokedSessionIds.has(parsed.sid)) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  verifySessionFromRequest(req: Request): SessionPayload | null {
    const cookies = parseCookies(req.headers.cookie);
    return this.verifySessionToken(cookies[COORDINATOR_COOKIE_NAME]);
  }

  revokeSessionFromRequest(req: Request): void {
    const session = this.verifySessionFromRequest(req);
    if (session) {
      this.revokedSessionIds.add(session.sid);
    }
  }

  private isHttpsRequest(req: Request): boolean {
    if (this.config.isProduction || req.secure) return true;
    const forwardedProto = req.headers['x-forwarded-proto'];
    if (typeof forwardedProto === 'string') {
      return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
    }
    return false;
  }

  setSessionCookie(req: Request, res: Response, token: string): void {
    const maxAgeSec = Math.floor(this.config.sessionTtlMs / 1000);
    const isHttps = this.isHttpsRequest(req);
    const parts = [
      `${COORDINATOR_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'HttpOnly',
      'Path=/',
      `Max-Age=${maxAgeSec}`,
    ];
    if (isHttps) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  clearSessionCookie(req: Request, res: Response): void {
    const isHttps = this.isHttpsRequest(req);
    const parts = [
      `${COORDINATOR_COOKIE_NAME}=`,
      'HttpOnly',
      'Path=/',
      'Max-Age=0',
    ];
    if (isHttps) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  verifyCsrfForCookieMutation(req: Request): boolean {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return true;
    }
    const xRequestedWith = req.headers['x-requested-with'];
    if (typeof xRequestedWith === 'string' && xRequestedWith.trim().length > 0) {
      return true;
    }
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
    if (origin && host) {
      try {
        const originHost = new URL(origin).host;
        return originHost === host;
      } catch {
        return false;
      }
    }
    return false;
  }

  requireCoordinator = (req: Request, res: Response, next: NextFunction): void => {
    if (this.config.isProduction && !this.config.adminPasscode) {
      res.status(503).json({
        error: 'Coordinator authentication is not configured on this server.',
        code: 'ADMIN_AUTH_UNCONFIGURED',
      });
      return;
    }

    const session = this.verifySessionFromRequest(req);
    if (!session) {
      res.status(401).json({
        error: 'Coordinator authentication required.',
        code: 'UNAUTHORIZED',
      });
      return;
    }

    if (!this.verifyCsrfForCookieMutation(req)) {
      res.status(403).json({
        error: 'Request origin or CSRF header check failed.',
        code: 'CSRF_FAILED',
      });
      return;
    }

    next();
  };

  /**
   * Signs a short-lived capability token bound to a specific uploaded filename.
   * Ensures /api/uploads/:filename is never unrestrictedly public.
   */
  signImageRef(imageRef: string): string {
    if (!imageRef.startsWith('/api/uploads/')) {
      return imageRef;
    }
    const filename = imageRef.slice('/api/uploads/'.length).split('?')[0];
    const payload: MediaTokenPayload = {
      f: filename,
      exp: Date.now() + this.config.mediaTokenTtlMs,
    };
    const encoded = base64UrlEncode(JSON.stringify(payload));
    const sig = hmacSign(encoded, this.config.sessionSecret);
    return `/api/uploads/${filename}?access=${encoded}.${sig}`;
  }

  verifyMediaAccessToken(filename: string, token: string | undefined): boolean {
    if (!token) return false;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return false;
    const encoded = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    if (!encoded || !sig) return false;

    const expectedSig = hmacSign(encoded, this.config.sessionSecret);
    if (!safeEqualStrings(sig, expectedSig)) {
      return false;
    }

    try {
      const parsed = JSON.parse(base64UrlDecode(encoded).toString('utf-8')) as MediaTokenPayload;
      if (parsed.f !== filename) return false;
      if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return false;
      return true;
    } catch {
      return false;
    }
  }
}
