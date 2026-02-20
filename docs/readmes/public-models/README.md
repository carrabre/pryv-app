Local Whisper models should be hosted under this directory.

Important: do not commit large model binaries to git (GitHub blocks files >100MB).
Prefer remote model hosting (Hugging Face or your own CDN) and configure via:
- EXPO_PUBLIC_ASR_MODEL_BASE_URL (native)
- EXPO_PUBLIC_ASR_WEB_MODEL_BASE_URL (web, optional)
- EXPO_PUBLIC_ASR_PRELOAD_ON_START=true (auto pre-download at app startup)

Web expects ONNX models compatible with Transformers.js under:
- /models/Xenova/whisper-base/
- /models/wasm/ (ONNX Runtime WASM assets)

Native expects ggml model files hosted at the base URL set via:
EXPO_PUBLIC_ASR_MODEL_BASE_URL

For the multilingual Whisper base model, use the ggml file named:
- ggml-base.bin
