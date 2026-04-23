import { buildTeeEnclaveUrl } from '@/constants/api';
import { normalizeModelAndReasoningSelection } from '@/lib/ai/reasoning';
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

const coerceObjectRecord = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const normalizePiiPreviewResponse = (raw: any): PiiPreviewResponse => {
  const preview = raw?.preview ?? raw?.Preview ?? {};
  const normalizedSelection = normalizeModelAndReasoningSelection({
    modelId: preview?.modelId ?? preview?.model_id ?? '',
    reasoning: preview?.reasoning,
  });
  const piiParameters = {
    ...coerceObjectRecord(raw?.piiParameters ?? raw?.pii_parameters),
    ...coerceObjectRecord(preview?.piiParameters ?? preview?.pii_parameters),
  } as Record<string, string>;

  return {
    draftId: String(raw?.draftId ?? raw?.draft_id ?? ''),
    expiresAt: Number(raw?.expiresAt ?? raw?.expires_at ?? 0),
    draftDigest: String(raw?.draftDigest ?? raw?.draft_digest ?? ''),
    stateless: raw?.stateless === true,
    encryptedChatV2: raw?.encryptedChatV2 === true || raw?.encrypted_chat_v2 === true,
    preview: {
      provider:
        preview?.provider == null
          ? null
          : String(preview.provider),
      modelId: normalizedSelection.modelId,
      reasoning: normalizedSelection.reasoning,
      cleanPrompt: String(preview?.cleanPrompt ?? preview?.clean_prompt ?? ''),
      contentForModel: preview?.contentForModel ?? preview?.content_for_model ?? '',
      normalizedTools:
        (preview?.normalizedTools ?? preview?.normalized_tools ?? null) as
          | Array<{ type: string }>
          | null,
    },
    piiParameters,
  };
};

export const normalizePiiApproveResponse = (raw: any): PiiApproveResponse => ({
  draftId: String(raw?.draftId ?? raw?.draft_id ?? ''),
  approvalToken: String(raw?.approvalToken ?? raw?.approval_token ?? ''),
});

export async function piiPreview(
  payload: PiiPreviewRequest,
  options: PiiRequestOptions = {}
): Promise<PiiPreviewResponse> {
  const url = buildTeeEnclaveUrl('/pii/preview');
  if (!url) {
    throw new Error('TEE enclave URL not configured');
  }

  const body = JSON.stringify(payload);

  const res = await fetch(url, {
    method: 'POST',
    headers: buildApiHeaders(payload.walletAddress, options.requestId),
    body,
  });

  if (!res.ok) {
    await handleErrorResponse(res);
  }

  return normalizePiiPreviewResponse(await parseJson<any>(res));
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

  return normalizePiiApproveResponse(await parseJson<any>(res));
}
