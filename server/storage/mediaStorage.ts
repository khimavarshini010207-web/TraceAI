import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { ALLOWED_IMAGE_MIME_TYPES, MAX_UPLOAD_BYTES } from '../config.js';

export interface SavedMediaResult {
  url: string;
  imageRef: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  storageBackend: 'local' | 'gcs';
}

export interface ReadImageResult {
  buffer: Buffer;
  mimeType: string;
  filename: string;
}

export interface MediaStorageProvider {
  saveImage(buffer: Buffer, mimeType: string): Promise<SavedMediaResult>;
  readImage(imageRef: string): Promise<ReadImageResult | null>;
  resolveSafeFilePath(filename: string): string | null;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * Verifies actual binary magic bytes so renamed non-image files cannot bypass MIME checks.
 */
export function verifyImageMagicBytes(buffer: Buffer, declaredMime: string): boolean {
  if (buffer.length < 12) return false;

  if (declaredMime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (declaredMime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (declaredMime === 'image/gif') {
    const header = buffer.subarray(0, 6).toString('ascii');
    return header === 'GIF87a' || header === 'GIF89a';
  }
  if (declaredMime === 'image/webp') {
    const riff = buffer.subarray(0, 4).toString('ascii');
    const webp = buffer.subarray(8, 12).toString('ascii');
    return riff === 'RIFF' && webp === 'WEBP';
  }
  return false;
}

export function validateImageUpload(buffer: Buffer, mimeType: string): void {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(mimeType as (typeof ALLOWED_IMAGE_MIME_TYPES)[number])) {
    throw new Error('Unsupported image format. Please upload a JPEG, PNG, WebP, or GIF image.');
  }
  if (buffer.byteLength === 0) {
    throw new Error('Uploaded image file is empty.');
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 5 MB maximum file size limit.');
  }
  if (!verifyImageMagicBytes(buffer, mimeType)) {
    throw new Error('File contents do not match the declared image format.');
  }
}

export class LocalDiskMediaStorage implements MediaStorageProvider {
  private readonly baseDir: string;
  private readonly demoAssetsDir: string;

  constructor(uploadsDir: string) {
    this.baseDir = path.resolve(uploadsDir);
    this.demoAssetsDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  async saveImage(buffer: Buffer, mimeType: string): Promise<SavedMediaResult> {
    validateImageUpload(buffer, mimeType);
    const ext = MIME_TO_EXT[mimeType] || '.jpg';
    const filename = `trace-${crypto.randomUUID()}${ext}`;
    const targetPath = path.resolve(this.baseDir, filename);

    if (!targetPath.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid storage target path.');
    }

    await fs.promises.writeFile(targetPath, buffer);
    const imageRef = `/api/uploads/${filename}`;
    return {
      url: imageRef,
      imageRef,
      filename,
      mimeType,
      sizeBytes: buffer.byteLength,
      storageBackend: 'local',
    };
  }

  async readImage(imageRef: string): Promise<ReadImageResult | null> {
    const cleanRef = imageRef.split('?')[0].trim();

    if (cleanRef.startsWith('/api/uploads/')) {
      const filename = cleanRef.slice('/api/uploads/'.length);
      const safePath = this.resolveSafeFilePath(filename);
      if (!safePath) return null;
      const buffer = await fs.promises.readFile(safePath);
      const ext = path.extname(safePath).toLowerCase();
      return {
        buffer,
        mimeType: EXT_TO_MIME[ext] || 'image/jpeg',
        filename,
      };
    }

    if (cleanRef.startsWith('/src/assets/images/')) {
      const filename = cleanRef.slice('/src/assets/images/'.length);
      if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
        return null;
      }
      const safePath = path.resolve(this.demoAssetsDir, filename);
      if (!safePath.startsWith(this.demoAssetsDir + path.sep) || !fs.existsSync(safePath)) {
        return null;
      }
      const buffer = await fs.promises.readFile(safePath);
      const ext = path.extname(safePath).toLowerCase();
      return {
        buffer,
        mimeType: EXT_TO_MIME[ext] || 'image/jpeg',
        filename,
      };
    }

    return null;
  }

  resolveSafeFilePath(filename: string): string | null {
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
      return null;
    }
    const resolvedPath = path.resolve(this.baseDir, filename);
    if (!resolvedPath.startsWith(this.baseDir + path.sep)) {
      return null;
    }
    if (!fs.existsSync(resolvedPath)) {
      return null;
    }
    return resolvedPath;
  }
}

/**
 * Cloud Storage adapter skeleton for Cloud Run + Google Cloud Storage deployments.
 * Private bucket access only (no public ACLs).
 */
export class CloudStorageAdapter implements MediaStorageProvider {
  constructor(private readonly bucketName: string) {}

  async saveImage(_buffer: Buffer, _mimeType: string): Promise<SavedMediaResult> {
    throw new Error(
      `GCS driver selected for private bucket "${this.bucketName}". Wire @google-cloud/storage in Priority 3.`
    );
  }

  async readImage(_imageRef: string): Promise<ReadImageResult | null> {
    throw new Error(
      `GCS driver selected for private bucket "${this.bucketName}". Wire @google-cloud/storage in Priority 3.`
    );
  }

  resolveSafeFilePath(_filename: string): string | null {
    return null;
  }
}

export function createMediaStorage(
  driver: 'local' | 'gcs',
  uploadsDir: string,
  gcsBucket?: string
): MediaStorageProvider {
  if (driver === 'gcs' && gcsBucket) {
    return new CloudStorageAdapter(gcsBucket);
  }
  return new LocalDiskMediaStorage(uploadsDir);
}
