/**
 * Attachment Utilities
 * Handles file picking and conversion for chat attachments
 */

import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import {
  MAX_VISION_IMAGE_BYTES,
  MAX_PDF_BYTES,
  MAX_VISION_IMAGES,
} from '@/constants/api';

export type AttachmentType = 'image' | 'pdf';

export interface Attachment {
  name: string;
  type: AttachmentType;
  dataUrl: string;
  mimeType: string;
  size?: number; // Optional, for UI display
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
  const response = await fetch(uri);
  const blob = await response.blob();
  
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Pick images from library
 */
export async function pickImages(): Promise<Attachment[]> {
  try {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      throw new Error('Permission to access photos was denied');
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsMultipleSelection: true,
      quality: 0.8,
    });

    if (result.canceled) {
      return [];
    }

    const attachments: Attachment[] = [];

    for (const asset of result.assets.slice(0, MAX_VISION_IMAGES)) {
      const dataUrl = await uriToBase64(asset.uri, 'image/jpeg');
      
      // Validate size
      if (estimateDataUriBytes(dataUrl) > MAX_VISION_IMAGE_BYTES) {
        console.warn(`Image ${asset.fileName} is too large, skipping`);
        continue;
      }

      attachments.push({
        name: asset.fileName || 'image.jpg',
        type: 'image',
        dataUrl,
        mimeType: 'image/jpeg',
      });
    }

    return attachments;
  } catch (error) {
    console.error('Error picking images:', error);
    throw error;
  }
}

/**
 * Pick PDF documents
 */
export async function pickDocuments(): Promise<Attachment[]> {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      multiple: true,
    });

    if (result.canceled) {
      return [];
    }

    const attachments: Attachment[] = [];

    for (const asset of result.assets) {
      if (!asset.uri) continue;

      const dataUrl = await uriToBase64(asset.uri, 'application/pdf');
      
      // Validate size
      if (estimateDataUriBytes(dataUrl) > MAX_PDF_BYTES) {
        console.warn(`PDF ${asset.name} is too large, skipping`);
        continue;
      }

      attachments.push({
        name: asset.name,
        type: 'pdf',
        dataUrl,
        mimeType: 'application/pdf',
      });
    }

    return attachments;
  } catch (error) {
    console.error('Error picking documents:', error);
    throw error;
  }
}

/**
 * Pick files (images or PDFs)
 */
export async function pickFiles(): Promise<Attachment[]> {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/*', 'application/pdf'],
      multiple: true,
    });

    if (result.canceled) {
      return [];
    }

    const attachments: Attachment[] = [];

    for (const asset of result.assets) {
      if (!asset.uri) continue;

      const mimeType = asset.mimeType || 'application/octet-stream';
      const isImage = mimeType.startsWith('image/');
      const isPdf = mimeType === 'application/pdf';

      if (!isImage && !isPdf) continue;

      const dataUrl = await uriToBase64(asset.uri, mimeType);
      
      // Validate size
      const maxSize = isImage ? MAX_VISION_IMAGE_BYTES : MAX_PDF_BYTES;
      if (estimateDataUriBytes(dataUrl) > maxSize) {
        console.warn(`File ${asset.name} is too large, skipping`);
        continue;
      }

      attachments.push({
        name: asset.name,
        type: isImage ? 'image' : 'pdf',
        dataUrl,
        mimeType,
      });
    }

    return attachments;
  } catch (error) {
    console.error('Error picking files:', error);
    throw error;
  }
}

