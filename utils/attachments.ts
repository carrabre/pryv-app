/**
 * Attachment Utilities
 * Handles file picking and conversion for chat attachments
 */

import { Image } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import {
  MAX_VISION_IMAGE_BYTES,
  MAX_VISION_IMAGE_MB,
  MAX_PDF_BYTES,
  MAX_VISION_IMAGE_PIXELS,
  MAX_VISION_IMAGES,
} from '@/constants/api';
import { buildCsvAttachmentMetadata } from '@/utils/csv';
import { deleteTemporaryMedia } from '@/utils/temporaryMedia';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type AttachmentType = 'image' | 'pdf' | 'csv' | 'video';

export interface Attachment {
  name: string;
  type: AttachmentType;
  dataUrl?: string;
  uri?: string;
  text?: string;
  rowCount?: number;
  columnCount?: number;
  delimiter?: string;
  mimeType: string;
  size?: number; // Optional, for UI display
  /**
   * True when we had to re-encode/resize the original asset to fit under the limit.
   */
  wasCompressed?: boolean;
  originalSize?: number;
}

export interface PickResult {
  attachments: Attachment[];
  warnings: string[];
}


function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  const fixed = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(fixed)} ${units[i]}`;
}

function fallbackFileName(uri: string, fallback: string): string {
  const last = uri.split('/').pop();
  if (!last) return fallback;
  const clean = last.split('?')[0];
  return clean && clean.includes('.') ? clean : fallback;
}

function isLikelyVideoFile(name: string): boolean {
  return /\.(mp4|mov|m4v|avi|mkv|webm)$/i.test(name);
}

function isLikelyCsvFile(name: string): boolean {
  return /\.csv$/i.test(name);
}

async function resolveFileSize(uri: string, reportedSize?: number | null): Promise<number | undefined> {
  if (typeof reportedSize === 'number' && Number.isFinite(reportedSize)) {
    return reportedSize;
  }
  try {
    const info = await FileSystem.getInfoAsync(uri, { size: true });
    if (info.exists && typeof info.size === 'number') {
      return info.size;
    }
  } catch {
    // Best-effort only.
  }
  return undefined;
}

async function uriToUtf8(uri: string): Promise<string> {
  return FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.UTF8,
  });
}

export async function readCsvAttachment(options: {
  uri: string;
  fileName: string;
  mimeType?: string;
  reportedSize?: number | null;
}): Promise<Attachment> {
  const text = await uriToUtf8(options.uri);
  const metadata = buildCsvAttachmentMetadata(text);
  const size = await resolveFileSize(options.uri, options.reportedSize);

  return {
    name: options.fileName,
    type: 'csv',
    uri: options.uri,
    text: metadata.text,
    rowCount: metadata.rowCount,
    columnCount: metadata.columnCount,
    delimiter: metadata.delimiter,
    mimeType: options.mimeType || 'text/csv',
    size,
  };
}

/**
 * NOTE:
 * - For iOS screenshots, `quality` is ignored if the library returns PNG.
 * - `preferredAssetRepresentationMode: 'compatible'` encourages iOS to hand back a more compatible
 *   representation (often JPEG) which is dramatically smaller and avoids HTTP 413 payload errors.
 */
function defaultImageExtension(mimeType: string | undefined): string {
  const mt = (mimeType || '').toLowerCase();
  if (mt.includes('png')) return 'png';
  if (mt.includes('webp')) return 'webp';
  if (mt.includes('heic') || mt.includes('heif')) return 'heic';
  return 'jpg';
}

function toDataUrlFromBase64(base64: string, mimeType: string): string {
  return `data:${mimeType};base64,${base64}`;
}

function stripDataUrlHeader(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

/**
 * Estimate data URI size in bytes
 */
export function estimateDataUriBytes(dataUri: string): number {
  const base64 = dataUri.split(',')[1] || dataUri;
  return (base64.length * 3) / 4;
}

/**
 * Convert file URI to base64 data URL
 */
async function uriToBase64(uri: string, mimeType: string): Promise<string> {
  if (uri.startsWith('data:')) {
    return uri;
  }

  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });

  return toDataUrlFromBase64(base64, mimeType);
}

/** The size of a picture in pixels, for pickers that do not say. */
const imageSize = (uri: string) =>
  new Promise<{ width?: number; height?: number }>((resolve) => {
    Image.getSize(uri, (width, height) => resolve({ width, height }), () => resolve({}));
  });

const pixelsOf = ({ width, height }: { width?: number; height?: number }) => (width ?? 0) * (height ?? 0);

async function compressImageToDataUrl(options: {
  uri: string;
  originalMimeType?: string;
  originalFileName?: string | null;
  maxBytes: number;
  width?: number;
  height?: number;
}): Promise<{ dataUrl: string; mimeType: string; estimatedBytes: number; attempts: number }> {
  const { uri, originalMimeType, originalFileName, maxBytes, width, height } = options;

  // IMPORTANT: expo-image-manipulator is a native module. If the dev client binary wasn't rebuilt
  // after installing it, *attempting* to import the JS module can still trigger a "Cannot find native module"
  // error. So we first check for the native module safely, then import JS only when present.
  const native = requireOptionalNativeModule('ExpoImageManipulator');
  // Some environments expose a proxy object even when the actual native implementation isn't present.
  // Validate the expected surface area before proceeding.
  if (!native || typeof (native as any).manipulate !== 'function') {
    throw new Error(
      "Image compression isn't available in this build (missing native module 'ExpoImageManipulator'). Rebuild the dev client."
    );
  }

  // Safe to import after native presence check.
  const mod = require('expo-image-manipulator');
  const manipulateAsync: any = mod?.manipulateAsync;
  const SaveFormat: any = mod?.SaveFormat;
  if (typeof manipulateAsync !== 'function' || !SaveFormat) {
    throw new Error("Image compression module is unavailable. Please rebuild the dev client.");
  }

  // Strategy:
  // - Always output JPEG (smaller than PNG for screenshots).
  // - Resize down if needed (largest dimension cap shrinks each attempt).
  // - Reduce JPEG compress factor across attempts.
  const compressFactors = [0.7, 0.55, 0.4, 0.3];
  const maxDims = [1920, 1600, 1280, 1024];

  let lastDataUrl = '';
  let lastSize = Infinity;
  for (let i = 0; i < Math.min(compressFactors.length, maxDims.length); i++) {
    const maxDim = maxDims[i];
    const compress = compressFactors[i];

    // Never larger than the picture is: a long screenshot is narrower than maxDim.
    const pixels = pixelsOf({ width, height });
    const targetWidth = pixels
      ? Math.floor(Math.min(width!, maxDim, width! * Math.sqrt(MAX_VISION_IMAGE_PIXELS / pixels)))
      : undefined;

    const manipulated = await manipulateAsync(
      uri,
      targetWidth && targetWidth < width! ? [{ resize: { width: targetWidth } }] : [],
      {
        compress,
        format: SaveFormat.JPEG,
        base64: true,
      }
    );

    await deleteTemporaryMedia([manipulated]);

    const base64 = manipulated.base64 || '';
    const mimeType = 'image/jpeg';
    const dataUrl = toDataUrlFromBase64(base64, mimeType);
    const estimatedBytes = estimateDataUriBytes(dataUrl);

    lastDataUrl = dataUrl;
    lastSize = estimatedBytes;

    if (estimatedBytes <= maxBytes) {
      return { dataUrl, mimeType, estimatedBytes, attempts: i + 1 };
    }
  }


  return { dataUrl: lastDataUrl, mimeType: 'image/jpeg', estimatedBytes: lastSize, attempts: compressFactors.length };
}

/**
 * Pick images from library
 */
export async function pickImages(): Promise<PickResult> {
  let copies: { uri: string }[] = [];
  try {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      throw new Error('Permission to access photos was denied');
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      // Use string values for broad compatibility across expo-image-picker versions.
      mediaTypes: ['images'] as any,
      allowsMultipleSelection: true,
      base64: true,
      quality: 0.5,
      preferredAssetRepresentationMode: 'compatible' as any,
    });

    if (result.canceled) {
      return { attachments: [], warnings: [] };
    }
    copies = result.assets;

    const attachments: Attachment[] = [];
    const warnings: string[] = [];
    let skippedAfterCompress = 0;
    if (result.assets.length > MAX_VISION_IMAGES) {
      warnings.push(`Only the first ${MAX_VISION_IMAGES} of ${result.assets.length} images were added. The others were skipped.`);
    }

    for (const asset of result.assets.slice(0, MAX_VISION_IMAGES)) {
      const originalMimeType = asset.mimeType || 'image/jpeg';
      const originalDataUrl = asset.base64
        ? toDataUrlFromBase64(asset.base64, originalMimeType)
        : await uriToBase64(asset.uri, originalMimeType);
      const originalEstimatedBytes = estimateDataUriBytes(originalDataUrl);

      let dataUrl = originalDataUrl;
      let mimeType = originalMimeType;
      let wasCompressed = false;
      let estimatedBytes = originalEstimatedBytes;
      
      // Validate size
      if (estimatedBytes > MAX_VISION_IMAGE_BYTES || pixelsOf(asset) > MAX_VISION_IMAGE_PIXELS) {
        // Auto-compress (especially important for PNG screenshots on iOS where ImagePicker.quality is ignored).
        const compressed = await compressImageToDataUrl({
          uri: asset.uri,
          originalMimeType,
          originalFileName: asset.fileName,
          maxBytes: MAX_VISION_IMAGE_BYTES,
          width: asset.width,
          height: asset.height,
        });
        dataUrl = compressed.dataUrl;
        mimeType = compressed.mimeType;
        estimatedBytes = compressed.estimatedBytes;
        wasCompressed = true;

        warnings.push(
          `Auto-compressed "${asset.fileName || 'image'}" (${formatBytes(originalEstimatedBytes)} → ${formatBytes(
            estimatedBytes
          )}).`
        );

        if (estimatedBytes > MAX_VISION_IMAGE_BYTES) {
          skippedAfterCompress += 1;
          warnings.push(
            `"${asset.fileName || 'image'}" is still too large after compression (${formatBytes(
              estimatedBytes
            )} > ${MAX_VISION_IMAGE_MB}MB). Skipped.`
          );
          continue;
        }
      }

      attachments.push({
        name:
          asset.fileName
            ? wasCompressed
              ? asset.fileName.replace(/\.\w+$/, '.jpg')
              : asset.fileName
            : `image.${defaultImageExtension(mimeType)}`,
        type: 'image',
        dataUrl,
        mimeType,
        size: asset.fileSize || estimatedBytes,
        wasCompressed: wasCompressed || undefined,
        originalSize: wasCompressed ? originalEstimatedBytes : undefined,
      });
    }

    if (attachments.length === 0 && result.assets.length > 0 && skippedAfterCompress > 0) {
      throw new Error(
        `Selected image is too large. Tried auto-compressing, but it still exceeds the ${MAX_VISION_IMAGE_MB}MB limit.`
      );
    }

    return { attachments, warnings };
  } finally {
    await deleteTemporaryMedia(copies);
  }
}

/**
 * Take a photo with the device camera (iOS-only usage in UI)
 */
export async function takePhoto(): Promise<PickResult> {
  let copies: { uri: string }[] = [];
  try {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      throw new Error('Permission to access camera was denied');
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'] as any,
      base64: true,
      quality: 0.5,
      preferredAssetRepresentationMode: 'compatible' as any,
    });

    if (result.canceled) {
      return { attachments: [], warnings: [] };
    }
    copies = result.assets;

    const asset = result.assets?.[0];
    if (!asset) return { attachments: [], warnings: [] };

    const originalMimeType = asset.mimeType || 'image/jpeg';
    const originalDataUrl = asset.base64
      ? toDataUrlFromBase64(asset.base64, originalMimeType)
      : await uriToBase64(asset.uri, originalMimeType);
    const originalEstimatedBytes = estimateDataUriBytes(originalDataUrl);

    let dataUrl = originalDataUrl;
    let mimeType = originalMimeType;
    let wasCompressed = false;
    let estimatedBytes = originalEstimatedBytes;
    const warnings: string[] = [];

    if (estimatedBytes > MAX_VISION_IMAGE_BYTES || pixelsOf(asset) > MAX_VISION_IMAGE_PIXELS) {
      const compressed = await compressImageToDataUrl({
        uri: asset.uri,
        originalMimeType,
        originalFileName: asset.fileName,
        maxBytes: MAX_VISION_IMAGE_BYTES,
        width: asset.width,
        height: asset.height,
      });
      dataUrl = compressed.dataUrl;
      mimeType = compressed.mimeType;
      estimatedBytes = compressed.estimatedBytes;
      wasCompressed = true;

      warnings.push(
        `Auto-compressed "${asset.fileName || 'photo'}" (${formatBytes(originalEstimatedBytes)} → ${formatBytes(
          estimatedBytes
        )}).`
      );

      if (estimatedBytes > MAX_VISION_IMAGE_BYTES) {
        throw new Error(
          `Captured photo is too large. Tried auto-compressing, but it still exceeds the ${MAX_VISION_IMAGE_MB}MB limit.`
        );
      }
    }

    return {
      attachments: [
        {
          name: asset.fileName ? asset.fileName.replace(/\.\w+$/, '.jpg') : `photo.${defaultImageExtension(mimeType)}`,
          type: 'image',
          dataUrl,
          mimeType,
          size: asset.fileSize || estimatedBytes,
          wasCompressed: wasCompressed || undefined,
          originalSize: wasCompressed ? originalEstimatedBytes : undefined,
        },
      ],
      warnings,
    };
  } finally {
    await deleteTemporaryMedia(copies);
  }
}

/**
 * Pick PDF documents
 */
export async function pickDocuments(): Promise<PickResult> {
  let copies: { uri: string }[] = [];
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      multiple: true,
    });

    if (result.canceled) {
      return { attachments: [], warnings: [] };
    }
    copies = result.assets;

    const attachments: Attachment[] = [];
    const warnings: string[] = [];

    for (const asset of result.assets) {
      if (!asset.uri) continue;

      const dataUrl = await uriToBase64(asset.uri, 'application/pdf');
      
      // Validate size
      if (estimateDataUriBytes(dataUrl) > MAX_PDF_BYTES) {
        warnings.push(`"${asset.name}" is too large and was skipped.`);
        continue;
      }

      attachments.push({
        name: asset.name,
        type: 'pdf',
        dataUrl,
        mimeType: 'application/pdf',
      });
    }

    return { attachments, warnings };
  } finally {
    await deleteTemporaryMedia(copies);
  }
}

const CSV_MIME_TYPES = ['text/csv', 'text/comma-separated-values', 'application/csv'] as const;

/**
 * Pick files (images, PDFs, or CSVs)
 */
export async function pickFiles(): Promise<PickResult> {
  let copies: { uri: string }[] = [];
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/*', 'application/pdf', ...CSV_MIME_TYPES],
      multiple: true,
    });

    if (result.canceled) {
      return { attachments: [], warnings: [] };
    }
    copies = result.assets;

    const attachments: Attachment[] = [];
    const warnings: string[] = [];

    for (const asset of result.assets) {
      if (!asset.uri) continue;

      const mimeType = asset.mimeType || 'application/octet-stream';
      const fileName = asset.name || fallbackFileName(asset.uri, 'file');
      const normalizedMimeType = mimeType.toLowerCase();
      const isImage = normalizedMimeType.startsWith('image/');
      const isPdf = normalizedMimeType === 'application/pdf';
      const isCsv =
        (CSV_MIME_TYPES as readonly string[]).includes(normalizedMimeType) ||
        isLikelyCsvFile(fileName);
      const isVideo =
        normalizedMimeType.startsWith('video/') ||
        (normalizedMimeType === 'application/octet-stream' && isLikelyVideoFile(fileName));

      if (isVideo) throw new Error('Video redaction is unavailable.');
      if (!isImage && !isPdf && !isCsv) continue;

      if (isCsv) {
        attachments.push(
          await readCsvAttachment({
            uri: asset.uri,
            fileName,
            mimeType: 'text/csv',
            reportedSize: (asset as any).size ?? (asset as any).fileSize,
          })
        );
        continue;
      }

      let dataUrl = await uriToBase64(asset.uri, mimeType);
      let effectiveMimeType = mimeType;
      let wasCompressed = false;
      const originalEstimatedBytes = estimateDataUriBytes(dataUrl);
      let estimatedBytes = originalEstimatedBytes;
      
      // Validate size
      const maxSize = isImage ? MAX_VISION_IMAGE_BYTES : MAX_PDF_BYTES;
      const size = isImage ? await imageSize(asset.uri) : {};
      if (estimatedBytes > maxSize || pixelsOf(size) > MAX_VISION_IMAGE_PIXELS) {
        if (isImage) {
          const compressed = await compressImageToDataUrl({
            uri: asset.uri,
            originalMimeType: mimeType,
            originalFileName: fileName,
            maxBytes: maxSize,
            ...size,
          });
          dataUrl = compressed.dataUrl;
          effectiveMimeType = compressed.mimeType;
          estimatedBytes = compressed.estimatedBytes;
          wasCompressed = true;

          warnings.push(
            `Auto-compressed "${fileName}" (${formatBytes(originalEstimatedBytes)} → ${formatBytes(estimatedBytes)}).`
          );

          if (estimatedBytes > maxSize) {
            warnings.push(`"${fileName}" is still too large after compression and was skipped.`);
            continue;
          }
        } else {
          warnings.push(`"${fileName}" is too large and was skipped.`);
          continue;
        }
      }

      attachments.push({
        name: isImage && wasCompressed ? fileName.replace(/\.\w+$/, '.jpg') : fileName,
        type: isImage ? 'image' : 'pdf',
        dataUrl,
        mimeType: isImage ? effectiveMimeType : mimeType,
        size: isImage ? estimatedBytes : undefined,
        wasCompressed: isImage && wasCompressed ? true : undefined,
        originalSize: isImage && wasCompressed ? originalEstimatedBytes : undefined,
      });
    }

    return { attachments, warnings };
  } finally {
    await deleteTemporaryMedia(copies);
  }
}
