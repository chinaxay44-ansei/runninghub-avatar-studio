import { exportLut } from "./color-grade.mjs";

// Keep fractional colour changes through the LUT. The default 8-bit
// YUV-to-RGB conversion followed by LUT truncation loses small HSL changes.
export const gradeFilter =
  "scale=flags=bicubic+full_chroma_int+accurate_rnd,format=gbrp16le," +
  "lut3d=file=/studio.cube:interp=trilinear,format=rgb24";

// MP4 may seek back to fix its mdat length at the end. Keep the first block
// writable and spill complete blocks into browser-managed Blobs rather than
// growing a second, potentially multi-GB, file in the Wasm heap.
function outputFile(fs, path) {
  const node = fs.create(path);
  const block = 4 * 1024 * 1024;
  const parts = [];
  let size = 0;
  node.stream_ops = {
    ...node.stream_ops,
    write(stream, bytes, offset, length, position) {
      let remaining = length;
      while (remaining) {
        const index = Math.floor(position / block),
          start = position % block;
        if (!parts[index]) parts[index] = new Uint8Array(block);
        const part = parts[index];
        if (!(part instanceof Uint8Array))
          throw Error("Unexpected MP4 rewrite");
        const n = Math.min(remaining, block - start);
        part.set(bytes.subarray(offset, offset + n), start);
        if (index && start + n === block) parts[index] = new Blob([part]);
        offset += n;
        remaining -= n;
        position += n;
      }
      node.usedBytes = size = Math.max(size, position);
      return length;
    },
  };
  return () => {
    if (!size) throw Error("Empty export");
    return new Blob(parts, { type: "video/mp4" }).slice(0, size, "video/mp4");
  };
}

export function encode(core, input, progress) {
  const fs = core.FS;
  const output = outputFile(fs, "/graded.mp4");
  fs.writeFile("/studio.cube", exportLut());
  let reported = 0;
  core.setProgress(({ progress: value }) => {
    const percent = Math.min(99, Math.floor(value * 100));
    if (percent > reported) {
      reported = percent;
      progress(percent);
    }
  });
  // QP 0 in RGB is lossless with no chroma resampling after the grade.
  // Do not assume an input frame rate, resize frames or re-encode the audio.
  const code = core.exec(
    "-hide_banner",
    "-loglevel",
    "error",
    "-xerror",
    "-i",
    input,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-vsync",
    "0",
    "-vf",
    gradeFilter,
    "-c:v",
    "libx264rgb",
    "-preset",
    "ultrafast",
    "-qp",
    "0",
    "-threads",
    "1",
    "-colorspace",
    "rgb",
    "-color_range",
    "pc",
    "-c:a",
    "copy",
    "/graded.mp4",
  );
  if (code !== 0) throw Error("Export failed");
  return output();
}
