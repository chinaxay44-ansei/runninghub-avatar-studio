import { SoundTouch, SimpleFilter } from "soundtouchjs";
import { Mp3Encoder } from "@breezystack/lamejs";

// Process in small blocks. SoundTouch needs lookahead beyond the last syllable.
export function speedUp(left, right, rate, progress = () => {}) {
  const engine = new SoundTouch();
  engine.stretch.setParameters(rate, 0, 0, 8);
  engine.tempo = 1.1;
  const source = {
    extract(out, count, start) {
      const end = Math.min(count, left.length - start);
      for (let i = 0; i < end; i++) {
        out[2 * i] = left[start + i];
        out[2 * i + 1] = (right || left)[start + i];
      }
      // Input blocks are zero-initialised. Stop at the exact target frame count below.
      return count;
    },
  };
  const filter = new SimpleFilter(source, engine);
  const frames = Math.round(left.length / 1.1);
  const encoder = new Mp3Encoder(right ? 2 : 1, rate, right ? 128 : 96);
  const chunk = 1152 * 4,
    float = new Float32Array(chunk * 2),
    l = new Int16Array(chunk),
    r = new Int16Array(chunk),
    parts = [];
  const pcm = (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  let pct = 0;
  for (let i = 0; i < frames; i += chunk) {
    const size = Math.min(chunk, frames - i);
    if (filter.extract(float, size) !== size) throw Error("音频变速未完成");
    for (let j = 0; j < size; j++) {
      l[j] = pcm(float[j * 2]);
      if (right) r[j] = pcm(float[j * 2 + 1]);
    }
    parts.push(
      encoder.encodeBuffer(
        l.subarray(0, size),
        right ? r.subarray(0, size) : undefined,
      ),
    );
    const next = Math.floor((100 * (i + size)) / frames);
    if (next !== pct) progress((pct = next));
  }
  parts.push(encoder.flush());
  return new Blob(parts, { type: "audio/mpeg" });
}
