import { buildTeeEnclaveUrl } from '@/constants/api';
import { buildApiHeaders, ChatSDKError } from '@/utils/api';
import type { PiiApproveRequest, PiiApproveResponse, PiiPreviewRequest, PiiPreviewResponse } from '@/lib/pii/types';

interface PiiRequestOptions {
  requestId?: string;
}

const parseJson = async <T>(res: Response): Promise<T> => {
  const raw = await res.text();
  if (!raw) {
    return {} as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new ChatSDKError('invalid_json', 'PII response was not valid JSON');
  }
};

const handleErrorResponse = async (res: Response) => {
  const errorPayload = await parseJson<{ code?: string; cause?: string; message?: string }>(res);
  const code = errorPayload?.code || 'http_error';
  const message = errorPayload?.cause || errorPayload?.message || `HTTP ${res.status}`;
  throw new ChatSDKError(code, message);
};

export async function piiPreview(
  payload: PiiPreviewRequest,
  options: PiiRequestOptions = {}
): Promise<PiiPreviewResponse> {
  const url = buildTeeEnclaveUrl('/pii/preview');
  if (!url) {
    throw new Error('TEE enclave URL not configured');
  }

  const body = JSON.stringify(payload);
  console.log('🛡️ [PII] Preview request:', {
    url,
    requestId: options.requestId,
    bodyBytes: body.length,
    hasImages: Boolean((payload as any)?.images?.length),
    imageCount: (payload as any)?.images?.length || 0,
    hasPdfs: Boolean((payload as any)?.pdfs?.length),
    pdfCount: (payload as any)?.pdfs?.length || 0,
    modelId: (payload as any)?.modelId,
    provider: (payload as any)?.provider,
  });

  const res = await fetch(url, {
    method: 'POST',
    headers: buildApiHeaders(payload.walletAddress, options.requestId),
    body,
  });

  if (!res.ok) {
    console.warn('🛡️ [PII] Preview failed:', { status: res.status, statusText: res.statusText });
    await handleErrorResponse(res);
  }

  return parseJson<PiiPreviewResponse>(res);
}

export async function piiApprove(
  payload: PiiApproveRequest,
  options: PiiRequestOptions = {}
): Promise<PiiApproveResponse> {
  const url = buildTeeEnclaveUrl('/pii/approve');
  if (!url) {
    throw new Error('TEE enclave URL not configured');
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: buildApiHeaders(payload.walletAddress, options.requestId),
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    await handleErrorResponse(res);
  }

  return parseJson<PiiApproveResponse>(res);
}
