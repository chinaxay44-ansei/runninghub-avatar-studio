import { speedUp } from "./app/speed.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const ff = (args, bytes) =>
  execFileSync("ffmpeg", ["-loglevel", "error", ...args, "-"], {
    input: bytes,
    maxBuffer: 24000000,
  });
const rate = 32000;
const decode = (file, bytes) => {
  const x = ff(["-i", file, "-ac", "1", "-ar", "32000", "-f", "f32le"], bytes);
  return new Float32Array(x.buffer, x.byteOffset, x.length / 4);
};
const source = decode("public/sample1.mp3");
for (const [name, left, stereo] of [
  ["speech", source, false],
  [
    "tone",
    Float32Array.from(
      { length: rate * 11 },
      (_, i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / rate),
    ),
    true,
  ],
]) {
  const blob = await speedUp(left, stereo ? left : null, rate);
  const output = decode("pipe:0", new Uint8Array(await blob.arrayBuffer()));
  console.log(
    name,
    left.length / rate,
    "to",
    output.length / rate,
    "expected",
    left.length / rate / 1.1,
  );
  assert.ok(Math.abs(output.length / rate - left.length / rate / 1.1) < 0.12);
  assert.ok(output.some((v) => Math.abs(v) > 0.03));
  if (stereo) {
    let count = 0;
    for (let i = rate; i < 9 * rate; i++)
      if (output[i - 1] < 0 && output[i] >= 0) count++;
    console.log("pitch", count / 8);
    assert.ok(Math.abs(count / 8 - 440) < 3);
  }
}
