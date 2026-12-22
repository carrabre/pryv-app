// The one voice model this app runs, at a fixed revision. Anyone may host the file
// (EXPO_PUBLIC_ASR_MODEL_BASE_URL): only these bytes are accepted, whoever serves them.
export const VOICE_MODEL = {
  id: 'ggml-base',
  fileName: 'ggml-base.bin',
  baseUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1',
  sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
};

/** Downloading the file again would give the same one, so nothing does that by itself. */
export class VoiceModelRefusedError extends Error {
  constructor() {
    super('The downloaded voice model is not the expected file, so it was deleted.');
    this.name = 'VoiceModelRefusedError';
  }
}
