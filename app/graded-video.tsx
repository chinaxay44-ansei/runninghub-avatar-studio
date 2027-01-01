"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { createRenderer } from "./video-renderer";

const clock = (n: number) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");

export function GradedVideo({
  src,
  title,
  hover = false,
  onSize,
  onFailure,
  onEnded,
}: {
  src: string;
  title?: string;
  hover?: boolean;
  onSize?: (s: { width: number; height: number; duration: number }) => void;
  onFailure: () => void;
  onEnded?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    screen = useRef<HTMLSpanElement>(null);
  const player = useRef<HTMLVideoElement | null>(null);
  const [ready, setReady] = useState(false),
    [error, fail] = useState(false);
  const [paused, pause] = useState(true),
    [muted, mute] = useState(false),
    [full, expand] = useState(false);
  const [length, duration] = useState(0),
    [pos, at] = useState(0);
  const failed = useEffectEvent(() => {
    fail(true);
    onFailure();
  });
  const ended = useEffectEvent(() => onEnded?.());
  const metadata = useEffectEvent((video: HTMLVideoElement) => {
    if (hover) return;
    duration(video.duration);
    onSize?.({
      width: video.videoWidth,
      height: video.videoHeight,
      duration: video.duration,
    });
  });
  useEffect(() => {
    if (!full) return;
    function leave(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.fullscreenElement) {
        e.preventDefault();
        expand(false);
      }
    }
    document.addEventListener("keydown", leave, true);
    return () => document.removeEventListener("keydown", leave, true);
  }, [full]);
  useEffect(() => {
    const target = screen.current!;
    const video = (player.current = document.createElement("video"));
    const events = new AbortController(),
      opts = { signal: events.signal };
    video.muted = hover;
    video.playsInline = true;
    video.disablePictureInPicture = true;
    let paint: (() => void) | undefined,
      handle = 0,
      started = false;
    const frames = typeof video.requestVideoFrameCallback === "function";
    const stop = () => {
      if (frames) video.cancelVideoFrameCallback(handle);
      else cancelAnimationFrame(handle);
    };
    const problem = () => {
      stop();
      events.abort();
      video.pause();
      target.replaceChildren();
      if (document.fullscreenElement === host.current && host.current)
        void document.exitFullscreen().catch(() => {});
      expand(false);
      failed();
    };
    function display() {
      if (video.readyState < 2 || !video.videoWidth || events.signal.aborted)
        return;
      try {
        paint ??= createRenderer(target, video);
        paint();
        if (!started) {
          started = true;
          setReady(true);
        }
      } catch {
        problem();
      }
    }
    function frame() {
      display();
      if (!video.paused && !video.ended)
        handle = frames
          ? video.requestVideoFrameCallback(frame)
          : requestAnimationFrame(frame);
    }
    video.addEventListener("loadedmetadata", () => metadata(video), opts);
    video.addEventListener("loadeddata", display, opts);
    video.addEventListener("seeked", display, opts);
    video.addEventListener(
      "playing",
      () => {
        stop();
        pause(false);
        frame();
      },
      opts,
    );
    video.addEventListener(
      "pause",
      () => {
        stop();
        pause(true);
        display();
      },
      opts,
    );
    video.addEventListener("ended", ended, opts);
    video.addEventListener("error", problem, opts);
    target.addEventListener("webglcontextlost", problem, {
      signal: events.signal,
      capture: true,
    });
    if (!hover) {
      video.addEventListener("timeupdate", () => at(video.currentTime), opts);
      document.addEventListener(
        "fullscreenchange",
        () => expand(document.fullscreenElement === host.current),
        opts,
      );
    }
    video.src = src;
    void video.play().catch(() => {
      if (!events.signal.aborted && hover) ended();
    });
    return () => {
      events.abort();
      stop();
      video.pause();
      video.removeAttribute("src");
      video.load();
      player.current = null;
      target
        .querySelector("canvas")
        ?.getContext("webgl2")
        ?.getExtension("WEBGL_lose_context")
        ?.loseContext();
      target.replaceChildren();
    };
  }, [src, hover]);

  function play() {
    const video = player.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => pause(true));
    else video.pause();
  }
  function volume() {
    const video = player.current;
    if (video) mute((video.muted = !video.muted));
  }
  function fullscreen() {
    if (full) {
      expand(false);
      if (document.fullscreenElement)
        void document.exitFullscreen().catch(() => {});
      return;
    }
    // Embedded browsers can silently ignore the native fullscreen request.
    // The dialog fills the viewport immediately in either case.
    expand(true);
    if (document.fullscreenEnabled)
      void host.current?.requestFullscreen?.().catch(() => {});
  }
  const picture = (
    <span
      ref={screen}
      className={
        hover
          ? "gradedSurface hoverPlayer" + (ready ? " ready" : "")
          : "gradedSurface"
      }
      aria-hidden="true"
    />
  );
  if (hover) return picture;
  return (
    <div
      className={full ? "gradedPlayer expanded" : "gradedPlayer"}
      ref={host}
      role="group"
      aria-label={title}
      onKeyDown={(e) => {
        const v = player.current;
        if (!v || e.target instanceof HTMLInputElement) return;
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          v.currentTime = Math.max(
            0,
            Math.min(length, v.currentTime + (e.key === "ArrowRight" ? 5 : -5)),
          );
        } else if (e.key === "m") volume();
        else if (e.key === "f") fullscreen();
      }}
    >
      <button
        type="button"
        className="gradedToggle"
        onClick={play}
        aria-label={paused ? "播放视频" : "暂停视频"}
      >
        {picture}
        {paused && ready && !error && (
          <span>
            <Play fill="currentColor" />
          </span>
        )}
      </button>
      {!ready && !error && (
        <span className="skeleton mediaSkeleton" aria-hidden="true" />
      )}
      {error ? (
        <span role="alert" className="mediaFallback">
          调色预览暂时不可用
        </span>
      ) : (
        <div className={"gradedControls" + (paused ? " shown" : "")}>
          <input
            type="range"
            min={0}
            max={length || 0}
            step="0.01"
            value={pos}
            aria-label="视频进度"
            onChange={(e) => {
              const n = Number(e.target.value);
              if (player.current) player.current.currentTime = n;
              at(n);
            }}
          />
          <button
            type="button"
            aria-label={paused ? "播放" : "暂停"}
            onClick={play}
          >
            {paused ? <Play /> : <Pause />}
          </button>
          <span>
            {clock(pos)} / {clock(length)}
          </span>
          <button
            type="button"
            aria-label={muted ? "取消静音" : "静音"}
            onClick={volume}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          <button
            type="button"
            aria-label={full ? "退出全屏" : "全屏"}
            onClick={fullscreen}
          >
            {full ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
      )}
    </div>
  );
}
