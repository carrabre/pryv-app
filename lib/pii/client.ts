import {
  assertInferenceAllowed,
  assertPlaintextInferenceAllowed,
  assertPreviewBinding,
  isVerifiedOnlyBuild,
  resolvePiiLabels,
} from './inferencePolicy';
import { buildTeeEnclaveUrl } from '@/constants/api';
import { normalizeModelAndReasoningSelection } from '@/lib/ai/reasoning';
import { SealedError } from '@/lib/sealed/bytes';
import { SealedOutcomeUnknownError, sealedTeeFetch } from '@/lib/sealedTransport';
import { buildApiHeaders, ChatSDKError } from '@/utils/api';
import { getPiiPreviewContentParts } from '@/utils/piiPreview';
import type { PiiApproveRequest, PiiApproveResponse, PiiPreviewRequest, PiiPreviewResponse } from '@/lib/pii/types';

interface PiiRequestOptions {
  requestId?: string;
}

type TextResponse = { ok: boolean; status: number; text(): Promise<string> };

const parseJson = async <T>(res: TextResponse): Promise<T> => {
  const raw = await res.text();
  if (!raw) {
    return {} as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new ChatSDKError('invalid_json', 'PII response was not valid JSON');
  }
};

const handleErrorResponse = async (res: TextResponse) => {
  // A server in front of the enclave may answer with an error page instead of JSON.
  const errorPayload = await parseJson<{ code?: string; error?: unknown }>(res).catch(() => null);
  const code = errorPayload?.code || 'http_error';
  // The enclave's text names the reason, such as a limit. The user sees it as it is.
  const reason = errorPayload?.error;
  const message = typeof reason === 'string' && reason ? reason : `PII request failed (HTTP ${res.status}).`;
  throw new ChatSDKError(code, message);
};

const coerceObjectRecord = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

// Verified-only builds send previews only through the sealed channel and never call /pii/approve.
async function postToTee(path: '/pii/preview' | '/pii/approve', headers: HeadersInit, body: string): Promise<TextResponse> {
  if (isVerifiedOnlyBuild()) {
    try {
      return await sealedTeeFetch({ method: 'POST', path, headers: headers as Record<string, string>, body });
    } catch (error) {
      // A plaintext refusal is unauthenticated: report its status and code as text, never act on them.
      if (error instanceof SealedOutcomeUnknownError && error.status !== undefined) {
        throw new ChatSDKError('SEALED_REQUEST_FAILED', `PII request failed (HTTP ${error.status}${error.plaintextCode ? ` ${error.plaintextCode}` : ''}).`);
      }
      if (error instanceof SealedError) {
        throw new ChatSDKError('SEALED_VERIFICATION_FAILED', `The inference service could not be verified (${error.reason}).`);
      }
      throw error;
    }
  }
  assertPlaintextInferenceAllowed();
  const url = buildTeeEnclaveUrl(path);
  if (!url) {
    throw new Error('TEE enclave URL not configured');
  }
  return fetch(url, { method: 'POST', redirect: 'error', headers, body });
}

/** What the model gets besides the text. Left out by an enclave that does not say. */
const sentAlongside = ({ urls, context }: any): Pick<PiiPreviewResponse, 'urls' | 'context'> => ({
  ...(urls === undefined ? {} : { urls: (Array.isArray(urls) ? urls : []).filter((url) => typeof url === 'string') }),
  ...(context === undefined ? {} : { context: String(context ?? '').trim() }),
});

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
    previewReceipt: raw?.previewReceipt ?? raw?.preview_receipt ?? undefined,
    draftDigest: String(raw?.draftDigest ?? raw?.draft_digest ?? ''),
    stateless: raw?.stateless === true,
    previewDigestSupported: (raw?.previewDigestSupported ?? raw?.preview_digest_supported) === true,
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
    ...sentAlongside(preview),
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
  assertInferenceAllowed(payload);
  const res = await postToTee(
    '/pii/preview',
    buildApiHeaders(payload.walletAddress, options.requestId),
    JSON.stringify(payload)
  );

  if (!res.ok) {
    await handleErrorResponse(res);
  }

  const raw = await parseJson<any>(res);
  const preview = normalizePiiPreviewResponse(raw);
  if ((raw?.preview?.modelId ?? raw?.preview?.model_id) !== payload.modelId) {
    throw new Error('The preview service changed the model. Select a model and refresh.');
  }
  assertPreviewBinding(payload, preview);
  // The enclave returns every label that came with a value, also one that hides nothing here because
  // its type is now off. Only a label that stands in the message counts as hidden.
  const shown = JSON.stringify([preview.preview.cleanPrompt, getPiiPreviewContentParts(preview).map((part) => part.text)]);
  const isHidden = (label: string) => !Object.hasOwn(payload.chatPiiParameters ?? {}, label) || shown.includes(label);
  return {
    // An older enclave does not say what else it sends: then the request itself does.
    urls: payload.urls ?? [],
    context: payload.context ?? '',
    ...preview,
    piiParameters: Object.fromEntries(
      Object.entries(resolvePiiLabels(preview.piiParameters, {}) ?? {}).filter(([label]) => isHidden(label))
    ),
  };
}

export async function piiApprove(
  payload: PiiApproveRequest,
  options: PiiRequestOptions = {}
): Promise<PiiApproveResponse> {
  // Verified-only builds use the stateless encrypted chat V2 preview digest and receipt instead.
  if (isVerifiedOnlyBuild()) throw new Error('Verified-only builds approve previews with the encrypted chat receipt.');
  assertInferenceAllowed();
  const res = await postToTee(
    '/pii/approve',
    buildApiHeaders(payload.walletAddress, options.requestId),
    JSON.stringify(payload)
  );

  if (!res.ok) {
    await handleErrorResponse(res);
  }

  const approval = normalizePiiApproveResponse(await parseJson<any>(res));
  if (approval.draftId !== payload.draftId || !approval.approvalToken.trim()) {
    throw new Error('The approval does not match this preview.');
  }
  return approval;
}
