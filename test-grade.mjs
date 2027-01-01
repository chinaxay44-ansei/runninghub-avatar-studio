import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { gradeRGB, gradeTable, edge } from "./app/color-grade.mjs";
import { encode, gradeFilter, videoBudget } from "./app/video-export.mjs";

const match = (actual, expected) =>
  actual.forEach((n, i) => assert.ok(Math.abs(n - expected[i]) < 1e-6));
match(gradeRGB(0.8, 0.2, 0.2), [0.804, 0.216, 0.216]);
match(gradeRGB(0.8, 0.5, 0.2), [0.804, 0.51, 0.216]);
const high = 0.53 + 0.47 * 0.59,
  low = 0.53 - 0.47 * 0.59;
match(gradeRGB(0.8, 0.8, 0.2), [high, low + ((high - low) * 59) / 60, low]);
for (const rgb of [
  [0, 0, 0],
  [1, 1, 1],
  [0.6, 0.6, 0.6],
  [0.1, 0.2, 0.9],
  [0.12, 0.5, 0.2],
])
  match(gradeRGB(...rgb), rgb);
const lut = gradeTable();
assert.equal(lut.length, edge ** 3 * 3);
assert.ok(lut.every((x) => x >= 0 && x <= 1));
console.log("PASS HSL anchors, neutral and cool tones");

// A 90 MB clip, including its audio, should budget about 90 MB for export.
const track = { codec_type: "video", width: 720, height: 1280 };
const budget = videoBudget({
  streams: [track, { codec_type: "audio", bit_rate: "128000" }],
  format: { size: "90000000", duration: "120" },
});
assert.deepEqual(budget, {
  maxRate: 5872000,
  buffer: 11744000,
  format: "yuv420p",
});
assert.deepEqual(
  videoBudget({
    streams: [{ ...track, width: 721, bit_rate: "900000", duration: "8" }],
  }),
  { maxRate: 900000, buffer: 720000, format: "yuv444p" },
);
assert.throws(() => videoBudget({ streams: [track] }), /bitrate/);
console.log("PASS budget with copied audio, short clips and missing track rate");

// Exercise the actual browser encoder on a synthetic sequence with B-frames,
// fractional frame rate, warm reference patches and a copy-only audio track.
const require = createRequire(import.meta.url);
globalThis.self = { location: { href: "http://localhost/worker.js" } };
const core = await require("@ffmpeg/core")({
  wasmBinary: readFileSync(require.resolve("@ffmpeg/core/wasm")),
});
const run = (...args) => {
  core.reset();
  assert.equal(core.exec("-hide_banner", "-loglevel", "error", ...args), 0);
};
const fs = core.FS;
run(
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=416x304:rate=30000/1001:duration=1.5," +
    "drawbox=x=0:y=0:w=128:h=96:c=0xcc3333:t=fill," +
    "drawbox=x=128:y=0:w=128:h=96:c=0xcc8033:t=fill," +
    "drawbox=x=256:y=0:w=128:h=96:c=0xcccc33:t=fill",
  "-f",
  "lavfi",
  "-i",
  "sine=duration=1.5",
  "-c:v",
  "libx264",
  "-c:a",
  "aac",
  "/original.mp4",
);
const read = (file) => fs.readFile(file);
const progress = [];
core.reset();
const result = encode(core, "/original.mp4", (p) => progress.push(p));
assert.equal(result.type, "video/mp4");
assert.ok(progress.length > 0 && progress.at(-1) <= 99);
assert.ok(result.size < read("/original.mp4").length * 1.15);
console.log("PASS graded size", result.size, "source", read("/original.mp4").length);
fs.writeFile("/out.mp4", new Uint8Array(await result.arrayBuffer()));
const rgb = (source, path, apply = false) => {
  run(
    "-i",
    source,
    "-map",
    "0:v:0",
    "-vsync",
    "0",
    "-vf",
    apply
      ? gradeFilter
      : "scale=flags=bicubic+full_chroma_int+accurate_rnd,format=rgb24",
    "-f",
    "rawvideo",
    path,
  );
  return Buffer.from(read(path));
};
const ref = rgb("/original.mp4", "/ref.rgb", true),
  actual = rgb("/out.mp4", "/out.rgb");
assert.equal(actual.length, 416 * 304 * 3 * 45);
// Independently check the final decoded MP4 against the original palette.
for (const [x, original, lift] of [
  [64, [204, 51, 51], 1],
  [192, [204, 128, 51], 1],
  [320, [204, 204, 51], 3],
]) {
  const at = (416 * 48 + x) * 3;
  const pixel = [...actual.subarray(at, at + 3)];
  const light = (rgb) => (Math.min(...rgb) + Math.max(...rgb)) / 5.1;
  assert.ok(
    Math.abs(light(pixel) - light(original) - lift) < 0.5,
    "Unexpected patch " + pixel,
  );
  const corrected = ref.subarray(at, at + 3);
  const expected = gradeRGB(...original.map((n) => n / 255));
  assert.ok(
    corrected.every((n, i) => Math.abs(n - expected[i] * 255) < 2.5),
    "Incorrect HSL " + corrected,
  );
  assert.ok(
    pixel.every((n, i) => Math.abs(n - corrected[i]) <= 2),
    "Excessive encoding shift " + pixel,
  );
}
console.log("PASS decoded red, orange and yellow patches");
const mse = actual.reduce((sum, n, i) => sum + (n - ref[i]) ** 2, 0) / actual.length;
const psnr = 10 * Math.log10(255 ** 2 / mse);
assert.ok(psnr >= 33, "Graded RGB PSNR " + psnr);
console.log("PASS decoded RGB against graded reference", psnr.toFixed(2), "dB");
assert.ok(
  !ref.equals(rgb("/original.mp4", "/raw.rgb")),
  "video must actually be corrected",
);
for (const name of ["original", "out"]) {
  run(
    "-i",
    "/" + name + ".mp4",
    "-map",
    "0:a:0",
    "-c:a",
    "copy",
    "-f",
    "adts",
    "/" + name + ".aac",
  );
  run(
    "-i",
    "/" + name + ".mp4",
    "-map",
    "0:v:0",
    "-pix_fmt",
    "rgb24",
    "-f",
    "framemd5",
    "/" + name + ".txt",
  );
}
assert.ok(
  Buffer.from(read("/original.aac")).equals(Buffer.from(read("/out.aac"))),
);
const timing = (name) =>
  Buffer.from(read(name))
    .toString()
    .split("\n")
    .filter((x) => !x.startsWith("#hash"))
    .map((x) => x.replace(/, [0-9a-f]{32}$/, ""));
assert.deepEqual(timing("/out.txt"), timing("/original.txt"));
console.log(
  "PASS all 45 frames, original timings and exact AAC stream retained",
);
