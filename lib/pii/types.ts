import type { PiiEntity } from '@/constants/pii';

export type PiiRedactionModality = 'text' | 'image' | 'pdf';

export type SkipPiiRedaction =
  | boolean
  | Partial<Record<PiiRedactionModality, boolean>>;

export interface PiiConfig {
  preview?: {
    includeRedactedMedia?: boolean;
  };
  image?: {
    scoreThreshold?: number;
    faces?: {
      blur: boolean;
      method?: 'auto' | 'opencv';
      detectionStrength?: number;
      blurStrength?: number;
    };
  };
  pdf?: {
    scoreThreshold?: number;
    maxPages?: number;
  };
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

export interface PromptRequestBase {
  context?: string;
  message: PromptMessage;
  modelId: string;
  provider: string;
  userId: string;
  chatId: string;
  noSave?: boolean;
  noPiiRedaction?: boolean;
  skipPiiRedaction?: SkipPiiRedaction;
  piiEntities?: PiiEntity[];
  piiConfig?: PiiConfig;
  tools?: Array<string | { type: string }>;
  images?: PromptImageInput[];
  pdfs?: PromptPdfInput[];
  urls?: string[];
}

export interface WalletAuthFields {
  walletAddress: string;
  authMessage: string;
  signature: string;
}

export type PiiPreviewRequest = PromptRequestBase & WalletAuthFields;

export interface PromptRequest extends PromptRequestBase {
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
  draftDigest: string;
  preview?: {
    contentForModel?: unknown;
    [key: string]: unknown;
  };
  piiParameters?: Record<string, string>;
}

export type ContentPart = {
  type?: string;
  [key: string]: unknown;
};
