"use client";
import { GradedVideo } from "./graded-video";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";

// One player at most. A pointer merely being over a tile on first paint,
// a quick pass across the grid, touch scrolling and dragging never load it.
export function useVideoHover() {
  const [playing, show] = useState("");
  const target = useRef("");
  const timer = useRef<number | undefined>(undefined);
  const stop = useCallback(() => {
    if (!target.current) return;
    window.clearTimeout(timer.current);
    target.current = "";
    show("");
  }, []);
  const point = useCallback(
    (id: string, e: PointerEvent) => {
      if (
        e.pointerType !== "mouse" ||
        e.buttons ||
        document.hidden ||
        target.current === id
      )
        return;
      stop();
      target.current = id;
      timer.current = window.setTimeout(() => {
        if (target.current === id && !document.hidden) show(id);
      }, 280);
    },
    [stop],
  );
  useEffect(() => {
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("blur", stop);
    window.addEventListener("pagehide", stop);
    window.addEventListener("pointerdown", stop, true);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", stop);
      window.removeEventListener("blur", stop);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pointerdown", stop, true);
    };
  }, [stop]);
  return { playing, point, stop };
}

async function still(video: HTMLVideoElement): Promise<File | undefined> {
  const w = video.videoWidth,
    h = video.videoHeight;
  if (!w || !h) return;
  const scale = Math.min(1, 480 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.76),
  );
  if (blob?.size && blob.size <= 96 * 1024)
    return new File([blob], "poster.jpg", { type: "image/jpeg" });
}

function release(video: HTMLVideoElement) {
  video.pause();
  video.removeAttribute("src");
  // Cancel outstanding byte ranges and release buffered data immediately.
  video.load();
}

// Read only a local File during manual upload. Unsupported codecs do not
// prevent the original file being saved.
export async function localPoster(file: File) {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  let timer: number | undefined;
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const ready = await new Promise<boolean>((resolve) => {
      timer = window.setTimeout(() => resolve(false), 3500);
      video.onloadeddata = () => resolve(true);
      video.onerror = () => resolve(false);
      video.src = url;
    });
    if (ready) return await still(video);
  } catch {
    return undefined;
  } finally {
    window.clearTimeout(timer);
    video.onloadeddata = video.onerror = null;
    release(video);
    URL.revokeObjectURL(url);
  }
}

export function MediaSkeleton() {
  return <span className="skeleton mediaSkeleton" aria-hidden="true" />;
}

// Keep each placeholder tied to its source so a late result cannot cover
// a different image after changing folders or replacing an upload.
export function MediaImage({
  src,
  alt,
  lazy,
  onSize,
  onMissing,
}: {
  src: string;
  alt: string;
  lazy?: boolean;
  onSize?: (size: { width: number; height: number }) => void;
  onMissing?: () => void;
}) {
  const [result, finish] = useState<{ src: string; failed: boolean }>();
  const current = result?.src === src ? result : undefined;
  if (current?.failed)
    return <span className="mediaFallback">图片加载失败</span>;
  return (
    <>
      {src && (
        <img
          key={src}
          draggable={false}
          loading={lazy ? "lazy" : "eager"}
          decoding="async"
          src={src}
          alt={alt}
          onLoad={({ currentTarget }) => {
            finish({ src, failed: false });
            onSize?.({
              width: currentTarget.naturalWidth,
              height: currentTarget.naturalHeight,
            });
          }}
          onError={() => {
            finish({ src, failed: true });
            onMissing?.();
          }}
        />
      )}
      {!current && <MediaSkeleton />}
    </>
  );
}

export function PreviewVideo({
  src,
  title,
  onSize,
  onFailure,
}: {
  src: string;
  title: string;
  onSize: (size: { width: number; height: number; duration: number }) => void;
  onFailure: () => void;
}) {
  const [pending, setPending] = useState(true);
  return (
    <>
      <video
        autoPlay
        controls
        playsInline
        src={src}
        aria-label={title}
        onLoadedMetadata={({ currentTarget: video }) =>
          onSize({
            width: video.videoWidth,
            height: video.videoHeight,
            duration: video.duration,
          })
        }
        onLoadedData={() => setPending(false)}
        onPlaying={() => setPending(false)}
        onError={() => {
          setPending(false);
          onFailure();
        }}
      />
      {pending && <MediaSkeleton />}
    </>
  );
}

export function VideoCover({
  src,
  generated,
  poster,
  playing,
  stop,
  savePoster,
}: {
  src: string;
  poster?: string;
  generated: boolean;
  playing: boolean;
  stop: () => void;
  savePoster?: (file: File) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, fail] = useState("");
  const [captured, remember] = useState("");
  const cover = poster && failed !== poster ? poster : captured;
  useEffect(() => {
    if (!captured) return;
    return () => URL.revokeObjectURL(captured);
  }, [captured]);
  useEffect(() => {
    const video = ref.current;
    if (!video || !playing || generated) return;
    let disposed = false;
    video.muted = true;
    video.src = src;
    video.play().catch(() => {
      if (!disposed) stop();
    });
    return () => {
      disposed = true;
      release(video);
    };
  }, [playing, src, stop, generated]);
  return (
    <>
      {cover && (
        <MediaImage lazy alt="" src={cover} onMissing={() => fail(cover)} />
      )}
      {playing && !cover && <MediaSkeleton />}
      {playing && generated && (
        <GradedVideo
          key={src}
          src={src}
          hover
          onFailure={stop}
          onEnded={stop}
        />
      )}
      {playing && !generated && (
        <video
          ref={ref}
          muted
          playsInline
          preload="none"
          draggable={false}
          className="hoverPlayer"
          aria-hidden="true"
          disablePictureInPicture
          onPlaying={(e) => e.currentTarget.classList.add("ready")}
          onEnded={stop}
          onLoadedData={async (e) => {
            // Older manual uploads without a poster get one on first use.
            if (cover) return;
            const player = e.currentTarget;
            const frame = await still(player).catch(() => undefined);
            if (!frame || !player.isConnected) return;
            remember(URL.createObjectURL(frame));
            savePoster?.(frame);
          }}
        />
      )}
    </>
  );
}
