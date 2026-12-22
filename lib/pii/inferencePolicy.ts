import type { Attachment } from '@/utils/attachments';
import { PII_LABEL, repeatedLabels } from './history';
import type { PiiPreviewResponse, PromptRequestBase } from './types';

// Verified-only builds send previews, approvals, prompts, cancellation and job reads only through
// the sealed channel (lib/sealedTransport), which verifies the enclave before content leaves the
// device. There is no plaintext fallback.
export function isVerifiedOnlyBuild() {
  const required = process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
  return required !== undefined && required !== 'false';
}

// Verified-only builds activate encrypted chat V2 only for accounts whose GET /user reports
// hasLegacyChats: false (a missing field counts as true), so activation cannot strand older chats
// (docs/SEALED_INFERENCE.md, "Client modes").
export const LEGACY_CHATS_NEED_MIGRATION =
  'Your existing chats must move to encrypted storage first. Open Pryv in a standard build to migrate them, then come back.';

export function verifiedOnlyActivationAllowed(user?: { hasLegacyChats?: boolean } | null) {
  return user?.hasLegacyChats === false;
}

// Pinned release-policy signer keys. Without them nothing verifies and inference stays blocked.
export function sealedChannelConfigured() {
  return !!process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS;
}

// Every plaintext TEE inference request calls this before sending.
export function assertPlaintextInferenceAllowed() {
  if (isVerifiedOnlyBuild()) {
    throw new Error('This build sends inference requests only through the verified channel.');
  }
}

// A server capability flag cannot authenticate a process or its session key.
// Without a client verifier the verified tier stays closed.
export function assertInferenceAllowed(payload?: PromptRequestBase) {
  if ((isVerifiedOnlyBuild() && !sealedChannelConfigured()) || payload?.requireClientVerifiedInference) {
    throw new Error('This build cannot verify the inference service. Remote processing is blocked.');
  }
  // Content must travel inside the sealed body: inline image data only.
  if (isVerifiedOnlyBuild() && payload?.images?.some((image) => !image?.url?.startsWith('data:image/'))) {
    throw new Error('Verified inference sends only inline images. Attach the image again.');
  }
  // Verified-only builds use encrypted chat V2 and never let the enclave store a request.
  if (isVerifiedOnlyBuild() && payload && (payload.encryptedChatV2 !== true || payload.noSave !== true)) {
    throw new Error('Verified inference requires encrypted chat. Update the app and try again.');
  }
  if (payload?.privacyMode === 'e2ee_private_archive') {
    throw new Error('Private archives cannot be sent for remote processing.');
  }
  if (payload?.chatPiiParameters) {
    // The value of an earlier label goes only where this request's own text repeats it.
    const repeated = repeatedLabels(payload);
    if (Object.entries(payload.chatPiiParameters).some(([key, value]) => !PII_LABEL.test(key) || (key !== value && !repeated.has(key)))) {
      throw new Error('This saved request contains an older privacy map. Start a new request.');
    }
  }
  const skip = payload?.skipPiiRedaction;
  if (payload?.noPiiRedaction || skip === true || (skip && Object.values(skip).some(Boolean))) {
    throw new Error('Enable redaction for all media before sending.');
  }
}

export function assertMediaAllowed(attachments: Attachment[]) {
  if (attachments.some((a) => a.type === 'video' || a.mimeType?.startsWith('video/'))) {
    throw new Error('Video redaction is unavailable. Remove the video before sending.');
  }
}

export function assertPreviewBinding(draft: PromptRequestBase, preview: PiiPreviewResponse) {
  const encrypted = draft.encryptedChatV2 === true;
  if (preview.preview.modelId !== draft.modelId || preview.preview.provider !== draft.provider ||
      !/^[a-f0-9]{64}$/.test(preview.draftDigest) ||
      (preview.stateless === true) !== encrypted ||
      (preview.encryptedChatV2 === true) !== encrypted ||
      (encrypted ? !preview.previewDigestSupported ||
        typeof preview.previewReceipt !== 'string' || !/^v1\.preview\.\d+\.[a-f0-9]{64}$/.test(preview.previewReceipt) : !preview.draftId || !(preview.expiresAt > Date.now()))) {
    throw new Error('The preview cannot be matched to this request. Refresh it before sending.');
  }
}

export function resolvePiiLabels(
  incoming: Record<string, string> | undefined,
  prior: Record<string, string>
) {
  if (!incoming) return undefined;
  return Object.fromEntries(Object.entries(incoming)
    .filter(([label, value]) => label !== value || Object.prototype.hasOwnProperty.call(prior, label))
    .map(([label, value]) => [label, label === value ? prior[label] : value]));
}
