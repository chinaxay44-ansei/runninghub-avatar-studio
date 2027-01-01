"use client";
import { useRef, useState, useEffect } from "react";
import url from "./grade-worker.mjs?worker&url";

type ExportState = { name: string; percent?: number; error?: string };
export function useVideoExport(user: string) {
  const worker = useRef<Worker | null>(null);
  const [state, set] = useState<ExportState>();
  useEffect(() => {
    set(undefined);
    return () => {
      worker.current?.terminate();
      worker.current = null;
    };
  }, [user]);
  function cancel() {
    worker.current?.terminate();
    worker.current = null;
    set(undefined);
  }
  function save(src: string, title: string) {
    if (worker.current || !user) return;
    const name = title.replace(/\.mp4$/i, "") + ".mp4";
    set({ name });
    function fail(error = "无法启动视频导出，请刷新页面后重试") {
      cancel();
      set({ name, error });
    }
    try {
      const task = (worker.current = new Worker(
        new URL(url, window.location.origin),
        { type: "module" },
      ));
      task.onerror = () => fail();
      task.onmessageerror = () => fail();
      task.onmessage = ({ data }) => {
        if (worker.current !== task) return;
        if (data.error) return fail(data.error);
        if (!data.file) return set({ name, percent: data.percent });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(data.file);
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 120000);
        cancel();
      };
      task.postMessage({ src });
    } catch {
      fail();
    }
  }
  const progress = state && (
    <div className="gradeProgress">
      <div role={state.error ? "alert" : "status"}>
        <span dir="auto">{state.name}</span>
        {state.error ??
          (state.percent === undefined
            ? "正在读取视频…"
            : "正在导出调色视频 " + state.percent + "%")}
      </div>
      <button type="button" onClick={cancel}>
        {state.error ? "关闭" : "取消导出"}
      </button>
    </div>
  );
  return { save, progress, busy: !!state && !state.error };
}
