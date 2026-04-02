import type { Attachment } from '@/utils/attachments';

export const IMAGE_ATTACHMENT_PLACEHOLDER = '[image attachment]';
export const PDF_ATTACHMENT_PLACEHOLDER = '[pdf attachment]';
export const CSV_ATTACHMENT_PLACEHOLDER = '[csv attachment]';
export const VIDEO_ATTACHMENT_PLACEHOLDER = '[video attachment]';
export const GENERIC_ATTACHMENT_PLACEHOLDER = '[attachment]';

export const getAttachmentPlaceholder = (options: {
  hasImages: boolean;
  hasPdfs: boolean;
  hasCsvs: boolean;
  hasVideos: boolean;
}) => {
  if (options.hasVideos) {
    return VIDEO_ATTACHMENT_PLACEHOLDER;
  }
  if (options.hasImages) {
    return IMAGE_ATTACHMENT_PLACEHOLDER;
  }
  if (options.hasPdfs) {
    return PDF_ATTACHMENT_PLACEHOLDER;
  }
  if (options.hasCsvs) {
    return CSV_ATTACHMENT_PLACEHOLDER;
  }
  return GENERIC_ATTACHMENT_PLACEHOLDER;
};

export const buildAttachmentPlaceholder = (attachments: Attachment[]) =>
  getAttachmentPlaceholder({
    hasImages: attachments.some((attachment) => attachment.type === 'image'),
    hasPdfs: attachments.some((attachment) => attachment.type === 'pdf'),
    hasCsvs: attachments.some((attachment) => attachment.type === 'csv'),
    hasVideos: attachments.some((attachment) => attachment.type === 'video'),
  });

export const isAttachmentPlaceholder = (value: string) =>
  value === IMAGE_ATTACHMENT_PLACEHOLDER ||
  value === PDF_ATTACHMENT_PLACEHOLDER ||
  value === CSV_ATTACHMENT_PLACEHOLDER ||
  value === VIDEO_ATTACHMENT_PLACEHOLDER ||
  value === GENERIC_ATTACHMENT_PLACEHOLDER;
