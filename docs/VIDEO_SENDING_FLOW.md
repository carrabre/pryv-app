# Video Sending Flow (Expo App)

This document explains how video attachments are selected and sent from the Expo app, and whether any compression happens in the client.

## Short answer on video compression

We do not compress or transcode videos in the Expo app. Video files are validated (type, size), normalized for MIME type when needed, and sent as-is via multipart/form-data. If compression is required, it must happen on the client before upload.

Image compression exists for images only; PDFs and videos are not compressed.

## Expo app flow for video uploads

1) User attaches a video in the chat UI.
   - The attachment picker is owned by `components/chat/MultimodalInput.tsx`.
   - iOS shows an action sheet with options for camera, photos, video library, and files.
   - Android (and non-iOS) uses the general file picker.

   Source: `components/chat/MultimodalInput.tsx`

2) The attachment utility validates the video.
   - `pickVideos()` uses `expo-image-picker` and only allows one selection.
   - `pickFiles()` (document picker) allows multiple selections and accepts video/*.
   - Only one video is allowed (`MAX_VIDEO_FILES = 1`); extras are skipped with a warning.
   - Video MIME type is normalized if missing or `application/octet-stream`.
   - Size limit is enforced: 100 MB (`MAX_VIDEO_BYTES`).
   - No compression/transcoding is performed.

   Source: `utils/attachments.ts`

3) The chat hook builds the request.
   - Builds the JSON prompt payload.
   - If a video is present, it creates a multipart `FormData`:
     - `payload`: JSON prompt payload (string)
     - `file`: the raw video file (`uri`, `name`, `type`)
   - When sending multipart, it removes `Content-Type` so React Native can set the boundary.

   Source: `hooks/useChat.ts`

4) The request is sent directly to the TEE `/prompt` endpoint.
   - URL is built from `EXPO_PUBLIC_TEE_ENCLAVE_URL`.
   - There is no Next.js API proxy in this repo.
   - Streaming is handled via `streamNdjson()` against the TEE endpoint.

   Source: `hooks/useChat.ts`, `constants/api.ts`

## Key limits and constants

- `MAX_VIDEO_MB = 100`
- `MAX_VIDEO_BYTES = 100 * 1024 * 1024`
- `MAX_VIDEO_FILES = 1`
- `MAX_VISION_IMAGE_MB = 1`
- `MAX_PDF_MB = 32`

Source: `constants/api.ts`

## Notes for the app team

- Only one video attachment is allowed; extras are skipped with a warning.
- There is no client-side video compression; if upload size must be reduced, do it before attaching.
- Videos are sent as multipart `FormData` with fields `payload` and `file`. The server must accept this shape.

