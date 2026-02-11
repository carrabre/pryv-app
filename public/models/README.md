Local Whisper models should be hosted under this directory.

Web expects ONNX models compatible with Transformers.js under:
- /models/Xenova/whisper-base/
- /models/wasm/ (ONNX Runtime WASM assets)

Native expects ggml model files hosted at the base URL set via:
EXPO_PUBLIC_ASR_MODEL_BASE_URL

For the multilingual Whisper base model, use the ggml file named:
- ggml-base.bin
