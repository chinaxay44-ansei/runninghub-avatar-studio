import { useEffect, useState } from "react";
import workerUrl from "./speed-worker.mjs?worker&url";
import { limits } from "./settings";
type Result = { source: File; file?: File; percent: number; error?: string };
export function useTempo(source: File | undefined, enabled: boolean) {
  const [result, set] = useState<Result>();
  useEffect(() => {
    set(undefined);
    if (!enabled || !source) return;
    let live = true,
      worker: Worker | undefined;
    const fail = (error: string) => {
      if (live) set({ source, percent: 0, error });
      worker?.terminate();
    };
    async function prepare(input: File) {
      const ctx = new OfflineAudioContext(2, 1, 32000);
      const audio = await ctx.decodeAudioData(await input.arrayBuffer());
      if (!live) return;
      if (!audio.length || !Number.isFinite(audio.duration)) throw Error();
      const left = audio.getChannelData(0).slice(),
        right =
          audio.numberOfChannels > 1
            ? audio.getChannelData(1).slice()
            : undefined;
      worker = new Worker(new URL(workerUrl, window.location.origin), {
        type: "module",
      });
      worker.onerror = () => fail("处理失败，请更换音频或关闭变速");
      worker.onmessage = ({ data }) => {
        if (!live) return;
        if (data.failed) return fail("音频变速失败，请更换音频或关闭变速");
        if (!data.blob) {
          set({ source: input, percent: data.percent });
          return;
        }
        if (data.blob.size > limits.audio * 1048576)
          return fail("变速后超过 50 MB，请缩短音频");
        const file = new File(
          [data.blob],
          input.name.replace(/\.[^.]+$/, "") + "-1.1x.mp3",
          { type: "audio/mpeg" },
        );
        set({ source: input, file, percent: 100 });
        worker?.terminate();
      };
      worker.postMessage(
        { left, right, rate: audio.sampleRate },
        right ? [left.buffer, right.buffer] : [left.buffer],
      );
    }
    void prepare(source).catch(() =>
      fail("无法处理这段音频，请更换文件或关闭变速"),
    );
    return () => {
      live = false;
      worker?.terminate();
    };
  }, [source, enabled]);
  const current =
    enabled && source && result?.source === source ? result : undefined;
  return {
    file: enabled ? current?.file : source,
    processing: !!(enabled && source && !current?.file && !current?.error),
    percent: current?.percent || 0,
    error: current?.error,
  };
}
