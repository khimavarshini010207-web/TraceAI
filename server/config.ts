import crypto from 'crypto';
import path from 'path';

export type DbDriver = 'json' | 'supabase' | 'firestore';
export type StorageDriver = 'local' | 'gcs';

export const ACCEPTED_DB_DRIVERS: readonly DbDriver[] = ['json', 'supabase', 'firestore'] as const;
export const ACCEPTED_STORAGE_DRIVERS: readonly StorageDriver[] = ['local', 'gcs'] as const;

export interface RateLimitConfig {
  aiWindowMs: number;
  aiMaxRequests: number;
  uploadWindowMs: number;
  uploadMaxRequests: number;
  authWindowMs: number;
  authMaxRequests: number;
}

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  geminiApiKey: string | undefined;
  adminPasscode: string | undefined;
  sessionSecret: string;
  sessionTtlMs: number;
  mediaTokenTtlMs: number;
  dbDriver: DbDriver;
  storageDriver: StorageDriver;
  demoMode: boolean;
  dataDir: string;
  uploadsDir: string;
  maxUploadBytes: number;
  allowedImageMimeTypes: readonly string[];
  supabaseDbUrl: string | undefined;
  supabaseDbSsl: 'require' | 'disable';
  supabaseDbCaCert: string | undefined;
  firestoreProjectId: string | undefined;
  gcsBucket: string | undefined;
  rateLimits: RateLimitConfig;
  configWarnings: string[];
}

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB strict limit

// Ephemeral fallback secret per process when SESSION_SECRET env var is unset
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const isProduction = nodeEnv === 'production';
  const warnings: string[] = [];

  const dataDir = path.resolve(
    env.LOCAL_DATA_DIR?.trim() || path.join(process.cwd(), '.data')
  );
  const uploadsDir = path.join(dataDir, 'uploads');

  const rawSupabaseDbUrl = env.SUPABASE_DB_URL?.trim() || env.DATABASE_URL?.trim();
  const supabaseDbUrl =
    rawSupabaseDbUrl && rawSupabaseDbUrl !== 'MY_SUPABASE_DB_URL'
      ? rawSupabaseDbUrl
      : undefined;
  const rawSupabaseSsl = env.SUPABASE_DB_SSL?.trim().toLowerCase();
  const supabaseDbSsl: 'require' | 'disable' =
    rawSupabaseSsl === 'disable' || rawSupabaseSsl === 'false' ? 'disable' : 'require';
  const supabaseDbCaCert = env.SUPABASE_DB_CA_CERT?.trim() || undefined;

  const firestoreProjectId =
    env.FIRESTORE_PROJECT_ID?.trim() || env.GOOGLE_CLOUD_PROJECT?.trim() || undefined;
  const gcsBucket = env.GCS_BUCKET?.trim() || undefined;

  const rawDbDriver = env.DB_DRIVER?.trim().toLowerCase();
  const rawStorageDriver = env.STORAGE_DRIVER?.trim().toLowerCase();
  const forceLocalDemo = env.LOCAL_DEMO_MODE?.trim().toLowerCase() === 'true';

  let dbDriver: DbDriver =
    rawDbDriver === 'supabase'
      ? 'supabase'
      : rawDbDriver === 'firestore'
        ? 'firestore'
        : !rawDbDriver && isProduction && supabaseDbUrl
          ? 'supabase'
          : 'json';

  if (rawDbDriver && !ACCEPTED_DB_DRIVERS.includes(rawDbDriver as DbDriver)) {
    warnings.push(
      `Unsupported DB_DRIVER="${env.DB_DRIVER}". Falling back to local "json" driver.`
    );
  }

  let storageDriver: StorageDriver = rawStorageDriver === 'gcs' ? 'gcs' : 'local';
  if (rawStorageDriver && !ACCEPTED_STORAGE_DRIVERS.includes(rawStorageDriver as StorageDriver)) {
    warnings.push(
      `Unsupported STORAGE_DRIVER="${env.STORAGE_DRIVER}". Falling back to "local" disk driver.`
    );
  }

  if (forceLocalDemo && !isProduction) {
    dbDriver = 'json';
    storageDriver = 'local';
  } else if (!isProduction) {
    if (dbDriver === 'supabase' && !supabaseDbUrl) {
      warnings.push(
        'DB_DRIVER="supabase" requested without SUPABASE_DB_URL in development; falling back to local "json" demo store.'
      );
      dbDriver = 'json';
    }
    if (dbDriver === 'firestore' && !firestoreProjectId) {
      warnings.push(
        'DB_DRIVER="firestore" requested without FIRESTORE_PROJECT_ID in development; falling back to local "json" demo store.'
      );
      dbDriver = 'json';
    }
    if (storageDriver === 'gcs' && !gcsBucket) {
      warnings.push(
        'STORAGE_DRIVER="gcs" requested without GCS_BUCKET in development; falling back to "local" disk storage.'
      );
      storageDriver = 'local';
    }
  }

  const demoMode = !isProduction && dbDriver === 'json' && storageDriver === 'local';
  const rawAdminPasscode = env.ADMIN_PASSCODE?.trim();
  const adminPasscode =
    rawAdminPasscode && rawAdminPasscode !== 'MY_ADMIN_PASSCODE' ? rawAdminPasscode : undefined;

  const sessionSecret = env.SESSION_SECRET?.trim() || EPHEMERAL_SESSION_SECRET;

  return {
    port: Number(env.PORT) || 3000,
    nodeEnv,
    isProduction,
    geminiApiKey: env.GEMINI_API_KEY?.trim() || undefined,
    adminPasscode,
    sessionSecret,
    sessionTtlMs: 8 * 60 * 60 * 1000, // 8 hours
    mediaTokenTtlMs: 60 * 60 * 1000, // 1 hour
    dbDriver,
    storageDriver,
    demoMode,
    dataDir,
    uploadsDir,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    allowedImageMimeTypes: ALLOWED_IMAGE_MIME_TYPES,
    supabaseDbUrl,
    supabaseDbSsl,
    supabaseDbCaCert,
    firestoreProjectId,
    gcsBucket,
    rateLimits: {
      aiWindowMs: 60 * 1000,
      aiMaxRequests: Number(env.RATE_LIMIT_AI_MAX) || 20,
      uploadWindowMs: 60 * 1000,
      uploadMaxRequests: Number(env.RATE_LIMIT_UPLOAD_MAX) || 20,
      authWindowMs: 5 * 60 * 1000,
      authMaxRequests: Number(env.RATE_LIMIT_AUTH_MAX) || 15,
    },
    configWarnings: warnings,
  };
}
