import { exportLut } from "./color-grade.mjs";

// Keep fractional colour changes through the LUT. The default 8-bit
// YUV-to-RGB conversion followed by LUT truncation loses small HSL changes.
export const gradeFilter =
  "scale=flags=bicubic+full_chroma_int+accurate_rnd,format=gbrp16le," +
  "lut3d=file=/studio.cube:interp=trilinear,format=rgb24";

// Prefer the video track's measured rate. If absent, estimate it from
// file size minus copied audio. Limit the burst allowance on short clips.
export function videoBudget({ streams, format }) {
  const video = streams.find((s) => s.codec_type === "video");
  const duration = Number(video?.duration) || Number(format?.duration);
  const audioRate = streams
    .filter((s) => s.codec_type === "audio")
    .reduce((sum, s) => sum + (Number(s.bit_rate) || 0), 0);
  const total = (Number(format?.size) * 8) / duration || Number(format?.bit_rate);
  const rate = Number(video?.bit_rate) || total - audioRate;
  if (!video || !Number.isFinite(rate) || rate <= 0)
    throw Error("Missing video bitrate");
  const maxRate = Math.round(Math.min(rate, total || rate));
  const burstSeconds = duration > 0 ? Math.min(2, duration * 0.1) : 1;
  const buffer = Math.round(maxRate * burstSeconds);
  return {
    maxRate,
    buffer,
    format: video.width % 2 || video.height % 2 ? "yuv444p" : "yuv420p",
  };
}

function probe(core, input) {
  const path = "/video-info.json";
  // In ffmpeg.wasm ffprobe may return -1 even on success. Read and
  // validate the output itself, then reset before the actual encode.
  core.ffprobe(
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,width,height,bit_rate,duration:format=size,duration,bit_rate",
    "-of",
    "json",
    "-o",
    path,
    input,
  );
  core.reset();
  const json = core.FS.readFile(path, { encoding: "utf8" });
  core.FS.unlink(path);
  return videoBudget(JSON.parse(json));
}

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
  const { maxRate, buffer, format } = probe(core, input);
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
  // Capped CRF keeps simple frames small and limits busy frames to the
  // input budget. Keep the frame size, timestamps and original audio.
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
    gradeFilter +
      ",scale=out_color_matrix=bt709:flags=bicubic+accurate_rnd,format=" +
      format,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "15",
    "-maxrate",
    String(maxRate),
    "-bufsize",
    String(buffer),
    "-threads",
    "1",
    "-colorspace",
    "bt709",
    "-color_range",
    "tv",
    "-c:a",
    "copy",
    "/graded.mp4",
  );
  if (code !== 0) throw Error("Export failed");
  return output();
}
