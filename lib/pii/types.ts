import type { PiiEntity } from '@/constants/pii';
import type { ReasoningConfig } from '@/lib/ai/reasoning';

export type PiiRedactionModality = 'text' | 'image' | 'pdf' | 'csv';

export type SkipPiiRedaction =
  | boolean
  | Partial<Record<PiiRedactionModality, boolean>>;

export interface PiiConfig {
  preview?: {
    includeRedactedMedia?: boolean;
  };
  analysis?: {
    scoreThreshold?: number;
  };
  text?: {
    engine?: 'presidio' | 'model';
    scoreThreshold?: number;
  };
  image?: {
    enabled?: boolean;
    entities?: PiiEntity[];
    scoreThreshold?: number;
    faces?: {
      blur: boolean;
      method?: 'auto' | 'opencv';
      detectionStrength?: number;
      blurStrength?: number;
    };
  };
  pdf?: {
    enabled?: boolean;
    entities?: PiiEntity[];
    scoreThreshold?: number;
    maxPages?: number;
  };
  csv?: {
    enabled?: boolean;
    scoreThreshold?: number;
    maxRowsPreview?: number;
    maxColumnsPreview?: number;
  };
}

export interface PiiPreviewKnobs {
  includeRedactedMedia: boolean;
  redactText: boolean;
  redactImage: boolean;
  redactPdf: boolean;
  redactCsv: boolean;
  scoreThreshold: number;
  faceBlur: boolean;
  faceMethod: 'auto' | 'opencv';
  faceDetectionStrength: number;
  faceBlurStrength: number;
}

export interface PromptMessage {
  id: string;
  content: string;
  role: 'user' | 'assistant';
  createdAt: number;
}

export interface PromptImageInput {
  url: string;
  detail?: 'auto' | 'low' | 'high';
}

export interface PromptPdfInput {
  base64: string;
  fileName?: string;
}

export interface PromptCsvInput {
  fileName: string;
  text: string;
  rowCount?: number;
  columnCount?: number;
  delimiter?: string;
}

export type PromptPrivacyMode =
  | 'legacy_plaintext'
  | 'confidential_compute'
  | 'e2ee_private_archive';

export interface PromptRequestBase {
  context?: string;
  message: PromptMessage;
  modelId: string;
  reasoning?: ReasoningConfig;
  provider: string;
  userId: string;
  chatId: string;
  noSave?: boolean;
  noPiiRedaction?: boolean;
  encryptedChatV2?: boolean;
  privacyMode?: PromptPrivacyMode;
  requireClientVerifiedInference?: boolean;
  chatPiiParameters?: Record<string, string>;
  skipPiiRedaction?: SkipPiiRedaction;
  piiEntities?: PiiEntity[];
  piiConfig?: PiiConfig;
  tools?: Array<string | { type: string }>;
  images?: PromptImageInput[];
  pdfs?: PromptPdfInput[];
  csvs?: PromptCsvInput[];
  urls?: string[];
  resultEncryption?: {
    version: 1;
    algorithm: 'xchacha20poly1305';
    key: string;
  };
}

export interface WalletAuthFields {
  walletAddress: string;
  authMessage: string;
  signature: string;
}

export type PiiPreviewRequest = PromptRequestBase & WalletAuthFields;

export interface PromptRequest extends PromptRequestBase {
  previewDigest?: string;
  previewReceipt?: string;
  piiDraftId?: string;
  piiApprovalToken?: string;
}

export interface PiiApproveRequest extends WalletAuthFields {
  draftId: string;
  clientDigest: string;
}

export interface PiiApproveResponse {
  draftId: string;
  approvalToken: string;
}

export interface PiiPreviewResponse {
  draftId: string;
  expiresAt: number;
  draftDigest: string;
  previewReceipt?: string;
  stateless?: boolean;
  previewDigestSupported?: boolean;
  encryptedChatV2?: boolean;
  preview: {
    provider: string | null;
    modelId: string;
    reasoning?: ReasoningConfig;
    cleanPrompt: string;
    contentForModel: unknown;
    normalizedTools?: Array<{ type: string }> | null;
  };
  piiParameters: Record<string, string>;
  /** Links that go to the model provider in full, next to the redacted text. */
  urls?: string[];
  /** The earlier conversation that goes with the message. */
  context?: string;
}

export type ContentPart = {
  type?: string;
  [key: string]: unknown;
};
