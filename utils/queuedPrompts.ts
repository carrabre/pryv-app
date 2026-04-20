import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Attachment } from '@/utils/attachments';
import type { ModelId } from '@/constants/models';
import type { PiiEntity } from '@/constants/pii';
import type { Gpt54ReasoningEffort } from '@/lib/ai/reasoning';

const STORAGE_KEY = 'queued_prompt_drafts:v1';

export interface QueuedPromptDraft {
  chatId: string;
  userId: string;
  createdAt: number;
  text: string;
  attachments: Attachment[];
  webSearch: boolean;
  modelId: ModelId;
  reasoningEffort: Gpt54ReasoningEffort;
  skipPiiRedaction: boolean;
  piiEntities?: PiiEntity[];
  waitForRequestId?: string | null;
}

const normalizeAttachment = (value: unknown): Attachment | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const type =
    record.type === 'image' ||
    record.type === 'pdf' ||
    record.type === 'csv' ||
    record.type === 'video'
      ? record.type
      : null;
  const mimeType = typeof record.mimeType === 'string' ? record.mimeType.trim() : '';

  if (!name || !type || !mimeType) {
    return null;
  }

  return {
    name,
    type,
    mimeType,
    dataUrl: typeof record.dataUrl === 'string' ? record.dataUrl : undefined,
    uri: typeof record.uri === 'string' ? record.uri : undefined,
    text: typeof record.text === 'string' ? record.text : undefined,
    rowCount: typeof record.rowCount === 'number' ? record.rowCount : undefined,
    columnCount: typeof record.columnCount === 'number' ? record.columnCount : undefined,
    delimiter: typeof record.delimiter === 'string' ? record.delimiter : undefined,
    size: typeof record.size === 'number' ? record.size : undefined,
    wasCompressed: record.wasCompressed === true,
    originalSize: typeof record.originalSize === 'number' ? record.originalSize : undefined,
  };
};

export const normalizeQueuedPromptDraft = (value: unknown): QueuedPromptDraft | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const chatId = typeof record.chatId === 'string' ? record.chatId.trim() : '';
  const userId = typeof record.userId === 'string' ? record.userId.trim() : '';
  const text = typeof record.text === 'string' ? record.text : '';
  const modelId = typeof record.modelId === 'string' ? (record.modelId as ModelId) : null;
  const reasoningEffort =
    typeof record.reasoningEffort === 'string'
      ? (record.reasoningEffort as Gpt54ReasoningEffort)
      : null;

  if (!chatId || !userId || !modelId || !reasoningEffort) {
    return null;
  }

  return {
    chatId,
    userId,
    createdAt:
      typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
        ? record.createdAt
        : Date.now(),
    text,
    attachments: Array.isArray(record.attachments)
      ? record.attachments
          .map((attachment) => normalizeAttachment(attachment))
          .filter((attachment): attachment is Attachment => Boolean(attachment))
      : [],
    webSearch: record.webSearch === true,
    modelId,
    reasoningEffort,
    skipPiiRedaction: record.skipPiiRedaction === true,
    piiEntities: Array.isArray(record.piiEntities)
      ? record.piiEntities.filter((value): value is PiiEntity => typeof value === 'string')
      : undefined,
    waitForRequestId:
      typeof record.waitForRequestId === 'string' && record.waitForRequestId.trim()
        ? record.waitForRequestId.trim()
        : null,
  };
};

async function loadAllQueuedPrompts(): Promise<QueuedPromptDraft[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => normalizeQueuedPromptDraft(entry))
      .filter((entry): entry is QueuedPromptDraft => Boolean(entry));
  } catch {
    return [];
  }
}

async function saveAllQueuedPrompts(entries: QueuedPromptDraft[]): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
}

export async function loadQueuedPromptForChat(
  userId: string | undefined,
  chatId: string | undefined
): Promise<QueuedPromptDraft | null> {
  const normalizedUserId = String(userId || '').trim();
  const normalizedChatId = String(chatId || '').trim();
  if (!normalizedUserId || !normalizedChatId) return null;

  const entries = await loadAllQueuedPrompts();
  return (
    entries.find(
      (entry) => entry.userId === normalizedUserId && entry.chatId === normalizedChatId
    ) || null
  );
}

export async function saveQueuedPromptForChat(
  draft: QueuedPromptDraft
): Promise<QueuedPromptDraft> {
  const entries = await loadAllQueuedPrompts();
  const next = entries.filter(
    (entry) => !(entry.userId === draft.userId && entry.chatId === draft.chatId)
  );
  next.push(draft);
  await saveAllQueuedPrompts(next);
  return draft;
}

export async function clearQueuedPromptForChat(
  userId: string | undefined,
  chatId: string | undefined
): Promise<void> {
  const normalizedUserId = String(userId || '').trim();
  const normalizedChatId = String(chatId || '').trim();
  if (!normalizedUserId || !normalizedChatId) return;

  const entries = await loadAllQueuedPrompts();
  const next = entries.filter(
    (entry) => !(entry.userId === normalizedUserId && entry.chatId === normalizedChatId)
  );
  await saveAllQueuedPrompts(next);
}

export function getQueuedPromptAttachmentIssues(
  draft: QueuedPromptDraft | null | undefined
): string[] {
  if (!draft) return [];

  return draft.attachments.flatMap((attachment) => {
    if (attachment.type === 'csv') {
      return typeof attachment.text === 'string' && attachment.text.trim().length > 0
        ? []
        : [attachment.name];
    }
    if (attachment.type === 'image' || attachment.type === 'pdf') {
      return attachment.dataUrl || attachment.uri ? [] : [attachment.name];
    }
    if (attachment.type === 'video') {
      return attachment.uri ? [] : [attachment.name];
    }
    return [attachment.name];
  });
}
