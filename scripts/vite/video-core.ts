import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import type { Plugin } from "vite";

// Ship the pinned single-thread build from this origin only. Keep the 32 MB
// WebAssembly binary below the per-asset limit and out of the initial load.
export function videoCore(): Plugin {
  const resolve = createRequire(import.meta.url).resolve;
  const base = "ffmpeg-0.12.10";
  const files = new Map([
    [
      base + ".js",
      () =>
        readFileSync(
          resolve("@ffmpeg/core")
            .replace("/umd/", "/esm/")
            .replace("\\umd\\", "\\esm\\"),
        ),
    ],
    [
      base + ".bin",
      () => gzipSync(readFileSync(resolve("@ffmpeg/core/wasm")), { level: 6 }),
    ],
  ]);
  return {
    name: "local-video-core",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.slice(1) ?? "",
          read = files.get(file);
        if (!read) return next();
        res.setHeader(
          "Content-Type",
          file.endsWith(".js") ? "text/javascript" : "application/octet-stream",
        );
        res.end(read());
      });
    },
    generateBundle() {
      if (this.environment.name !== "client") return;
      for (const [fileName, read] of files)
        this.emitFile({ type: "asset", fileName, source: read() });
    },
  };
}
