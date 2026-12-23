import type { ContentPart, PiiPreviewResponse, PromptRequestBase } from '@/lib/pii/types';

export const getPiiPreviewContentForModel = (preview: PiiPreviewResponse | null): unknown =>
  preview?.preview?.contentForModel ?? (preview as any)?.contentForModel ?? null;

export const getPiiPreviewContentParts = (
  preview: PiiPreviewResponse | null
): ContentPart[] => {
  const contentForModel = getPiiPreviewContentForModel(preview);
  return Array.isArray(contentForModel) ? (contentForModel as ContentPart[]) : [];
};

export const getPiiPreviewParameters = (
  preview: PiiPreviewResponse | null
): Record<string, string> => {
  const params = preview?.piiParameters ?? (preview?.preview as any)?.piiParameters ?? {};
  if (!params || typeof params !== 'object') {
    return {};
  }
  return params as Record<string, string>;
};

export const getPiiPreviewCleanPrompt = (
  preview: PiiPreviewResponse | null
): string => {
  const cleanPrompt =
    preview?.preview?.cleanPrompt ??
    (preview?.preview as any)?.clean_prompt ??
    (preview as any)?.cleanPrompt ??
    (preview as any)?.clean_prompt ??
    '';
  return typeof cleanPrompt === 'string' ? cleanPrompt : '';
};

export const getPiiPreviewText = (
  preview: PiiPreviewResponse | null,
  draftReq: PromptRequestBase | null
): string => {
  const cleanPrompt = getPiiPreviewCleanPrompt(preview);
  if (cleanPrompt.trim().length > 0) {
    return cleanPrompt;
  }

  const contentForModel = getPiiPreviewContentForModel(preview);

  if (typeof contentForModel === 'string') {
    return contentForModel;
  }

  if (contentForModel && typeof contentForModel === 'object' && !Array.isArray(contentForModel)) {
    const directText = (contentForModel as any)?.text ?? (contentForModel as any)?.content;
    if (typeof directText === 'string') {
      return directText;
    }
  }

  if (Array.isArray(contentForModel)) {
    const textPart = contentForModel.find(
      (part: any) => part?.type === 'input_text' || part?.type === 'text'
    );
    const textValue = textPart?.text ?? textPart?.content;
    if (typeof textValue === 'string') {
      return textValue;
    }
  }

  return draftReq?.message?.content ?? '';
};

export const cacheBustPiiMediaUrl = (url: string, token: string) => {
  if (!token) return url;
  if (url.startsWith('data:')) return url;
  const joiner = url.includes('?') ? '&' : '?';
  return `${url}${joiner}v=${encodeURIComponent(token)}`;
};

export const extractPiiPreviewImageUrl = (
  imageUrl: unknown
): { omitted: boolean; url: string | null } => {
  if (typeof imageUrl === 'string') return { omitted: false, url: imageUrl };
  if (typeof imageUrl !== 'object' || imageUrl == null) return { omitted: false, url: null };
  if ('omitted' in (imageUrl as any)) {
    return { omitted: Boolean((imageUrl as any).omitted), url: null };
  }
  const obj = imageUrl as any;
  const url =
    typeof obj.url === 'string'
      ? obj.url
      : typeof obj.uri === 'string'
      ? obj.uri
      : typeof obj.href === 'string'
      ? obj.href
      : null;
  return { omitted: false, url };
};

export const extractPiiPreviewPdfSource = (
  value: unknown
): { omitted: boolean; url: string | null; base64: string | null; name?: string } => {
  if (typeof value === 'string') {
    return { omitted: false, url: value, base64: null };
  }
  if (typeof value !== 'object' || value == null) {
    return { omitted: false, url: null, base64: null };
  }
  if ('omitted' in (value as any)) {
    return { omitted: Boolean((value as any).omitted), url: null, base64: null };
  }
  const obj = value as any;
  const url =
    typeof obj.url === 'string'
      ? obj.url
      : typeof obj.uri === 'string'
      ? obj.uri
      : typeof obj.href === 'string'
      ? obj.href
      : null;
  const base64 =
    typeof obj.base64 === 'string'
      ? obj.base64
      : typeof obj.data === 'string'
      ? obj.data
      : null;
  const name =
    typeof obj.fileName === 'string'
      ? obj.fileName
      : typeof obj.file_name === 'string'
      ? obj.file_name
      : typeof obj.name === 'string'
      ? obj.name
      : undefined;
  return { omitted: false, url, base64, name };
};

