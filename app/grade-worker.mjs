import { encode } from "./video-export.mjs";

async function loadCore() {
  const base = "/ffmpeg-0.12.10";
  const [{ default: createCore }, res] = await Promise.all([
    import(/* @vite-ignore */ base + ".js"),
    fetch(base + ".bin"),
  ]);
  if (!res.ok || !res.body) throw Error();
  const wasmBinary = await new Response(
    res.body.pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
  return createCore({ wasmBinary });
}

self.onmessage = async ({ data: { src } }) => {
  let error = "暂时无法加载调色组件，请刷新后重试";
  try {
    if (!src.startsWith("/api/download?")) throw Error();
    const [core, source] = await Promise.all([loadCore(), fetch(src)]);
    error = "读取视频失败，请确认登录状态和文件保存期限";
    if (!source.ok) throw Error();
    const blob = await source.blob();
    if (!blob.size) throw Error();
    error = "无损导出失败，请确认磁盘空间充足后使用新版 Chrome 或 Edge 重试";
    const fs = core.FS;
    fs.mkdir("/media");
    fs.mount(
      fs.filesystems.WORKERFS,
      { blobs: [{ name: "source", data: blob }] },
      "/media",
    );
    const update = (percent) => self.postMessage({ percent });
    update(0);
    const file = encode(core, "/media/source", update);
    self.postMessage({ file });
  } catch {
    self.postMessage({ error });
  }
};
