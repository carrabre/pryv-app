# Public Model Hosting

This directory is for speech-to-text model hosting notes, not for committing large binaries.

## What the app expects

The app supports two speech-to-text paths:

- Native: `whisper.rn` loads a GGML model file.
- Web: `@huggingface/transformers` loads ONNX model assets and WASM runtime files.

## Do not commit large model files

- Do not commit large Whisper binaries to git.
- GitHub rejects files larger than 100 MB.
- Host models on a CDN, object store, or Hugging Face-compatible endpoint instead.

## Environment variables

Native model hosting:

```env
EXPO_PUBLIC_ASR_MODEL_BASE_URL=https://your-cdn.example.com/models
```

Web model hosting:

```env
EXPO_PUBLIC_ASR_WEB_MODEL_BASE_URL=https://your-cdn.example.com/models
EXPO_PUBLIC_ASR_WEB_MODEL_ID=Xenova/whisper-base
EXPO_PUBLIC_ASR_PRELOAD_ON_START=true
```

## Expected native asset

The native implementation looks for:

- `ggml-base.bin`

That file should be reachable under the configured native base URL.

Example:

```text
https://your-cdn.example.com/models/ggml-base.bin
```

## Expected web assets

For the default web setup, host:

- `Xenova/whisper-base/`
- `wasm/`

Typical structure:

```text
/models/
  /Xenova/whisper-base/
  /wasm/
```

## Operational guidance

- Prefer Pryv-controlled hosting for predictable availability.
- If remote hosting is used, treat the model as an application dependency and version it deliberately.
- If preload is enabled, confirm startup traffic and caching behavior are acceptable for your users.

## Related code

- `hooks/useSpeechToText.ts`
- `lib/speechToText/index.native.ts`
- `lib/speechToText/index.web.ts`
- `lib/speechToText/preload.ts`