export const extractPiiPreviewCsvSource = (
  value: unknown
): {
  omitted: boolean;
  text: string | null;
  rowCount: number | null;
  columnCount: number | null;
  delimiter: string | null;
  name?: string;
} => {
  if (typeof value === 'string') {
    return {
      omitted: false,
      text: value,
      rowCount: null,
      columnCount: null,
      delimiter: null,
    };
  }
  if (typeof value !== 'object' || value == null) {
    return {
      omitted: false,
      text: null,
      rowCount: null,
      columnCount: null,
      delimiter: null,
    };
  }
  if ('omitted' in (value as any)) {
    return {
      omitted: Boolean((value as any).omitted),
      text: null,
      rowCount: typeof (value as any).row_count === 'number' ? (value as any).row_count : null,
      columnCount:
        typeof (value as any).column_count === 'number' ? (value as any).column_count : null,
      delimiter: typeof (value as any).delimiter === 'string' ? (value as any).delimiter : null,
      name:
        typeof (value as any).file_name === 'string'
          ? (value as any).file_name
          : typeof (value as any).fileName === 'string'
          ? (value as any).fileName
          : undefined,
    };
  }

  const obj = value as any;
  const text =
    typeof obj.text === 'string'
      ? obj.text
      : typeof obj.csvText === 'string'
      ? obj.csvText
      : typeof obj.csv_text === 'string'
      ? obj.csv_text
      : typeof obj.content === 'string'
      ? obj.content
      : null;
  const rowCount =
    typeof obj.rowCount === 'number'
      ? obj.rowCount
      : typeof obj.row_count === 'number'
      ? obj.row_count
      : null;
  const columnCount =
    typeof obj.columnCount === 'number'
      ? obj.columnCount
      : typeof obj.column_count === 'number'
      ? obj.column_count
      : null;
  const delimiter =
    typeof obj.delimiter === 'string'
      ? obj.delimiter
      : typeof obj.separator === 'string'
      ? obj.separator
      : null;
  const name =
    typeof obj.fileName === 'string'
      ? obj.fileName
      : typeof obj.file_name === 'string'
      ? obj.file_name
      : typeof obj.name === 'string'
      ? obj.name
      : undefined;

  return { omitted: false, text, rowCount, columnCount, delimiter, name };
};

export const isPiiPreviewImagePart = (part: ContentPart | null) => {
  if (!part || typeof part !== 'object') return false;
  const typed = part as any;
  if (typed.type === 'input_image' || typed.type === 'image' || typed.type === 'image_url') {
    return true;
  }
  return Boolean(
    typed.image_url ||
      typed.imageUrl ||
      typed.image ||
      typed.redacted_image_url ||
      typed.redactedImageUrl ||
      typed.image_url_redacted ||
      typed.original_image_url ||
      typed.originalImageUrl ||
      typed.image_url_original
  );
};

export const isPiiPreviewPdfPart = (part: ContentPart | null) => {
  if (!part || typeof part !== 'object') return false;
  const typed = part as any;
  if (typed.type === 'input_pdf' || typed.type === 'pdf' || typed.type === 'pdf_url') {
    return true;
  }
  return Boolean(
    typed.pdf_url ||
      typed.pdfUrl ||
      typed.pdf ||
      typed.redacted_pdf_url ||
      typed.redactedPdfUrl ||
      typed.original_pdf_url ||
      typed.originalPdfUrl
  );
};

export const isPiiPreviewCsvPart = (part: ContentPart | null) => {
  if (!part || typeof part !== 'object') return false;
  if (isPiiPreviewImagePart(part) || isPiiPreviewPdfPart(part)) return false;
  const typed = part as any;
  if (typed.type === 'input_csv' || typed.type === 'csv') {
    return true;
  }
  return Boolean(
    typed.csv ||
      typed.csvText ||
      typed.csv_text ||
      typed.redacted_csv ||
      typed.redactedCsv ||
      typed.redacted_csv_text ||
      typed.redactedText ||
      typed.original_csv ||
      typed.originalCsv ||
      typed.original_csv_text ||
      typed.originalText ||
      typed.file_name ||
      typed.fileName ||
      typed.row_count ||
      typed.column_count
  );
};
