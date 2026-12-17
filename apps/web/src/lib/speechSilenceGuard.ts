export function analyzeWav16Pcm(buffer: Uint8Array): {
  isWav: boolean;
  peak: number;
  rms: number;
  durationSec: number;
} {
  const unsupported = { isWav: false, peak: 0, rms: 0, durationSec: 0 };
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  // Four-byte chunk IDs are read in display order. RIFF sizes and PCM fields are little-endian.
  if (
    view.byteLength < 12 ||
    view.getUint32(0) !== 0x52494646 || // RIFF
    view.getUint32(8) !== 0x57415645 // WAVE
  ) {
    return unsupported;
  }

  const riffEnd = 8 + view.getUint32(4, true);
  if (riffEnd < 12 || riffEnd > view.byteLength) return unsupported;

  let sampleRate = 0;
  let frameSize = 0;
  let dataOffset = 0;
  let dataSize = 0;

  for (let offset = 12; offset < riffEnd;) {
    if (riffEnd - offset < 8) return unsupported;
    const id = view.getUint32(offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    offset = start + size + (size % 2);
    if (offset > riffEnd) return unsupported;

    if (id === 0x666d7420) { // 'fmt '
      if (
        size < 16 ||
        view.getUint16(start, true) !== 1 ||
        view.getUint16(start + 14, true) !== 16
      ) {
        return unsupported;
      }
      sampleRate = view.getUint32(start + 4, true);
      frameSize = view.getUint16(start + 12, true);
      if (!sampleRate || !frameSize || frameSize !== view.getUint16(start + 2, true) * 2) {
        return unsupported;
      }
    } else if (id === 0x64617461 && !dataOffset) { // data
      dataOffset = start;
      dataSize = size;
    }
  }

  if (!frameSize || !dataOffset || dataSize % frameSize !== 0) return unsupported;

  let peak = 0;
  let squares = 0;
  for (let offset = dataOffset; offset < dataOffset + dataSize; offset += 2) {
    const sample = view.getInt16(offset, true) / 32768;
    peak = Math.max(peak, Math.abs(sample));
    squares += sample * sample;
  }

  return {
    isWav: true,
    peak,
    rms: dataSize ? Math.sqrt(squares / (dataSize / 2)) : 0,
    durationSec: dataSize / frameSize / sampleRate,
  };
}

const silencePhrases = new Set([
  "uh", "um", "hmm", "ah", "oh", "thank you", "thanks for watching",
  "thanks for listening", "subtitles by", "amara org", "you", "bye", "hey cece cece",
]);

export function isWhisperSilenceHallucination(rawText: string): boolean {
  const text = rawText.toLowerCase().replace(/[\p{P}\s]+/gu, " ").trim();
  return !text || silencePhrases.has(text) || text.startsWith("subtitles by ");
}
