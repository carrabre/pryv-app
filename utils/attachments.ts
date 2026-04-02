/**
 * Attachment Utilities
 * Handles file picking and conversion for chat attachments
 */

import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import {
  MAX_VISION_IMAGE_BYTES,
  MAX_VISION_IMAGE_MB,
  MAX_PDF_BYTES,
  MAX_VISION_IMAGES,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_MB,
  MAX_VIDEO_FILES,
} from '@/constants/api';
import { buildCsvAttachmentMetadata } from '@/utils/csv';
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

    const shouldResize =
      (typeof width === 'number' && Number.isFinite(width) && width > maxDim) ||
      (typeof height === 'number' && Number.isFinite(height) && height > maxDim);

    const manipulated = await manipulateAsync(
      uri,
      shouldResize ? [{ resize: { width: maxDim } }] : [],
      {
        compress,
        format: SaveFormat.JPEG,
        base64: true,
      }
    );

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

  console.warn('🖼️ [ATTACHMENTS] Auto-compress failed to reach target size', {
    fileName: originalFileName,
    originalMimeType,
    maxBytes,
    maxHuman: `${MAX_VISION_IMAGE_MB}MB`,
    originalDimensions: width && height ? `${width}x${height}` : undefined,
    finalEstimatedBytes: lastSize,
    finalEstimatedHuman: formatBytes(lastSize),
  });

  return { dataUrl: lastDataUrl, mimeType: 'image/jpeg', estimatedBytes: lastSize, attempts: compressFactors.length };
}

/**
 * Pick images from library
 */
export async function pickImages(): Promise<PickResult> {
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

    const attachments: Attachment[] = [];
    const warnings: string[] = [];
    let skippedAfterCompress = 0;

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
      if (estimatedBytes > MAX_VISION_IMAGE_BYTES) {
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
  } catch (error) {
    console.error('Error picking images:', error);
    throw error;
  }
}

/**
 * Pick videos from library
 */
export async function pickVideos(): Promise<PickResult> {
  try {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      throw new Error('Permission to access photos was denied');
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'] as any,
      allowsMultipleSelection: false,
    });

    if (result.canceled) {
      return { attachments: [], warnings: [] };
    }

    const asset = result.assets?.[0];
    if (!asset) return { attachments: [], warnings: [] };

    const size = await resolveFileSize(asset.uri, asset.fileSize ?? (asset as any).size);
    if (typeof size === 'number' && size > MAX_VIDEO_BYTES) {
      throw new Error(
        `Selected video is too large (${formatBytes(size)} > ${MAX_VIDEO_MB}MB).`
      );
    }

    const mimeType = asset.mimeType || 'video/mp4';
    const name = asset.fileName || fallbackFileName(asset.uri, 'video.mp4');

    return {
      attachments: [
        {
          name,
          type: 'video',
          uri: asset.uri,
          mimeType,
          size,
        },
      ],
      warnings: [],
    };
  } catch (error) {
    console.error('Error picking videos:', error);
    throw error;
  }
}

/**
 * Take a photo with the device camera (iOS-only usage in UI)
 */
export async function takePhoto(): Promise<PickResult> {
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

    if (estimatedBytes > MAX_VISION_IMAGE_BYTES) {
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
        console.warn(`Captured photo ${asset.fileName || asset.uri} is still too large after compression`, {
          maxBytes: MAX_VISION_IMAGE_BYTES,
          maxHuman: `${MAX_VISION_IMAGE_MB}MB`,
          estimatedBytes,
          estimatedHuman: formatBytes(estimatedBytes),
        fileSize: asset.fileSize,
        width: asset.width,
        height: asset.height,
          mimeType,
        });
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
  } catch (error) {
    console.error('Error taking photo:', error);
    throw error;
  }
}

/**
 * Pick PDF documents
 */
export async function pickDocuments(): Promise<PickResult> {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      multiple: true,
    });

    if (result.canceled) {
      return { attachments: [], warnings: [] };
    }

    const attachments: Attachment[] = [];
    const warnings: string[] = [];

    for (const asset of result.assets) {
      if (!asset.uri) continue;

      const dataUrl = await uriToBase64(asset.uri, 'application/pdf');
      
      // Validate size
      if (estimateDataUriBytes(dataUrl) > MAX_PDF_BYTES) {
        console.warn(`PDF ${asset.name} is too large, skipping`);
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
  } catch (error) {
    console.error('Error picking documents:', error);
    throw error;
  }
}

/**
 * Pick files (images, PDFs, CSVs, or videos)
 */
export async function pickFiles(): Promise<PickResult> {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/*', 'application/pdf', 'text/csv', 'video/*'],
      multiple: true,
    });

    if (result.canceled) {
      return { attachments: [], warnings: [] };
    }

    const attachments: Attachment[] = [];
    const warnings: string[] = [];
    let oversizedVideoCount = 0;
    let videoCount = 0;

    for (const asset of result.assets) {
      if (!asset.uri) continue;

      const mimeType = asset.mimeType || 'application/octet-stream';
      const fileName = asset.name || fallbackFileName(asset.uri, 'file');
      const isImage = mimeType.startsWith('image/');
      const isPdf = mimeType === 'application/pdf';
      const isCsv = mimeType === 'text/csv' || isLikelyCsvFile(fileName);
      const isVideo =
        mimeType.startsWith('video/') ||
        (mimeType === 'application/octet-stream' && isLikelyVideoFile(fileName));

      if (!isImage && !isPdf && !isCsv && !isVideo) continue;

      if (isVideo) {
        if (videoCount >= MAX_VIDEO_FILES) {
          warnings.push(`Only ${MAX_VIDEO_FILES} video attachment is allowed; skipped "${fileName}".`);
          continue;
        }
        const size = await resolveFileSize(asset.uri, (asset as any).size ?? (asset as any).fileSize);
        if (typeof size === 'number' && size > MAX_VIDEO_BYTES) {
          oversizedVideoCount += 1;
          warnings.push(`"${fileName}" is too large and was skipped.`);
          continue;
        }

        videoCount += 1;
        attachments.push({
          name: fileName,
          type: 'video',
          uri: asset.uri,
          mimeType: mimeType === 'application/octet-stream' ? 'video/mp4' : mimeType,
          size,
        });
        continue;
      }

      if (isCsv) {
        attachments.push(
          await readCsvAttachment({
            uri: asset.uri,
            fileName,
            mimeType: mimeType === 'application/octet-stream' ? 'text/csv' : mimeType,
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
      if (estimatedBytes > maxSize) {
        if (isImage) {
          const compressed = await compressImageToDataUrl({
            uri: asset.uri,
            originalMimeType: mimeType,
            originalFileName: fileName,
            maxBytes: maxSize,
            // DocumentPicker doesn't always provide width/height; omit when unknown.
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
          console.warn(`File ${fileName} is too large, skipping`);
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

    if (attachments.length === 0 && oversizedVideoCount > 0) {
      throw new Error(
        `Selected video is too large. It exceeds the ${MAX_VIDEO_MB}MB limit.`
      );
    }

    return { attachments, warnings };
  } catch (error) {
    console.error('Error picking files:', error);
    throw error;
  }
}
