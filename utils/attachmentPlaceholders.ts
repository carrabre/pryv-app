import type { Attachment } from '@/utils/attachments';

export const IMAGE_ATTACHMENT_PLACEHOLDER = '[image attachment]';
export const PDF_ATTACHMENT_PLACEHOLDER = '[pdf attachment]';
export const GENERIC_ATTACHMENT_PLACEHOLDER = '[attachment]';

export const getAttachmentPlaceholder = (options: { hasImages: boolean; hasPdfs: boolean }) => {
  if (options.hasImages) {
    return IMAGE_ATTACHMENT_PLACEHOLDER;
  }
  if (options.hasPdfs) {
    return PDF_ATTACHMENT_PLACEHOLDER;
  }
  return GENERIC_ATTACHMENT_PLACEHOLDER;
};

export const buildAttachmentPlaceholder = (attachments: Attachment[]) =>
  getAttachmentPlaceholder({
    hasImages: attachments.some((attachment) => attachment.type === 'image'),
    hasPdfs: attachments.some((attachment) => attachment.type === 'pdf'),
  });

export const isAttachmentPlaceholder = (value: string) =>
  value === IMAGE_ATTACHMENT_PLACEHOLDER ||
  value === PDF_ATTACHMENT_PLACEHOLDER ||
  value === GENERIC_ATTACHMENT_PLACEHOLDER;
