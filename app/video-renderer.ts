import { edge, gradeTable } from "./color-grade.mjs";

// Never attach the decoding video to the page. Only the corrected surface
// can become visible, including the first frame, seeks, and fullscreen.
function gpu(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) return;
  const program = gl.createProgram()!;
  function attach(type: number, source: string) {
    const shader = gl!.createShader(type)!;
    gl!.shaderSource(shader, source);
    gl!.compileShader(shader);
    gl!.attachShader(program, shader);
    gl!.deleteShader(shader);
  }
  attach(
    gl.VERTEX_SHADER,
    `#version 300 es
    out vec2 uv;
    void main(){
      vec2 xy=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      uv=vec2(xy.x,1.0-xy.y);
      gl_Position=vec4(xy*2.0-1.0,0.0,1.0);
    }`,
  );
  attach(
    gl.FRAGMENT_SHADER,
    `#version 300 es
    precision highp float;
    uniform sampler2D frame;
    uniform highp sampler3D lut;
    in vec2 uv;
    out vec4 graded;
    void main(){
      vec3 rgb=texture(frame,uv).rgb;
      graded=vec4(texture(lut,(rgb*${edge - 1}.0+0.5)/${edge}.0).rgb,1.0);
    }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);
  gl.disable(gl.DITHER);
  gl.uniform1i(gl.getUniformLocation(program, "lut"), 1);
  gl.uniform1i(gl.getUniformLocation(program, "frame"), 0);
  function linear(target: number) {
    gl!.bindTexture(target, gl!.createTexture());
    gl!.texParameteri(target, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR);
    gl!.texParameteri(target, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
    gl!.texParameteri(target, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(target, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
  }
  gl.activeTexture(gl.TEXTURE1);
  linear(gl.TEXTURE_3D);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const data: Float32Array = gradeTable();
  if (gl.getExtension("OES_texture_float_linear")) {
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGB32F,
      edge,
      edge,
      edge,
      0,
      gl.RGB,
      gl.FLOAT,
      data,
    );
  } else {
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGB8,
      edge,
      edge,
      edge,
      0,
      gl.RGB,
      gl.UNSIGNED_BYTE,
      Uint8Array.from(data, (x) => Math.round(x * 255)),
    );
  }
  gl.activeTexture(gl.TEXTURE0);
  linear(gl.TEXTURE_2D);
  gl.viewport(0, 0, canvas.width, canvas.height);
  if (gl.getError() !== gl.NO_ERROR) return;
  return (video: HTMLVideoElement) => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

// Browsers with hardware acceleration disabled use the same trilinear LUT.
function software(canvas: HTMLCanvasElement) {
  const buffer = document.createElement("canvas");
  buffer.width = canvas.width;
  buffer.height = canvas.height;
  const ctx = buffer.getContext("2d", { willReadFrequently: true })!;
  const output = canvas.getContext("2d")!;
  const table = gradeTable(),
    n = edge - 1,
    row = edge * 3,
    plane = edge * row;
  return (video: HTMLVideoElement) => {
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const frame = ctx.getImageData(0, 0, canvas.width, canvas.height),
      d = frame.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = (d[i] * n) / 255,
        g = (d[i + 1] * n) / 255,
        b = (d[i + 2] * n) / 255;
      const x = Math.min(n - 1, r | 0),
        y = Math.min(n - 1, g | 0),
        z = Math.min(n - 1, b | 0);
      const u = r - x,
        v = g - y,
        w = b - z;
      let p = x * 3 + y * row + z * plane;
      for (let c = 0; c < 3; c++, p++) {
        const q = p + plane;
        d[i + c] =
          255 *
          ((1 - w) *
            ((1 - v) * ((1 - u) * table[p] + u * table[p + 3]) +
              v * ((1 - u) * table[p + row] + u * table[p + row + 3])) +
            w *
              ((1 - v) * ((1 - u) * table[q] + u * table[q + 3]) +
                v * ((1 - u) * table[q + row] + u * table[q + row + 3])));
      }
    }
    output.putImageData(frame, 0, 0);
  };
}

export function createRenderer(host: HTMLElement, video: HTMLVideoElement) {
  const surface = () => {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    return canvas;
  };
  let canvas = surface();
  let draw = gpu(canvas);
  if (!draw) {
    canvas = surface();
    draw = software(canvas);
  }
  host.replaceChildren(canvas);
  return () => {
    draw!(video);
  };
}
