"use client";
import {
  useEffect,
  useId,
  useState,
  useRef,
  useCallback,
  useMemo,
  type FormEvent,
  type DragEvent,
  type CSSProperties,
} from "react";
import {
  Globe2,
  LockKeyhole,
  ChevronRight,
  ChevronDown,
  UserRound,
  LogOut,
  X,
  LoaderCircle,
  RefreshCw,
  Play,
  Pause,
  FolderOpen,
  Search,
  ArrowDownWideNarrow,
  Ellipsis,
  LayoutGrid,
  Rows3,
  Clock3,
  Upload,
  FileVideo,
  CircleAlert,
  CircleStop,
  ExternalLink,
  Pencil,
  Trash2,
  Pin,
  Maximize2,
} from "lucide-react";
import {
  arrange,
  elapsed,
  folderRows,
  visibleFolders,
  type FolderRow,
  togglePin,
  moveTile,
  defaultLayout,
  readDemo,
  defaultDemo,
  type DemoLayout,
} from "./board";
import { useTempo } from "./use-tempo";
import { GradedVideo } from "./graded-video";
import { useVideoExport } from "./use-video-export";
import { FileRename } from "./file-rename";
import { useStudioSurface } from "./glass";
import {
  localPoster,
  MediaImage,
  MediaSkeleton,
  PreviewVideo,
  useVideoHover,
  VideoCover,
} from "./video-preview";
import {
  generationLabel,
  canCancel,
  removeForMe,
  sharedCleanup,
  workflowNames,
  type Workflow,
  aspectRatios,
  defaultAspectRatio,
  type AspectRatio,
  uploadRequirement,
  validHeader,
  libraryTypes,
  libraryKind,
  fileLimit,
  fileHint,
  types,
  promptDefault,
  active,
  missingReceipt,
  boardKinds,
  type Kind,
  type Job,
  type BoardLayout,
  type InputFile,
  type Recipe,
  type Folder,
} from "./settings";
async function api(op: string, data?: File | object) {
  const form = data instanceof File;
  const r = await fetch("/api/studio?op=" + op, {
    method: "POST",
    keepalive: op === "run" || op === "cancel",
    headers: form
      ? {
          "X-Studio": "1",
          ...(op.startsWith("library&")
            ? { "X-File-Name": encodeURIComponent(data.name) }
            : {}),
        }
      : { "X-Studio": "1", "Content-Type": "application/json" },
    body: form ? data : JSON.stringify(data),
  });
  const value = (await r
    .json()
    .catch(() => ({ error: "网络异常，请稍后重试" }))) as {
    error?: string;
    status?: string;
    message?: string;
    name: string;
    id: string;
    jobs: Job[];
    serverNow: number;
    layout: BoardLayout;
    recipe: Recipe;
    folders: Folder[];
    delayed?: boolean;
    videoDeleted?: number;
    cancelPending?: number;
  };
  if (r.status === 401) window.dispatchEvent(new Event("expired"));
  if (!r.ok || value.error) throw Error(value.error || "服务暂时不可用");
  return value;
}
const errorText = (e: unknown) =>
  e instanceof Error && !(e instanceof TypeError)
    ? e.message
    : "网络异常，请稍后重试";
function useURL(file?: File) {
  const [url, set] = useState("");
  useEffect(() => {
    const u = file ? URL.createObjectURL(file) : "";
    set(u);
    return () => {
      if (u) URL.revokeObjectURL(u);
    };
  }, [file]);
  return url;
}
const time = (n: number) =>
  [Math.floor(n / 60), Math.floor(n % 60)]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");

type Media = Kind | "video";
type Asset = {
  id: string;
  folder: string;
  kind: Media;
  title: string;
  src: string;
  job?: Job;
  linkExpired?: boolean;
  photo?: number;
  voice?: number;
};
type MediaInfo = { width: number; height: number; duration?: number };
const libraryAccept = Object.values(libraryTypes)
  .flat()
  .map((x) => "." + x)
  .join(",");
const samples = ["演播室口播", "居家访谈", "每日简报"];

const demo = (n: number, kind: Media, title: string): Asset => ({
  id: "d" + n + kind,
  folder: "example",
  kind,
  title,
  src: kind === "image" ? "/presenters.png" : "/sample" + (n + 1) + ".mp3",
  photo: kind === "audio" ? undefined : n,
  voice: kind === "image" ? undefined : n,
});
const examples = [
  demo(0, "audio", "原音频"),
  demo(1, "video", "居家访谈 · 配音预览"),
  demo(0, "video", "演播室 · 配音预览"),
  demo(0, "image", "演播室口播"),
  demo(1, "audio", "口播节奏练习"),
  demo(2, "audio", "每日简报 · 原音频"),
  demo(2, "video", "每日简报 · 配音预览"),
  demo(2, "image", "播客主持人"),
  demo(1, "image", "居家访谈"),
];
const labels: Record<string, string> = {
  QUEUED: "排队中",
  RUNNING: "生成中",
  SUCCESS: "已完成",
  FAILED: "生成失败",
  CANCELED: "已取消",
  ENDED: "已结束",
  SUBMITTING: "提交中",
  UNKNOWN: "未收到任务号",
  CONFIRMING: "同步任务中",
  NO_RECORD: "未查到任务",
};
const statusLabel = (j: Job) =>
  j.cancelPending
    ? j.accepted
      ? "取消中"
      : "等待任务号后取消"
    : j.status === "FAILED" && j.accepted === 0
      ? "提交失败"
      : j.status === "SUBMITTING" && j.message
        ? "正在重连"
        : labels[j.status] || "处理中";

function ReceiptHelp({
  job,
  refresh,
}: {
  job: Job;
  refresh: () => Promise<void>;
}) {
  const [task, setTask] = useState("");
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState("");
  const reviewed = job.status === "NO_RECORD";
  async function reconcile(e: FormEvent) {
    e.preventDefault();
    if (checking || !task.trim()) return;
    setChecking(true);
    setFeedback("");
    try {
      await api("reconcile", { id: job.id, task: task.trim() });
      setFeedback("已核对任务号，正在同步结果。");
      await refresh();
    } catch (e) {
      setFeedback(errorText(e));
    } finally {
      setChecking(false);
    }
  }
  return (
    <div className="receiptHelp">
      <p>
        {reviewed
          ? "账单未查到这次提交。"
          : !job.mine
            ? "请由原提交人核对任务 ID。"
            : job.cancelPending
              ? "暂未确认取消，请留意账单。"
              : "请先核对账单，避免重复提交。"}
      </p>
      {!!job.mine && (
        <>
          <a
            href="https://www.runninghub.cn/call-api/bill-task"
            target="_blank"
            rel="noopener noreferrer"
          >
            查看账单 <ExternalLink aria-hidden="true" />
          </a>
          <details>
            <summary>
              <ChevronRight aria-hidden="true" />
              用任务 ID 同步
            </summary>
            <form onSubmit={reconcile}>
              <p>填写本次提交的任务 ID。只查询结果，不会重新生成。</p>
              <div>
                <input
                  value={task}
                  aria-label="RunningHub 任务 ID"
                  inputMode="numeric"
                  maxLength={24}
                  autoComplete="off"
                  placeholder="账单里的任务 ID"
                  onChange={(e) => {
                    setTask(e.target.value);
                    setFeedback("");
                  }}
                  disabled={checking}
                />
                <button
                  type="submit"
                  className="glass primary"
                  disabled={checking || !task.trim()}
                >
                  {checking ? "核对中" : "核对"}
                </button>
              </div>
              {feedback && <p role="status">{feedback}</p>}
            </form>
          </details>
        </>
      )}
    </div>
  );
}
const filters = [
  ["all", "全部"],
  ["image", "图片"],
  ["video", "视频"],
  ["audio", "音频"],
] as const;
const linkExpired = (job: Job, now: number) => now - job.checked >= 86400000;
function assetsFor(job: Job, now: number): Asset[] {
  return boardKinds(job, now).map((kind) => ({
    id: job.id + kind,
    folder: job.folder || "",
    kind,
    title: job.title,
    src: "/api/download?id=" + job.id + "&kind=" + kind + "&preview=1",
    job,
    linkExpired: linkExpired(job, now),
  }));
}

function Runtime({
  job,
  offset,
  detail = false,
}: {
  job: Job;
  offset: number;
  detail?: boolean;
}) {
  const running = active(job);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  const value = elapsed(job, now + offset);
  if (!value) return null;
  const label = running ? "已运行" : "总耗时";
  return (
    <span
      className={"runtime" + (running ? " running" : "")}
      aria-label={label + " " + value + "（含排队时间）"}
    >
      {!detail && <Clock3 aria-hidden="true" />}
      {!detail && <span>{running ? "已运行" : "耗时"}</span>}
      {value}
    </span>
  );
}
function Presenter({ n }: { n: number }) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  if (state === "failed")
    return <span className="mediaFallback">示例图片加载失败</span>;
  return (
    <>
      <svg
        viewBox={n * 512 + 1 + " 0 510 1024"}
        role="img"
        aria-label={samples[n]}
        className="person"
      >
        <image
          href="/presenters.png"
          width="1536"
          height="1024"
          onLoad={() => setState("ready")}
          onError={() => setState("failed")}
        />
      </svg>
      {state === "loading" && <MediaSkeleton />}
    </>
  );
}
async function examplePhoto(n: number) {
  const img = new Image();
  img.src = "/presenters.png";
  await img.decode();
  const c = document.createElement("canvas");
  c.width = 508;
  c.height = 1024;
  c.getContext("2d")!.drawImage(
    img,
    n * 512 + 2,
    0,
    508,
    1024,
    0,
    0,
    508,
    1024,
  );
  const blob = await new Promise<Blob | null>((ok) =>
    c.toBlob(ok, "image/png"),
  );
  if (!blob) throw Error("照片读取失败");
  return new File([blob], samples[n] + ".png", { type: "image/png" });
}
function Wave({ src, position = 0 }: { src?: string; position?: number }) {
  const ink = useId();
  const [peaks, set] = useState<number[]>();
  useEffect(() => {
    if (!src) return;
    let alive = true;
    async function draw() {
      const res = await fetch(src!);
      const bytes = await res.arrayBuffer();
      if (!alive) return;
      const ctx = new OfflineAudioContext(1, 1, 8000);
      const data = (await ctx.decodeAudioData(bytes)).getChannelData(0);
      const arr = Array.from({ length: 128 }, (_, i) => {
        let peak = 0;
        for (
          let j = Math.floor((i * data.length) / 128);
          j < ((i + 1) * data.length) / 128;
          j += 4
        )
          peak = Math.max(peak, Math.abs(data[j] || 0));
        return peak;
      });
      if (alive) set(arr.map((x) => x / Math.max(...arr, 0.01)));
    }
    draw().catch(() => {
      if (alive) set([]);
    });
    return () => {
      alive = false;
    };
  }, [src]);
  if (src && !peaks)
    return <span className="skeleton waveSkeleton" aria-hidden="true" />;
  return (
    <svg
      className="wave"
      viewBox="0 0 384 60"
      preserveAspectRatio="none"
      fill={`url(#${ink})`}
      aria-hidden
    >
      <defs>
        <linearGradient id={ink} gradientUnits="userSpaceOnUse" x1="0" x2="384">
          <stop stopColor="var(--wave-start, #f6bedd)" />
          <stop offset=".48" stopColor="var(--wave-mid, #c1a2ff)" />
          <stop offset="1" stopColor="var(--wave-end, #a4e9e1)" />
        </linearGradient>
      </defs>
      {Array.from({ length: 128 }, (_, i) => {
        const h =
          3 +
          52 *
            (peaks?.[i] ??
              Math.abs(Math.sin(i * 52.8) * Math.cos(i * 0.18)) * 0.86);
        return (
          <rect
            key={i}
            x={i * 3}
            y={(60 - h) / 2}
            width="2"
            height={h}
            rx="1"
            fill={i / 128 < position ? "#fff" : undefined}
          />
        );
      })}
    </svg>
  );
}
function Sound({
  src,
  title,
  remove,
  replace,
  disabled,
  onBadFile,
}: {
  src: string;
  title: string;
  remove?: () => void;
  replace?: () => void;
  disabled?: boolean;
  onBadFile?: () => void;
}) {
  const ref = useRef<HTMLAudioElement>(null),
    [playing, play] = useState(false),
    [len, dur] = useState(0),
    [pos, seek] = useState(0),
    [bad, fail] = useState(false);
  return (
    <div className={"sound " + (replace ? "replaceable" : "")}>
      {replace && (
        <button
          type="button"
          className="replaceAudio"
          disabled={disabled}
          aria-label="点击更换音频"
          onClick={replace}
        />
      )}
      <audio
        ref={ref}
        src={src}
        onLoadedMetadata={(e) => dur(e.currentTarget.duration)}
        onTimeUpdate={(e) => seek(e.currentTarget.currentTime)}
        onPlay={() => play(true)}
        onPause={() => play(false)}
        onError={() => {
          fail(true);
          onBadFile?.();
        }}
      />
      <div className="audioName">
        <span>
          {bad ? "音频不可用，请重新选择" : title}
          {replace && <small>点击更换</small>}
        </span>
        {remove && (
          <button aria-label="移除音频" onClick={remove}>
            <X />
          </button>
        )}
      </div>
      <div className="track">
        <Wave src={src} position={pos / (len || 1)} />
      </div>
      <div className="times">
        <button
          aria-label={playing ? "暂停" : "播放音频"}
          onClick={() =>
            playing
              ? ref.current?.pause()
              : ref.current?.play().catch(() => fail(true))
          }
        >
          {playing ? <Pause /> : <Play />}
        </button>
        {time(pos)} – {time(len)}
        <span>{len.toFixed(1)}s</span>
      </div>
    </div>
  );
}
const workflowOptions = Object.keys(workflowNames) as Workflow[];

const workflowHints = {
  general: "可用提示词调整动作",
  quick: "只用照片和音频生成，建议使用半身近景",
  sensenova: "商汤 Sensenova Realita，可选择画面比例",
};

function ratioLabel(ratio: AspectRatio) {
  const [w, h] = ratio.split(":").map(Number);
  const label =
    w === h ? "方形" : w < h ? "竖屏" : ratio === "21:9" ? "超宽屏" : "横屏";
  return ratio + " · " + label;
}

function RatioPicker({
  value,
  onChange,
  disabled,
}: {
  value: AspectRatio;
  onChange: (ratio: AspectRatio) => void;
  disabled: boolean;
}) {
  const [w, h] = value.split(":").map(Number);
  const scale = 16 / Math.max(w, h);
  return (
    <label className="ratioSetting">
      画面比例
      <span aria-hidden="true">
        <i style={{ width: w * scale, height: h * scale }} />
        {ratioLabel(value)}
        <ChevronDown />
      </span>
      <select
        aria-label="画面比例"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as AspectRatio)}
      >
        {(Object.keys(aspectRatios) as AspectRatio[]).map((ratio) => (
          <option key={ratio} value={ratio}>
            {ratioLabel(ratio)}
          </option>
        ))}
      </select>
    </label>
  );
}

function GenerationSettings({ job }: { job: Job }) {
  const [saved, setSaved] = useState<Recipe>();
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  return (
    <details
      className="generationSettings"
      onToggle={async (e) => {
        if (!e.currentTarget.open || saved || state === "loading") return;
        setState("loading");
        try {
          const { recipe } = await api("recipe", { id: job.id });
          setSaved(recipe);
          setState("idle");
        } catch {
          setState("failed");
        }
      }}
    >
      <summary>
        <ChevronRight aria-hidden="true" />
        生成参数
      </summary>
      <dl>
        {saved && (
          <>
            <dt>音频速度</dt>
            <dd>{saved.fast ? "1.1 倍" : "原速"}</dd>
          </>
        )}
        {job.task && (
          <>
            <dt>任务 ID</dt>
            <dd>{job.task}</dd>
          </>
        )}
      </dl>
      {state === "loading" && <span role="status">读取中…</span>}
      {state === "failed" && (
        <span role="status">暂时无法读取，重新展开可重试。</span>
      )}
      {saved?.workflow === "general" && saved.prompt && (
        <>
          <h3>生成提示词</h3>
          <p>{saved.prompt}</p>
        </>
      )}
    </details>
  );
}
const canEdit = (a: Asset) => a.job?.model !== "upload" || a.kind !== "video";
function deleteHint(a: Asset, shared: boolean) {
  const job = a.job;
  if (!job) return "仅从本机移除，可在示例文件夹恢复。";
  if (removeForMe(job))
    return "仅从你的看板移除，其他人仍可查看，原任务不受影响。";
  if (sharedCleanup(job))
    return (
      (shared ? "所有成员将看不到这条记录。" : "") +
      "原始素材和其他作品会保留。"
    );
  if (missingReceipt(job) && !job.cancelPending && !canCancel(job))
    return "删除后无法接收结果。请先核对账单，任务可能仍在计费。";
  if (active(job) || missingReceipt(job))
    return job.cancelPending
      ? "删除后无法接收结果。取消请求仍会处理，费用以实际用量为准。"
      : "删除后无法接收结果。任务可能继续运行并计费，如需停止，请先取消生成。";
  return (shared ? "所有成员将看不到这个文件。" : "") + "删除后无法恢复。";
}
const savePoster = (id: string, file: File) =>
  api("poster&id=" + encodeURIComponent(id), file).catch(() => undefined);
const dropFormat = "application/x-avatar-asset";
type TileProps = {
  a: Asset;
  hover: ReturnType<typeof useVideoHover>;
  offset: number;
  open: (size?: MediaInfo) => void;
  reedit: () => void;
  rename: () => void;
  locked: boolean;
  remove: () => void;
  cancel: () => void;
  pin: () => void;
  pinned: boolean;
  moving: string;
  marker: string;
  begin: (id: string) => void;
  over: (id: string) => void;
  move: (id: string, target: string) => void;
  step: (delta: number) => void;
};
function BoardSkeleton({
  compact,
  single,
}: {
  compact: boolean;
  single: boolean;
}) {
  return (
    <div
      className={
        "tiles personal" +
        (compact ? " compact" : "") +
        (single ? " single" : "")
      }
      role="status"
      aria-label="正在加载任务和素材"
    >
      {Array.from({ length: 9 }, (_, i) => (
        <div className="tile" key={i} aria-hidden="true">
          <div className="cover skeleton" />
          <div className="caption">
            <span className="skeleton" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Tile({
  a,
  hover,
  offset,
  open,
  reedit,
  rename,
  locked,
  remove,
  cancel,
  pin,
  pinned,
  moving,
  marker,
  begin,
  over,
  move,
  step,
}: TileProps) {
  const thumbnailSize = useRef<MediaInfo | undefined>(undefined);
  const j = a.job,
    video = a.kind === "video",
    waiting = j && video && j.status !== "SUCCESS";
  const pinTitle = pinned ? "取消置顶" : "置顶";
  return (
    <div
      className={["tile", a.kind, marker, moving === a.id ? "moving" : ""].join(
        " ",
      )}
      onDragOver={(e) => {
        if (!moving) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        over(a.id);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) over("");
      }}
      onDrop={(e) => {
        if (!moving) return;
        e.preventDefault();
        move(moving, a.id);
      }}
    >
      <button
        className="tileOpen"
        onPointerMove={
          j && video && !waiting && !moving
            ? (e) => hover.point(a.id, e)
            : undefined
        }
        onPointerLeave={hover.stop}
        onPointerCancel={hover.stop}
        onClick={() => open(thumbnailSize.current)}
        aria-label={a.title + (j && waiting ? " " + statusLabel(j) : "")}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(dropFormat, a.id);
          e.dataTransfer.effectAllowed = "copyMove";
          begin(a.id);
        }}
        onDragEnd={() => begin("")}
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight F2"
        onKeyDown={(e) => {
          if (e.key === "F2") {
            e.preventDefault();
            rename();
            return;
          }
          if (!e.altKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
          e.preventDefault();
          step(e.key === "ArrowLeft" ? -1 : 1);
        }}
      >
        <div className="cover">
          {a.kind === "audio" ? (
            <div className="music">
              <span className="waveLine">
                <Wave />
                <i className="play" aria-hidden="true">
                  <Play fill="currentColor" />
                </i>
              </span>
              <span className="audioTitle" dir="auto">
                {a.title}
              </span>
              <small>音频</small>
            </div>
          ) : a.photo !== undefined ? (
            <Presenter n={a.photo} />
          ) : video ? (
            waiting ? (
              <div className="waiting" data-state={j!.status}>
                {active(j!) ? (
                  <LoaderCircle className="spin" />
                ) : missingReceipt(j!) ? (
                  <CircleAlert />
                ) : (
                  <FileVideo />
                )}
                {statusLabel(j!)}
                {j!.status === "UNKNOWN" && !j!.cancelPending && (
                  <small>请先查账单，避免重复生成</small>
                )}
                <Runtime job={j!} offset={offset} />
              </div>
            ) : (
              <VideoCover
                src={a.src}
                generated={!!j && j.model !== "upload"}
                playing={hover.playing === a.id}
                stop={hover.stop}
                poster={
                  j?.coverId
                    ? "/api/download?id=" +
                      encodeURIComponent(j.coverId) +
                      "&kind=" +
                      (j.model === "upload" ? "poster" : "image") +
                      "&preview=1"
                    : undefined
                }
                savePoster={
                  j?.mine && j.model === "upload" && !j.coverId
                    ? (file) => {
                        void savePoster(j.id, file);
                      }
                    : undefined
                }
              />
            )
          ) : (
            <MediaImage
              lazy
              src={a.src}
              alt={a.title}
              onSize={(size) => {
                thumbnailSize.current = size;
              }}
            />
          )}
          {video && !waiting && (
            <>
              <i className="play" aria-hidden="true">
                <Play fill="currentColor" />
              </i>
              {j && !j.archived && (
                <span className="badge">
                  {a.linkExpired ? "链接失效" : "转存中"}
                </span>
              )}
            </>
          )}
          {j?.workflow && j.workflow !== "general" && (
            <span className="workflowMark">{workflowNames[j.workflow]}</span>
          )}
          {pinned && (
            <span className="pin" aria-hidden="true">
              <Pin fill="currentColor" />
            </span>
          )}
        </div>
        <span className="caption">
          <span dir="auto">{a.title}</span>
          {j && !waiting && j.model !== "upload" && (
            <Runtime job={j} offset={offset} />
          )}
        </span>
      </button>
      <div className="tileTools">
        <button type="button" aria-label={"重命名 " + a.title} onClick={rename}>
          <Pencil aria-hidden="true" />
        </button>
        <button
          type="button"
          className="trash"
          aria-label={"删除 " + a.title}
          onClick={remove}
        >
          <Trash2 aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={pinTitle + " " + a.title}
          aria-pressed={pinned}
          onClick={pin}
        >
          <Pin aria-hidden="true" />
        </button>
      </div>
      {(canEdit(a) || (j && video && canCancel(j))) && (
        <div className="tileQuick">
          {canEdit(a) && (
            <button
              type="button"
              className="tileEdit"
              disabled={locked}
              aria-describedby={
                j && j.model !== "upload" ? "edit-task-hint" : "edit-asset-hint"
              }
              aria-label={"重新编辑 " + a.title}
              onClick={reedit}
            >
              重新编辑
            </button>
          )}
          {j && video && canCancel(j) && (
            <button
              type="button"
              className="tileStop"
              aria-label={"取消生成 " + a.title}
              onClick={cancel}
            >
              取消生成
            </button>
          )}
        </div>
      )}
    </div>
  );
}
type Mode =
  | "login"
  | "create"
  | "rename"
  | "remove"
  | "deleteAsset"
  | "cancel"
  | "asset"
  | "move"
  | "photo"
  | "logout";
export default function Studio() {
  const surface = useStudioSurface();
  const hover = useVideoHover();
  // Only mask the board until its first snapshot. Polls and manual refreshes
  // keep existing cards, scroll position and real empty folders intact.
  const [boardState, setBoardState] = useState<
    "session" | "loading" | "ready" | "failed"
  >("session");
  const [name, user] = useState(""),
    [folders, setFolders] = useState<Folder[]>([]),
    [jobs, setJobs] = useState<Job[]>([]),
    [clockOffset, setClockOffset] = useState(0),
    [collapsed, setCollapsed] = useState(new Set<string>()),
    [parentId, setParentId] = useState("");
  const [selected, pick] = useState("example"),
    [filter, show] = useState("all"),
    [search, query] = useState(""),
    [finding, find] = useState(false),
    [reverse, sort] = useState(false),
    [zoom, scale] = useState(2),
    [compact, grid] = useState(false),
    [hidden, hide] = useState(false),
    [shared, share] = useState(false),
    [speedUpAudio, speed] = useState(false);
  const [layout, setLayout] = useState<BoardLayout>(defaultLayout),
    [demoBoard, setDemoBoard] = useState<DemoLayout>(defaultDemo),
    [moving, drag] = useState(""),
    [overId, over] = useState(""),
    [external, highlight] = useState(false),
    [uploading, progress] = useState(""),
    [receipt, report] = useState("");
  const layoutRev = useRef(0),
    submitting = useRef(false),
    saving = useRef(false),
    member = useRef(""),
    queue = useRef(Promise.resolve()),
    boardRef = useRef<HTMLDivElement>(null),
    directoryRef = useRef<HTMLDivElement>(null);
  const [menu, options] = useState(""),
    [busy, work] = useState(""),
    [loading, load] = useState(false),
    [sending, send] = useState(false),
    [error, warn] = useState(""),
    [notice, tell] = useState(""),
    [offline, delay] = useState(false);
  const [img, picture] = useState<File>(),
    [audio, sound] = useState<File>(),
    [fileIssue, setFileIssue] = useState<{ kind: Kind; message: string }>(),
    [workflow, setWorkflow] = useState<Workflow>("general"),
    [aspectRatio, setAspectRatio] = useState<AspectRatio>(defaultAspectRatio),
    [prompt, edit] = useState(promptDefault);
  const [mode, modal] = useState<Mode>("login"),
    [entry, type] = useState(""),
    [target, focus] = useState<FolderRow>(),
    [asset, view] = useState<Asset>(),
    [renaming, setRenaming] = useState<Asset>(),
    [mediaInfo, setMediaInfo] = useState<MediaInfo>();
  const previewPress = useRef<{
    target: EventTarget;
    x: number;
    y: number;
  } | null>(null);
  const inputPhoto = useRef<{ src: string; size: MediaInfo } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null),
    text = useRef<HTMLInputElement>(null),
    more = useRef<HTMLDetailsElement>(null),
    libraryInput = useRef<HTMLInputElement>(null),
    origins = useRef(new WeakMap<File, string>()),
    imageInput = useRef<HTMLInputElement>(null),
    audioInput = useRef<HTMLInputElement>(null),
    epoch = useRef(0);
  const tempo = useTempo(audio, speedUpAudio);
  const videoExport = useVideoExport(name);
  useEffect(() => setFileIssue(undefined), [img, audio, name]);
  const general = workflow === "general";
  const senseNova = workflow === "sensenova";

  const imageURL = useURL(img),
    audioURL = useURL(tempo.file);
  const demoMode = !name || selected === "example";
  const checkingSession = boardState === "session";
  const loadingFolders = checkingSession || boardState === "loading";
  const loadingBoard =
    checkingSession || (boardState === "loading" && !demoMode);
  const rows = useMemo(() => folderRows(folders), [folders]);
  const byId = useMemo(() => new Map(rows.map((f) => [f.id, f])), [rows]);
  const destination = byId.get(selected);
  const targetName = destination?.path || "未分类";
  const parentFolder = byId.get(parentId);
  useEffect(() => {
    const panel = directoryRef.current;
    if (!panel || search.trim()) return;
    // Only scroll the folder strip. Moving the page would pull mobile users
    // away from the generation panel when they restore their last folder.
    function revealSelection() {
      const current = panel?.querySelector(".dir.selected");
      if (!panel || !current) return;
      const box = panel.getBoundingClientRect();
      const row = current.getBoundingClientRect();
      if (row.left < box.left) panel.scrollLeft += row.left - box.left;
      else if (row.right > box.right) panel.scrollLeft += row.right - box.right;
      if (row.top < box.top) panel.scrollTop += row.top - box.top;
      else if (row.bottom > box.bottom)
        panel.scrollTop += row.bottom - box.bottom;
    }
    revealSelection();
    const observer = new ResizeObserver(revealSelection);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [selected, destination?.id, hidden, search, collapsed]);
  const now = Date.now() + clockOffset;
  const actual = jobs.flatMap((job) => assetsFor(job, now));
  const availableExamples = examples
    .filter((item) => !demoBoard.hidden.includes(item.id))
    .map((item) => ({
      ...item,
      title: demoBoard.names[item.id] || item.title,
    }));
  const board = demoMode ? demoBoard : layout;
  const list = arrange(demoMode ? availableExamples : actual, board, reverse);
  const pinned = new Set(board.pins);
  const dragged = list.find((item) => item.id === moving);
  const counts = new Map<string, number>();
  for (const a of actual) counts.set(a.folder, (counts.get(a.folder) || 0) + 1);
  const visible = list.filter(
    (a) =>
      (selected === "*" || a.folder === selected) &&
      (filter === "all" || a.kind === filter),
  );
  const movingIndex = visible.findIndex((a) => a.id === moving);
  const pending = jobs.filter(
    (j) =>
      active(j) ||
      (j.status === "SUCCESS" &&
        !j.videoDeleted &&
        !j.archived &&
        !linkExpired(j, now)),
  ).length;
  const reset = () => {
    picture(undefined);
    sound(undefined);
    speed(false);
    edit(promptDefault);
    setWorkflow("general");
    setAspectRatio(defaultAspectRatio);
    tell("");
  };
  function reveal(id: string) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      for (let row = byId.get(id); row; row = byId.get(row.parent))
        next.delete(row.id);
      return next;
    });
  }
  function change(id: string) {
    pick(id);
    const parent = byId.get(id)?.parent;
    if (parent) reveal(parent);
    options("");
    show("all");
    tell("");
    if (name) sessionStorage.setItem("folder", id);
  }
  function open(m: Mode, f?: FolderRow, a?: Asset, size?: MediaInfo) {
    hover.stop();
    setParentId(m === "create" ? f?.id || "" : m === "rename" ? f!.parent : "");
    options("");
    warn("");
    type(m === "rename" ? f!.name : m === "move" ? a?.job?.folder || "" : "");
    share(m === "rename" && !!f?.shared);
    focus(f);
    view(a);
    // A cached image in a closed dialog may not fire a second load event.
    const photo = inputPhoto.current;
    setMediaInfo(
      m === "photo" && img && photo?.src === imageURL ? photo.size : size,
    );
    modal(m);
    dialog.current?.scrollTo(0, 0);
    dialog.current?.showModal();
    requestAnimationFrame(() => {
      text.current?.focus();
      text.current?.select();
    });
  }
  const login = (n: string) => {
    if (!n) sessionStorage.removeItem("folder");
    epoch.current++;
    user(n);
    setBoardState(n ? "loading" : "ready");
    member.current = n;
    progress("");
    report("");
    highlight(false);
    layoutRev.current++;
    saving.current = false;
    setLayout(defaultLayout);
    setRenaming(undefined);
    setDemoBoard(readDemo(n));
    sort(false);
    drag("");
    over("");
    setJobs([]);
    setFolders([]);
    setCollapsed(new Set());
    setClockOffset(0);
    origins.current = new WeakMap();
    pick(n ? (sessionStorage.getItem("folder") ?? "*") : "example");
    show("all");
    delay(false);
    load(false);
    query("");
    find(false);
    tell("");
  };
  useEffect(() => {
    setDemoBoard(readDemo(""));
    const expired = () => {
      reset();
      login("");
      open("login");
    };
    window.addEventListener("expired", expired);
    const v = epoch.current;
    api("session")
      .then((r) => {
        if (v !== epoch.current) return;
        if (r.name) login(r.name);
        else setBoardState("ready");
      })
      .catch(() => {
        if (v !== epoch.current) return;
        setBoardState("ready");
        tell("连接失败，请刷新页面");
      });
    return () => window.removeEventListener("expired", expired);
  }, []);
  useEffect(() => {
    if (!name) return;
    // Long-lived tabs renew on use, never from the background task poll.
    const hour = 60 * 60 * 1000;
    let nextCheck = Date.now() + hour;
    let disposed = false;
    function resume() {
      if (document.hidden || Date.now() < nextCheck) return;
      nextCheck = Date.now() + hour;
      void api("session")
        .then((session) => {
          if (!disposed && member.current === name && session.name !== name)
            window.dispatchEvent(new Event("expired"));
        })
        .catch(() => {
          // A temporary network error is not a sign-out.
          nextCheck = Date.now() + 60000;
        });
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pointerdown", resume);
    window.addEventListener("keydown", resume);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
    };
  }, [name]);
  const refresh = useCallback(async () => {
    if (!name) return;
    const v = ++epoch.current,
      revision = layoutRev.current,
      wasSaving = saving.current;
    load(true);
    try {
      const r = await api("list").catch(async (e) => {
        if (v !== epoch.current) throw e;
        await new Promise((ok) => setTimeout(ok, 800));
        if (v !== epoch.current) throw e;
        return api("list");
      });
      if (v === epoch.current) {
        setBoardState("ready");
        setJobs(r.jobs);
        setClockOffset((r.serverNow || Date.now()) - Date.now());
        if (!wasSaving && revision === layoutRev.current && !saving.current)
          setLayout(r.layout || defaultLayout);
        setFolders(r.folders);
        delay(!!r.delayed);
        pick((id) =>
          !id ||
          id === "*" ||
          id === "example" ||
          r.folders.some((f) => f.id === id)
            ? id
            : "*",
        );
      }
    } catch (e) {
      if (v === epoch.current) {
        setBoardState((state) => (state === "ready" ? state : "failed"));
        delay(true);
      }
    } finally {
      if (v === epoch.current) load(false);
    }
  }, [name]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!name || loading) return;
    const t = setTimeout(refresh, pending || offline ? 8000 : 45000);
    return () => clearTimeout(t);
  }, [name, pending, offline, loading, refresh]);
  function saveDemo(next: DemoLayout) {
    setDemoBoard(next);
    try {
      localStorage.setItem("example-board:" + name, JSON.stringify(next));
    } catch {
      tell("当前浏览器无法保存示例顺序");
    }
  }
  function saveLayout(next: BoardLayout) {
    if (demoMode) return saveDemo({ ...demoBoard, ...next });
    const ids = new Set(actual.map((item) => item.id));
    const current = {
      order: next.order.filter((id) => ids.has(id)),
      pins: next.pins.filter((id) => ids.has(id)),
    };
    const revision = ++layoutRev.current;
    setLayout(current);
    saving.current = true;
    // Serialize quick drops so a slower request never overwrites a newer order.
    queue.current = queue.current.then(async () => {
      if (member.current !== name || revision !== layoutRev.current) return;
      try {
        await api("arrange", current);
      } catch (e) {
        if (revision === layoutRev.current) {
          tell(errorText(e));
          saving.current = false;
          void refresh();
        }
      } finally {
        if (revision === layoutRev.current) saving.current = false;
      }
    });
  }
  function startRename(a: Asset) {
    hover.stop();
    options("");
    setRenaming(a);
  }
  async function renameFile(next: string) {
    if (!renaming) return;
    const { id, kind, job } = renaming;
    if (job) {
      const result = await api("renameAsset", { id: job.id, kind, name: next });
      if (member.current !== name) return;
      next = result.name;
      setJobs((items) =>
        items.map((item) =>
          item.id === job.id ? { ...item, title: next } : item,
        ),
      );
      void refresh();
    } else {
      saveDemo({ ...demoBoard, names: { ...demoBoard.names, [id]: next } });
    }
    view((prev) => (prev?.id === id ? { ...prev, title: next } : prev));
  }
  function pinItem(id: string) {
    saveLayout(togglePin(board, id));
    if (!pinned.has(id))
      boardRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }
  function beginDrag(id: string) {
    drag(id);
    over("");
    if (id) tell("");
  }
  function reposition(id: string, target: string) {
    beginDrag("");
    if (!id || !target || id === target) return;
    const next = moveTile(
      list.map((a) => a.id),
      board.pins,
      id,
      target,
    );
    sort(false);
    saveLayout(next);
  }
  function dropZone(kind: Kind) {
    const generated =
      dragged?.kind === "video" &&
      dragged.job &&
      dragged.job.model !== "upload";
    const valid = (generated || dragged?.kind === kind) && !busy;
    return {
      className:
        (kind === "image" ? "photo" : "audioBox") +
        (valid ? " accepts" : "") +
        (valid && overId === kind ? " dropping" : ""),
      onDragOver: (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        if (moving) {
          e.dataTransfer.dropEffect = valid ? "copy" : "none";
          over(kind);
        }
      },
      onDragLeave: () => over(""),
      onDrop: (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        const source = e.dataTransfer.getData(dropFormat);
        beginDrag("");
        if (source) {
          if (!valid || !dragged || dragged.id !== source)
            return tell(kind === "image" ? "请拖入口播图" : "请拖入口播音频");
          if (generated && dragged.job) void reuseParameter(dragged.job, kind);
          else void reuse(dragged, true);
        } else void choose(kind, e.dataTransfer.files[0]);
      },
    };
  }
  async function handle(e: FormEvent) {
    e.preventDefault();
    if (sending) return;
    send(true);
    warn("");
    try {
      if (mode === "login") {
        login((await api("login", { name: entry.trim() })).name);
      } else if (mode === "logout") {
        await api("logout");
        login("");
        reset();
      } else if (mode === "cancel" && asset?.job) {
        const id = asset.job.id;
        const result = await api("cancel", { id });
        const stopped = result.status === "CANCELED";
        setJobs((items) =>
          items.map((j) => {
            if (j.id !== id || (!active(j) && !j.awaitingReceipt)) return j;
            return stopped
              ? {
                  ...j,
                  status: "CANCELED",
                  cancelPending: 0,
                  finished: Date.now() + clockOffset,
                  message: "",
                }
              : { ...j, cancelPending: 1 };
          }),
        );
        tell(
          stopped
            ? "已取消「" + asset.title + "」"
            : result.message || "正在申请取消",
        );
        void refresh();
      } else if (mode === "deleteAsset" && asset) {
        if (asset.job) {
          await api("deleteAsset", {
            id: asset.job.id,
            kind: asset.kind,
            onlyMine: removeForMe(asset.job),
            expectedStatus: asset.job.status,
          });
          setJobs((prev) =>
            prev.map((j) =>
              j.id !== asset.job!.id
                ? j
                : asset.kind === "video"
                  ? { ...j, videoDeleted: 1 }
                  : asset.kind === "image"
                    ? { ...j, imageKey: null }
                    : { ...j, audioKey: null },
            ),
          );
          setLayout((prev) => ({
            pins: prev.pins.filter((k) => k !== asset.id),
            order: prev.order.filter((k) => k !== asset.id),
          }));
          void refresh();
        } else {
          saveDemo({
            ...demoBoard,
            order: demoBoard.order.filter((k) => k !== asset.id),
            pins: demoBoard.pins.filter((k) => k !== asset.id),
            hidden: [...demoBoard.hidden, asset.id],
          });
        }
        tell(
          (asset.job && removeForMe(asset.job)
            ? "已从我的看板移除「"
            : "已删除「") +
            asset.title +
            "」",
        );
      } else if (mode === "move") {
        await api("move", { id: asset?.job?.id, folder: entry });
        query("");
        find(false);
        change(entry);
        void refresh();
      } else {
        const value = await api(mode, {
          name: entry.trim(),
          folder: mode === "create" ? undefined : target?.id,
          parent: mode === "create" ? parentId : undefined,
          descendants: mode === "remove" ? target?.descendants : undefined,
          shared: parentId ? undefined : shared,
        });
        if (mode === "create") {
          reveal(parentId);
          pick(value.id);
          sessionStorage.setItem("folder", value.id);
          show("all");
          query("");
          find(false);
        }
        if (mode === "remove" && target) {
          for (let row = destination; row; row = byId.get(row.parent)) {
            if (row.id === target.id) {
              change("");
              break;
            }
          }
        }
        await refresh();
      }
      dialog.current?.close();
    } catch (e) {
      warn(errorText(e));
      if (mode === "cancel" || mode === "deleteAsset") void refresh();
    } finally {
      send(false);
    }
  }
  async function choose(kind: Kind, file?: File) {
    if (!file || busy) return;
    tell("");
    setFileIssue(undefined);
    const ext = file.name.split(".").pop()!.toLowerCase();
    const invalid = (message: string) => setFileIssue({ kind, message });
    if (!file.name.includes(".") || !types[kind].includes(ext))
      return invalid("格式不支持");
    if (!file.size) return invalid("文件为空");
    if (file.size > fileLimit[kind]) return invalid("文件过大");
    try {
      if (
        !validHeader(new Uint8Array(await file.slice(0, 16).arrayBuffer()), ext)
      )
        return invalid("文件内容与格式不符");
      if (kind === "image") {
        (await createImageBitmap(file)).close();
        picture(file);
      } else sound(file);
    } catch {
      invalid("文件无法读取");
    }
  }
  function inputProblem(kind: Kind) {
    return (
      fileIssue?.kind === kind && (
        <p role="alert" className="fileIssue">
          <CircleAlert aria-hidden="true" />
          <span>
            {fileIssue.message}。{uploadRequirement[kind]}。
          </span>
          <button
            type="button"
            aria-label="关闭文件提示"
            onClick={() => setFileIssue(undefined)}
          >
            <X />
          </button>
        </p>
      )
    );
  }
  async function loadInput(ref: InputFile, kind: Kind, demoUrl?: string) {
    const res = await fetch(
      demoUrl ||
        "/api/download?id=" +
          encodeURIComponent(ref.id) +
          "&kind=" +
          kind +
          "&preview=1",
    );
    if (!res.ok) throw Error("素材不可用，请检查权限或保存期限");
    const blob = await res.blob();
    const ext = (
      {
        "image/jpeg": "jpg",
        "image/webp": "webp",
        "image/png": "png",
        "audio/wav": "wav",
        "audio/x-wav": "wav",
        "audio/mp4": "m4a",
        "audio/mpeg": "mp3",
      } as Record<string, string>
    )[blob.type.split(";")[0]];
    if (!ext || !types[kind].includes(ext) || !blob.size)
      throw Error("素材格式无法读取");
    const file = new File([blob], ref.title + "." + ext, { type: blob.type });
    if (!demoUrl) origins.current.set(file, ref.id);
    return file;
  }
  function focusPanel(expand: boolean) {
    requestAnimationFrame(() => {
      if (expand && more.current) more.current.open = true;
      if (window.matchMedia("(max-width:800px)").matches)
        window.scrollTo({ top: 0, behavior: "smooth" });
      else if (expand)
        more.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }
  async function reuse(a: Asset, dropped = false) {
    if (busy || !canEdit(a)) return;
    work("正在载入素材");
    tell("");
    try {
      const demoImage =
        a.photo !== undefined ? await examplePhoto(a.photo) : undefined;
      const kind = a.kind === "image" ? "image" : "audio";
      const file = a.job
        ? await loadInput({ id: a.job.id, title: a.title }, kind)
        : a.voice !== undefined
          ? await loadInput({ id: a.id, title: a.title }, "audio", a.src)
          : undefined;
      if (member.current !== name) return;
      if (demoImage) picture(demoImage);
      if (file) {
        if (kind === "image") picture(file);
        else sound(file);
      }
      if (!dropped) dialog.current?.close();
      focusPanel(false);
      tell(
        a.kind === "image"
          ? "已载入数字人照片"
          : a.kind === "audio"
            ? "已载入口播音频"
            : "已载入生成面板",
      );
    } catch (e) {
      (dialog.current?.open ? warn : tell)(errorText(e));
    } finally {
      work("");
    }
  }
  async function reuseParameter(job: Job, kind: Kind) {
    const label = kind === "image" ? "照片" : "音频";
    work("正在载入原" + label);
    tell("");
    try {
      const { recipe } = await api("recipe", { id: job.id });
      const ref = recipe[kind];
      if (!ref) throw Error("原" + label + "不可用，请检查权限或保存期限");
      const file = await loadInput(ref, kind);
      if (member.current !== name) return;
      if (kind === "image") picture(file);
      else sound(file);
      tell("已载入原" + label);
    } catch (e) {
      tell(errorText(e));
    } finally {
      work("");
    }
  }
  async function reedit(a: Asset) {
    if (busy || !canEdit(a)) return;
    if (!a.job || a.job.model === "upload")
      return reuse(a, !dialog.current?.open);
    const job = a.job;
    work("正在读取生成参数");
    warn("");
    tell("");
    try {
      const { recipe } = await api("recipe", { id: job.id });
      const [photo, voice] = await Promise.all([
        recipe.image
          ? loadInput(recipe.image, "image").catch(() => undefined)
          : undefined,
        recipe.audio
          ? loadInput(recipe.audio, "audio").catch(() => undefined)
          : undefined,
      ]);
      if (member.current !== name) return;
      // Never combine a missing old input with an unrelated file from the current draft.
      picture(photo);
      sound(voice);
      const version = recipe.workflow ?? "general";
      setWorkflow(version);
      if (version === "general") edit(recipe.prompt ?? promptDefault);
      if (version === "sensenova")
        setAspectRatio(recipe.aspectRatio ?? defaultAspectRatio);
      speed(recipe.fast);
      if (
        selected === "*" &&
        job.folder &&
        folders.some((f) => f.id === job.folder)
      )
        change(job.folder);
      dialog.current?.close();
      focusPanel(version === "general");
      const missing = [!photo ? "照片" : "", !voice ? "音频" : ""]
        .filter(Boolean)
        .join("和");
      const notes = [];
      if (job.status === "UNKNOWN")
        notes.push("上次提交尚未确认，请先查看 RunningHub 账单，避免重复扣费");
      if (version === "general" && !recipe.prompt)
        notes.push(
          "旧任务未记录提示词和变速设置，已使用默认提示词及保存时的音频",
        );
      if (missing) notes.push(missing + "未能载入，请重新选择");
      tell(
        notes.length
          ? notes.join("。")
          : "已载入" +
              workflowNames[version] +
              "的原素材和参数，确认后点击「生成」",
      );
    } catch (e) {
      (dialog.current?.open ? warn : tell)(errorText(e));
    } finally {
      work("");
    }
  }
  useEffect(() => {
    if (!receipt) return;
    const timer = setTimeout(() => report(""), 7500);
    return () => clearTimeout(timer);
  }, [receipt]);
  async function addFiles(files: File[]) {
    highlight(false);
    if (!files.length || uploading) return;
    if (!name) return open("login");
    if (selected && selected !== "*" && !demoMode && !destination)
      return report("文件夹尚未就绪，请刷新看板");
    const folder = destination?.id || "",
      folderName = targetName;
    let count = 0;
    const errors: string[] = [];
    report("");
    if (demoMode) change("");
    show("all");
    sort(false);
    for (const file of files) {
      if (member.current !== name) return;
      progress("上传中 " + (count + errors.length + 1) + "/" + files.length);
      try {
        const kind = libraryKind(file.name.split(".").pop()!.toLowerCase());
        if (!kind || !file.name.includes("."))
          throw Error(
            "仅支持 JPG、PNG、WebP、MP3、WAV、M4A、MP4、MOV、M4V 和 WebM",
          );
        if (!file.size || file.size > fileLimit[kind])
          throw Error(file.size ? fileHint[kind] : "文件为空");
        const poster =
          kind === "video" ? localPoster(file).catch(() => undefined) : null;
        const uploaded = await api(
          "library&folder=" + encodeURIComponent(folder),
          file,
        );
        const frame = await poster;
        if (frame && member.current === name)
          await savePoster(uploaded.id, frame);
        count++;
      } catch (e) {
        errors.push(file.name + " · " + errorText(e));
      }
    }
    if (member.current !== name) return;
    progress("");
    report(
      (count ? "已上传 " + count + " 个文件至「" + folderName + "」" : "") +
        (count && errors.length ? "，" : "") +
        (errors.length ? errors.length + " 个未上传 · " + errors[0] : ""),
    );
    await refresh();
    if (count) boardRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function run() {
    if (busy || submitting.current) return;
    if (!name) return open("login");
    if (tempo.error || tempo.processing)
      return tell(tempo.error || "正在变速，请稍候");
    if (!img || !audio || !tempo.file || (general && !prompt.trim()))
      return tell(
        !img ? "请上传数字人照片" : !audio ? "请导入口播音频" : "请填写提示词",
      );
    if (loading && selected !== "*" && selected && !demoMode && !destination)
      return tell("正在加载文件夹，请稍后再试");
    const dest = destination?.id || "",
      destLabel = targetName;
    submitting.current = true;
    work("正在上传");
    tell("");
    let showProgress: number | undefined;
    let submitted = false;
    try {
      const upload = (file: File, kind: Kind) => {
        const source = origins.current.get(file);
        if (source) return api("reuse&kind=" + kind, { id: source });
        return api(
          "stage&kind=" +
            kind +
            "&ext=" +
            encodeURIComponent(file.name.split(".").pop()!),
          file,
        );
      };
      const source = origins.current.get(audio);
      const [photo, voice, original] = await Promise.all([
        upload(img, "image"),
        upload(tempo.file, "audio"),
        !speedUpAudio
          ? null
          : source
            ? api("original", { id: source })
            : api(
                "original&ext=" +
                  encodeURIComponent(audio.name.split(".").pop()!),
                audio,
              ),
      ]);
      work("正在提交");
      submitted = true;
      // Long connections should show the in-flight card and the reconnect
      // message while the original request is still waiting for a receipt.
      showProgress = window.setTimeout(() => {
        if (member.current !== name) return;
        work("等待 RunningHub 接单");
        void refresh();
      }, 4000);
      const result = await api("run", {
        id: crypto.randomUUID(),
        image: photo.id,
        audio: voice.id,
        original: original?.id,
        fast: speedUpAudio,
        workflow,
        prompt: general ? prompt : undefined,
        aspectRatio: senseNova ? aspectRatio : undefined,
        folder: dest,
      });
      // Reuse unchanged local Files on the next submission. Never tag the
      // temporary, sped-up audio as the original recording.
      if (member.current !== name) return;
      if (!origins.current.has(img)) origins.current.set(img, result.id);
      if (!source) origins.current.set(audio, result.id);
      if (demoMode) change(dest);
      show("all");
      if (result.videoDeleted) tell("已从看板删除任务");
      else if (result.cancelPending) tell("取消请求已记录，正在等待确认");
      else if (result.status === "CANCELED") tell("任务已取消");
      else if (result.status === "UNKNOWN" || result.status === "SUBMITTING")
        tell(
          (result.message || "正在等待提交回执") +
            "。请先查看看板详情，勿重复提交。",
        );
      else if (
        ["FAILED", "CANCELED", "ENDED", "NO_RECORD"].includes(
          result.status || "",
        )
      )
        tell(result.message || "未能生成，请点开作品查看详情");
      else tell(workflowNames[workflow] + "任务已提交至「" + destLabel + "」");
      void refresh();
    } catch (e) {
      tell(
        errorText(e) +
          (submitted ? "。请先核对看板和 RunningHub 账单，避免重复提交。" : ""),
      );
      if (submitted) void refresh();
    } finally {
      window.clearTimeout(showProgress);
      submitting.current = false;
      work("");
    }
  }
  const dirRow = (id: string, label: string, f?: FolderRow) => (
    <div
      key={id}
      data-level={f?.depth}
      data-color={
        f
          ? f.color % 6
          : id === "*"
            ? "all"
            : id === "example"
              ? "example"
              : "none"
      }
      style={
        f ? ({ "--depth": Math.min(f.depth, 5) } as CSSProperties) : undefined
      }
      className={
        "dir " +
        (selected === id ? "selected " : "") +
        (id === "*" ? "root" : "")
      }
    >
      {f && f.descendants > 0 && !search.trim() && (
        <button
          className="branchToggle"
          aria-label={(collapsed.has(id) ? "展开 " : "收起 ") + label}
          aria-expanded={!collapsed.has(id)}
          onClick={() =>
            setCollapsed((prev) => {
              const next = new Set(prev);
              if (!next.delete(id)) next.add(id);
              return next;
            })
          }
        >
          <ChevronRight />
        </button>
      )}
      <button
        className="folderName"
        title={f?.path || label}
        aria-current={selected === id ? "true" : undefined}
        onClick={() => change(id)}
      >
        <span className="folder" aria-hidden="true" />
        <b>{label}</b>
        {f && (
          <span
            className="privacyMark"
            title={f.shared ? "公开 · 已登录同事可访问" : "私密 · 仅自己可见"}
          >
            {f.shared ? (
              <Globe2 aria-label="公开" />
            ) : (
              <LockKeyhole aria-label="私密" />
            )}
          </span>
        )}
        <small>
          {id === "example"
            ? availableExamples.length
            : id === "*"
              ? actual.length
              : counts.get(id) || 0}
        </small>
      </button>
      {f && !!f.mine && (
        <>
          <button
            className="more"
            title={"管理 " + label}
            aria-label={"管理 " + label}
            onClick={(e) => {
              e.stopPropagation();
              options(menu === id ? "" : id);
            }}
          >
            <Ellipsis />
          </button>
          {menu === id && (
            <div className="menu">
              <button onClick={() => open("create", f)}>新建子文件夹</button>
              <button onClick={() => open("rename", f)}>文件夹设置</button>
              <button className="danger" onClick={() => open("remove", f)}>
                删除文件夹
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
  const action = {
    login: "姓名登录",
    create: parentId ? "新建子文件夹" : "新建文件夹",
    rename: "文件夹设置",
    remove: "删除文件夹",
    deleteAsset:
      asset?.job && removeForMe(asset.job)
        ? "从我的看板删除"
        : asset?.job && asset.job.status !== "SUCCESS"
          ? "删除记录"
          : "删除文件",
    cancel: "取消生成",
    asset: asset?.title,
    move: "移动到文件夹",
    photo: "照片预览",
    logout: "退出登录",
  }[mode];
  useEffect(() => {
    if (asset?.job && !jobs.some((j) => j.id === asset.job?.id))
      dialog.current?.close();
  }, [asset, jobs]);
  const current = asset?.job
    ? jobs.find((j) => j.id === asset.job?.id) || asset.job
    : undefined;
  const unavailable =
    current && asset?.kind === "video" && current.status !== "SUCCESS";
  const preview = mode === "asset" && asset;
  const generatedVideo =
    current && current.model !== "upload" && asset?.kind === "video";
  const Player = generatedVideo ? GradedVideo : PreviewVideo;
  const visual = preview && asset.kind !== "audio" && !unavailable;
  const mediaRatio =
    mediaInfo?.width && mediaInfo?.height
      ? mediaInfo.width / mediaInfo.height
      : (preview && asset.photo !== undefined) || (mode === "photo" && !img)
        ? 510 / 1024
        : 9 / 16;
  const dialogHead = (
    <div className="dialogHead">
      <h2 id="dialog-title" dir="auto">
        {preview ? current?.title || asset.title : action}
      </h2>
      {preview && (
        <button
          type="button"
          className="renameDetail"
          aria-label="重命名"
          onClick={() =>
            startRename({
              ...asset,
              job: current,
              title: current?.title || asset.title,
            })
          }
        >
          <Pencil aria-hidden="true" />
        </button>
      )}
      <button aria-label="关闭" onClick={() => dialog.current?.close()}>
        <X />
      </button>
    </div>
  );
  return (
    <main
      ref={surface}
      onClick={() => options("")}
      style={
        { "--size": [165, 213, 275, 340, 425][zoom] + "px" } as CSSProperties
      }
    >
      <aside className="left">
        <div className="controls">
          <div className="model">
            <img src="/favicon.svg" alt="" />
            <strong>数字人</strong>
            <span>{generationLabel}</span>
          </div>
          <div
            className="workflowSwitch segmented"
            style={
              {
                "--selected": workflowOptions.indexOf(workflow),
              } as CSSProperties
            }
            role="group"
            aria-label="数字人工作流"
          >
            <span className="lens" aria-hidden="true" />
            {workflowOptions.map((key) => (
              <button
                key={key}
                type="button"
                disabled={!!busy}
                aria-pressed={workflow === key}
                aria-describedby={"hint-" + key}
                onClick={() => {
                  if (key !== workflow) {
                    setWorkflow(key);
                    tell("");
                  }
                }}
              >
                {workflowNames[key]}
                <span hidden id={"hint-" + key}>
                  {workflowHints[key]}
                </span>
              </button>
            ))}
          </div>
          <h3>
            数字人照片
            {workflow === "quick" && (
              <span className="quickHint">建议半身或更近的构图</span>
            )}
            {img && (
              <button disabled={!!busy} onClick={() => picture(undefined)}>
                移除
              </button>
            )}
          </h3>
          <input
            type="file"
            hidden
            ref={imageInput}
            accept=".png,.webp,.jpg,.jpeg"
            onChange={(e) => {
              void choose("image", e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <div {...dropZone("image")}>
            <button
              disabled={!!busy}
              aria-label="上传数字人照片"
              onClick={() => imageInput.current?.click()}
            >
              {img ? (
                <MediaImage
                  src={imageURL}
                  alt="口播照片"
                  onSize={(size) => {
                    inputPhoto.current = { src: imageURL, size };
                  }}
                />
              ) : checkingSession ? (
                <MediaSkeleton />
              ) : !name ? (
                <>
                  <Presenter n={0} />
                  <span className="sampleLabel">示例</span>
                </>
              ) : (
                <span className="hint">
                  <Upload aria-hidden="true" />
                  <span>上传照片</span>
                </span>
              )}
              {(img || (!name && !checkingSession)) && (
                <span className="replace">{img ? "更换照片" : "上传照片"}</span>
              )}
            </button>
            {(img || (!name && !checkingSession)) && (
              <button
                className="enlarge"
                aria-label="放大照片"
                onClick={() => open("photo")}
              >
                <Maximize2 />
              </button>
            )}
          </div>
          {inputProblem("image")}
          {senseNova && (
            <RatioPicker
              value={aspectRatio}
              onChange={setAspectRatio}
              disabled={!!busy}
            />
          )}
          <div className="audioHead">
            <h3>口播音频</h3>
            <button
              className="speedSwitch"
              role="switch"
              aria-checked={speedUpAudio}
              disabled={!!busy}
              onClick={() => {
                speed(!speedUpAudio);
                tell("");
              }}
            >
              1.1 倍变速
              <span />
            </button>
          </div>
          <input
            ref={audioInput}
            hidden
            type="file"
            accept=".mp3,.wav,.m4a"
            onChange={(e) => {
              void choose("audio", e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <div {...dropZone("audio")}>
            {audio && audioURL && tempo.file ? (
              <Sound
                key={audioURL}
                src={audioURL}
                title={tempo.file.name}
                onBadFile={() =>
                  setFileIssue({ kind: "audio", message: "音频无法读取" })
                }
                disabled={!!busy}
                replace={() => audioInput.current?.click()}
                remove={
                  !busy
                    ? () => {
                        sound(undefined);
                        tell("");
                      }
                    : undefined
                }
              />
            ) : (
              <button
                type="button"
                disabled={!!busy}
                className="pickAudio"
                onClick={() => audioInput.current?.click()}
                aria-label="选择音频文件"
              >
                {tempo.processing ? (
                  <>
                    <LoaderCircle className="spin" />
                    正在处理 1.1 倍音频 · {tempo.percent}%
                  </>
                ) : tempo.error ? (
                  <span className="danger">{tempo.error}</span>
                ) : (
                  <>
                    <Wave />
                    <span>点击或拖入音频</span>
                  </>
                )}
              </button>
            )}
          </div>
          {inputProblem("audio")}
          <details ref={more} hidden={!general}>
            <summary>
              <ChevronRight />
              更多设置
            </summary>
            <h3>
              <label htmlFor="prompt">
                提示词（此为全参模型可添加动作，一般不用动，我已写的不要删）
              </label>
              <button onClick={() => edit(promptDefault)} disabled={!!busy}>
                恢复默认
              </button>
            </h3>
            <textarea
              id="prompt"
              maxLength={2000}
              disabled={!!busy}
              value={prompt}
              onChange={(e) => edit(e.target.value)}
            />
          </details>
        </div>
        <footer>
          {notice && (
            <p role="status">
              {notice}
              <button aria-label="关闭提示" onClick={() => tell("")}>
                <X />
              </button>
            </p>
          )}
          <div
            className="dest"
            title={
              "保存至「" +
              targetName +
              "」" +
              (destination?.shared ? " · 公开" : " · 私密")
            }
          >
            <div className="destPath">
              {destination?.parent && (
                <span className="destParent">
                  {byId.get(destination.parent)?.path}
                </span>
              )}
              <div>
                保存至
                <span className="destName">
                  {destination?.name || "未分类"}
                </span>
                {destination?.shared ? <strong>公开</strong> : null}
              </div>
            </div>
          </div>
          <span hidden id="generate-hint">
            使用{workflowNames[workflow]} · {generationLabel} 生成
          </span>
          <button
            className="primary generate"
            aria-describedby="generate-hint"
            disabled={!!busy || tempo.processing || !!tempo.error}
            onClick={run}
          >
            {busy && <LoaderCircle className="spin" />}
            {busy || (general ? "生成" : "生成 · " + workflowNames[workflow])}
          </button>
        </footer>
      </aside>
      <section className="space">
        <header>
          <input
            type="file"
            multiple
            hidden
            ref={libraryInput}
            accept={libraryAccept}
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = "";
              void addFiles(files);
            }}
          />
          <span hidden id="upload-hint">
            上传至「{targetName}」{destination?.shared ? "（公开）" : ""} ·
            支持多选
          </span>
          <button
            type="button"
            className="libraryUpload"
            aria-label="上传素材"
            aria-describedby="upload-hint"
            disabled={!!uploading}
            onClick={() =>
              name ? libraryInput.current?.click() : open("login")
            }
          >
            {uploading ? (
              <LoaderCircle className="spin" aria-hidden="true" />
            ) : (
              <Upload aria-hidden="true" />
            )}
            {uploading || "上传素材"}
          </button>
          <span
            className="expire"
            title="生成视频从完成时起，手动上传的文件从上传时起，生成用的素材从提交时起，均保留 7 天"
          >
            文件保留 7 天
          </span>
          <button
            className="identity"
            disabled={!!busy || !!uploading}
            onClick={() => open(name ? "logout" : "login")}
          >
            {name ? (
              <LogOut aria-hidden="true" />
            ) : (
              <UserRound aria-hidden="true" />
            )}
            {name ? "退出登录" : "姓名登录"}
          </button>
        </header>
        <div className="toolbar">
          <div className="middle">
            <button
              title={hidden ? "打开文件夹" : "收起文件夹"}
              aria-label="切换文件夹栏"
              className="collapse"
              onClick={() => hide(!hidden)}
            >
              <FolderOpen />
            </button>
            <div
              className="filters segmented"
              role="group"
              aria-label="筛选素材"
              style={
                {
                  "--selected": filters.findIndex(([key]) => filter === key),
                } as CSSProperties
              }
            >
              <span className="lens" aria-hidden="true" />
              {filters.map(([key, label]) => (
                <button
                  key={key}
                  aria-label={label + "筛选"}
                  aria-pressed={filter === key}
                  onClick={() => show(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="display">
            <input
              aria-label="缩放缩略图"
              type="range"
              min="0"
              max="4"
              style={{ "--range": zoom * 25 + "%" } as CSSProperties}
              value={zoom}
              onChange={(e) => scale(+e.target.value)}
            />
            <button
              title="切换排列"
              aria-label="切换排列"
              onClick={() => grid(!compact)}
            >
              {compact ? <LayoutGrid /> : <Rows3 />}
            </button>
            <button
              title="切换时间排序"
              aria-label="切换时间排序"
              className={reverse ? "reversed" : ""}
              onClick={() => sort(!reverse)}
            >
              <ArrowDownWideNarrow />
            </button>
            <button
              aria-label="刷新看板"
              title="刷新看板"
              onClick={() => {
                if (name) void refresh();
                else {
                  pick("example");
                  show("all");
                  sort(false);
                  grid(false);
                  scale(2);
                }
              }}
            >
              <RefreshCw className={loading ? "spin" : ""} />
            </button>
          </div>
        </div>
        <div className="body">
          {!hidden && (
            <nav>
              <div className="add">
                <button onClick={() => open(name ? "create" : "login")}>
                  添加文件夹
                </button>
                <button
                  aria-label="搜索文件夹"
                  title="搜索文件夹"
                  onClick={() => {
                    find(!finding);
                    query("");
                  }}
                >
                  <Search />
                </button>
              </div>
              {finding && (
                <input
                  autoFocus
                  placeholder="搜索文件夹"
                  aria-label="文件夹名称搜索"
                  value={search}
                  onChange={(e) => query(e.target.value)}
                />
              )}
              <div
                className="dirs"
                ref={directoryRef}
                aria-busy={loadingFolders}
              >
                {loadingFolders ? (
                  [68, 93, 76, 114].map((width) => (
                    <span
                      className="folderSkeleton skeleton"
                      style={{ width }}
                      key={width}
                      aria-hidden="true"
                    />
                  ))
                ) : (
                  <>
                    {name && dirRow("*", "全部")}
                    {name && dirRow("", "未分类")}
                    {visibleFolders(rows, collapsed, search).map((f) =>
                      dirRow(f.id, f.name, f),
                    )}
                    {"示例文件夹".includes(search.trim()) &&
                      dirRow("example", "示例文件夹")}
                  </>
                )}
              </div>
            </nav>
          )}
          <div
            className={
              "board" +
              (moving ? " dragging" : "") +
              (external ? " droppingFiles" : "")
            }
            ref={boardRef}
            onScroll={hover.stop}
            onDragStartCapture={hover.stop}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("Files") && !moving) {
                e.preventDefault();
                e.dataTransfer.dropEffect = uploading ? "none" : "copy";
                highlight(!uploading);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                highlight(false);
            }}
            onDrop={(e) => {
              if (e.dataTransfer.types.includes("Files")) {
                e.preventDefault();
                void addFiles(Array.from(e.dataTransfer.files));
              }
            }}
          >
            {external && (
              <div className="dropMessage">
                <Upload />
                {name
                  ? "松开上传到「" +
                    targetName +
                    "」" +
                    (destination?.shared ? " · 公开" : "")
                  : "请先登录再上传素材"}
              </div>
            )}
            {receipt && (
              <div role="status" className="receipt">
                <span>{receipt}</span>
                <button aria-label="关闭上传提示" onClick={() => report("")}>
                  <X />
                </button>
              </div>
            )}
            {!loadingBoard && demoMode && demoBoard.hidden.length > 0 && (
              <button
                className="restoreDemo"
                onClick={() => saveDemo({ ...demoBoard, hidden: [] })}
              >
                恢复已删除的示例
              </button>
            )}
            <span hidden id="edit-task-hint">
              将这次生成的素材和参数载入左侧
            </span>
            <span hidden id="edit-asset-hint">
              将素材载入左侧
            </span>
            {offline && boardState === "ready" && (
              <p role="alert">同步延迟，正在重试</p>
            )}
            {loadingBoard ? (
              <BoardSkeleton compact={compact} single={filter !== "all"} />
            ) : boardState === "failed" && !demoMode ? (
              <div className="empty">
                <h2 role="alert">任务和素材加载失败</h2>
                <button disabled={loading} onClick={() => void refresh()}>
                  {loading ? "正在重试…" : "重新加载"}
                </button>
              </div>
            ) : visible.length ? (
              <div
                className={
                  "tiles " +
                  (demoMode &&
                  !reverse &&
                  !board.order.length &&
                  !board.pins.length &&
                  !demoBoard.hidden.length
                    ? ""
                    : "personal ") +
                  (compact ? "compact " : "") +
                  (filter !== "all" ? "single" : "")
                }
              >
                {visible.map((a, index) => (
                  <Tile
                    a={a}
                    hover={hover}
                    offset={clockOffset}
                    key={a.id}
                    open={(size) => open("asset", undefined, a, size)}
                    reedit={() => void reedit(a)}
                    rename={() => startRename(a)}
                    locked={!!busy}
                    remove={() => open("deleteAsset", undefined, a)}
                    cancel={() => open("cancel", undefined, a)}
                    pinned={pinned.has(a.id)}
                    pin={() => pinItem(a.id)}
                    moving={moving}
                    marker={
                      moving && overId === a.id && moving !== a.id
                        ? movingIndex < index
                          ? "after"
                          : "before"
                        : ""
                    }
                    begin={beginDrag}
                    over={over}
                    move={reposition}
                    step={(delta) =>
                      reposition(a.id, visible[index + delta]?.id)
                    }
                  />
                ))}
              </div>
            ) : (
              <div className="empty">
                <FolderOpen />
                <h2>
                  {demoMode && !availableExamples.length
                    ? "示例已清空"
                    : filter !== "all"
                      ? "暂无此类文件"
                      : "这里还没有作品"}
                </h2>
                {!(demoMode && !availableExamples.length) && (
                  <>
                    <p>
                      {filter !== "all"
                        ? "切换筛选查看其他文件"
                        : "拖入素材或在左侧生成，文件会保存到「" +
                          targetName +
                          "」"}
                    </p>
                    <button
                      onClick={() =>
                        filter !== "all" ? show("all") : change("example")
                      }
                    >
                      {filter !== "all" ? "查看全部" : "浏览示例素材"}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
      {!preview && videoExport.progress}
      <dialog
        ref={dialog}
        aria-labelledby="dialog-title"
        className={
          visual
            ? "viewer"
            : mode === "photo"
              ? "photoViewer"
              : preview
                ? "mediaDialog"
                : ""
        }
        style={{ "--ratio": mediaRatio } as CSSProperties}
        onPointerDown={(event) => {
          previewPress.current = null;
          if (
            (!visual && mode !== "photo") ||
            !event.isPrimary ||
            event.button !== 0
          )
            return;
          const { target, currentTarget, clientX, clientY } = event;
          if (
            target === currentTarget ||
            (target instanceof HTMLElement &&
              target.hasAttribute("data-preview-space"))
          ) {
            previewPress.current = { target, x: clientX, y: clientY };
          }
        }}
        onPointerCancel={() => {
          previewPress.current = null;
        }}
        onClick={(event) => {
          // Wait for a click on the same empty surface. A drag or swipe must not dismiss the preview.
          const start = previewPress.current;
          previewPress.current = null;
          if (
            start &&
            start.target === event.target &&
            Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8
          ) {
            event.currentTarget.close();
          }
        }}
        onClose={() => {
          previewPress.current = null;
          view(undefined);
          warn("");
        }}
      >
        {mode === "photo" ? (
          <>
            {dialogHead}
            <div className="big" data-preview-space>
              {img ? (
                <MediaImage
                  src={imageURL}
                  alt="数字人照片"
                  onSize={setMediaInfo}
                />
              ) : (
                <Presenter n={0} />
              )}
            </div>
          </>
        ) : preview ? (
          <>
            {visual && (
              <div className="big" data-preview-space>
                {asset.photo !== undefined ? (
                  <Presenter n={asset.photo} />
                ) : asset.kind === "video" ? (
                  <Player
                    key={asset.src}
                    src={asset.src}
                    title={asset.title}
                    onSize={setMediaInfo}
                    onFailure={() =>
                      warn(
                        generatedVideo
                          ? "可尝试下载调色后的视频播放。"
                          : "视频暂时无法预览，请尝试下载后播放。",
                      )
                    }
                  />
                ) : (
                  <MediaImage
                    src={asset.src}
                    alt={asset.title}
                    onSize={setMediaInfo}
                    onMissing={() =>
                      warn("图片暂时无法预览，请尝试下载后查看。")
                    }
                  />
                )}
              </div>
            )}
            <div className="detail">
              {dialogHead}
              <div className="facts">
                {unavailable && current ? (
                  <div
                    className={"taskState " + current.status.toLowerCase()}
                    role="status"
                  >
                    {active(current) ? (
                      <LoaderCircle className="spin" />
                    ) : current.status === "CANCELED" ? (
                      <CircleStop />
                    ) : (
                      <CircleAlert />
                    )}
                    <span>
                      {current.status === "ENDED"
                        ? "已结束 · 无成片"
                        : statusLabel(current)}
                    </span>
                  </div>
                ) : (
                  (asset.kind === "audio" || asset.voice !== undefined) && (
                    <Sound
                      key={asset.src}
                      src={asset.src}
                      title={current?.title || asset.title}
                    />
                  )
                )}
                {unavailable &&
                  current?.message &&
                  !missingReceipt(current) &&
                  !current.cancelPending &&
                  !["CANCELED", "SUBMITTING", "ENDED"].includes(
                    current.status,
                  ) && <p className="taskReason">{current.message}</p>}
                {unavailable && current && missingReceipt(current) && (
                  <ReceiptHelp
                    key={current.id}
                    job={current}
                    refresh={refresh}
                  />
                )}
                <dl>
                  {current && current.model !== "upload" && (
                    <>
                      <dt>版本</dt>
                      <dd>
                        {workflowNames[current.workflow ?? "general"]}
                        {current.workflow === "sensenova" && current.aspectRatio
                          ? " · " + current.aspectRatio
                          : ""}
                      </dd>
                      {!missingReceipt(current) && (
                        <>
                          <dt>{active(current) ? "已运行" : "总耗时"}</dt>
                          <dd>
                            <Runtime
                              job={current}
                              offset={clockOffset}
                              detail
                            />
                          </dd>
                        </>
                      )}
                    </>
                  )}
                  {visual &&
                    mediaInfo &&
                    mediaInfo.width > 0 &&
                    mediaInfo.height > 0 && (
                      <>
                        <dt>{asset.kind === "video" ? "视频" : "尺寸"}</dt>
                        <dd>
                          {mediaInfo.width} × {mediaInfo.height}
                          {mediaInfo.duration &&
                          Number.isFinite(mediaInfo.duration)
                            ? " · " + time(mediaInfo.duration)
                            : ""}
                        </dd>
                      </>
                    )}
                </dl>
                {current && current.model !== "upload" && (
                  <GenerationSettings key={current.id} job={current} />
                )}
                {current &&
                  asset.kind === "video" &&
                  !unavailable &&
                  !current.archived && <p>转存尚未完成，请优先下载临时文件</p>}
                {!current && asset.kind === "video" && (
                  <p>示例照片与配音，可载入生成面板制作口播视频。</p>
                )}
                {error && (
                  <p role="alert" className="danger">
                    {error}
                  </p>
                )}
              </div>
              {videoExport.progress}
              <div className="row">
                {canEdit(asset) && (
                  <button
                    type="button"
                    className="glass primary detailEdit"
                    disabled={!!busy}
                    onClick={() => void reedit(asset)}
                  >
                    {busy === "正在读取生成参数" ? busy : "重新编辑"}
                  </button>
                )}
                {current && canCancel(current) && (
                  <button
                    type="button"
                    className="stopTask"
                    onClick={() =>
                      open("cancel", undefined, { ...asset, job: current })
                    }
                  >
                    取消生成
                  </button>
                )}
                <button
                  type="button"
                  aria-label={pinned.has(asset.id) ? "取消置顶" : "置顶"}
                  aria-pressed={pinned.has(asset.id)}
                  onClick={() => pinItem(asset.id)}
                >
                  <Pin aria-hidden="true" />
                </button>
                {!!current?.mine && (
                  <button onClick={() => open("move", undefined, asset)}>
                    移动
                  </button>
                )}
                <button
                  type="button"
                  className="deleteFailure"
                  aria-label="删除"
                  onClick={() =>
                    open("deleteAsset", undefined, { ...asset, job: current })
                  }
                >
                  <Trash2 aria-hidden="true" />
                </button>
                {generatedVideo && !unavailable ? (
                  <button
                    type="button"
                    className="detailDownload"
                    disabled={videoExport.busy}
                    onClick={() => videoExport.save(asset.src, current.title)}
                  >
                    无损下载
                  </button>
                ) : (
                  current &&
                  !unavailable && (
                    <a
                      download
                      className="detailDownload"
                      href={asset.src.replace("&preview=1", "")}
                    >
                      下载
                    </a>
                  )
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            {dialogHead}
            <form onSubmit={handle}>
              {mode === "login" && (
                <p>
                  此浏览器会保持登录，连续 30
                  天未使用需重新登录。共用电脑用完请退出。
                </p>
              )}
              {mode === "logout" && (
                <p>确定退出「{name}」的工作空间？未提交的素材将被清空。</p>
              )}
              {mode === "deleteAsset" && asset && (
                <p>
                  确定删除「{asset.title}」吗？
                  {deleteHint(
                    asset,
                    !!byId.get(asset.folder)?.shared ||
                      !!(asset.job && !asset.job.mine),
                  )}
                </p>
              )}
              {mode === "cancel" && asset && (
                <p>
                  确定取消「{asset.title}」吗？
                  {!current?.task && "收到任务号后会自动申请取消。"}
                  已产生的费用以 RunningHub 账单为准。
                </p>
              )}
              {mode === "remove" && (
                <p>
                  确定删除「{target?.path}」
                  {target?.descendants
                    ? "和它下面的 " + target.descendants + " 个子文件夹"
                    : ""}
                  吗？
                  所有文件和生成中的任务都会保留，移到各自提交人的「未分类」。
                </p>
              )}
              {mode === "move" && (
                <>
                  <p>移动「{asset?.title}」</p>
                  <select
                    value={entry}
                    onChange={(e) => type(e.target.value)}
                    aria-label="目标文件夹"
                  >
                    <option value="">未分类</option>
                    {rows.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.path} · {f.shared ? "公开" : "私密"}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {mode === "create" && rows.some((f) => f.mine) && (
                <label className="parentField">
                  上级目录
                  <select
                    value={parentId}
                    onChange={(e) => {
                      setParentId(e.target.value);
                      warn("");
                    }}
                    aria-label="上级目录"
                  >
                    <option value="">根目录</option>
                    {rows
                      .filter((f) => f.mine)
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.path} · {f.shared ? "公开" : "私密"}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {["login", "create", "rename"].includes(mode) && (
                <input
                  ref={text}
                  required
                  placeholder={
                    mode === "login"
                      ? "请输入公司名单中的中文姓名"
                      : "文件夹名称"
                  }
                  maxLength={40}
                  value={entry}
                  onChange={(e) => {
                    type(e.target.value);
                    warn("");
                  }}
                />
              )}
              {(mode === "create" || mode === "rename") &&
                (parentId ? (
                  <div className="inherited">
                    {parentFolder?.shared ? <Globe2 /> : <LockKeyhole />}
                    <span>
                      {parentFolder
                        ? "继承上级目录的" +
                          (parentFolder.shared ? "公开" : "私密") +
                          "权限"
                        : "上级目录不可用，请重新选择"}
                    </span>
                    {mode === "rename" && (
                      <small>上级目录「{parentFolder?.path}」</small>
                    )}
                  </div>
                ) : (
                  <fieldset className="access">
                    <legend>谁可以访问</legend>
                    <div>
                      {[true, false].map((v) => (
                        <label
                          key={String(v)}
                          className={v === shared ? "chosen" : ""}
                        >
                          <input
                            type="radio"
                            name="visibility"
                            checked={v === shared}
                            onChange={() => share(v)}
                          />
                          {v ? <Globe2 /> : <LockKeyhole />}
                          {v ? "公开" : "私密"}
                        </label>
                      ))}
                    </div>
                    <small>
                      {shared
                        ? "所有已登录同事都能查看、下载和添加作品。"
                        : "仅自己可以查看和使用。"}
                      {mode === "rename" &&
                        !!target?.descendants &&
                        " 所有子文件夹将同步更改。"}
                      {!shared && !!target?.shared && mode === "rename"
                        ? " 改为私密后，同事提交的作品会回到他们的「未分类」。"
                        : ""}
                    </small>
                  </fieldset>
                ))}
              {error && (
                <p role="alert" className="danger">
                  {error}
                </p>
              )}
              <div className="row">
                <button type="button" onClick={() => dialog.current?.close()}>
                  {mode === "cancel" ? "返回" : "取消"}
                </button>
                <button
                  className={
                    "primary " +
                    (["remove", "deleteAsset", "cancel"].includes(mode)
                      ? "red"
                      : "glass")
                  }
                  disabled={
                    sending ||
                    (mode === "cancel" && (!current || !canCancel(current))) ||
                    ((mode === "create" || mode === "rename") &&
                      !!parentId &&
                      !parentFolder) ||
                    (["login", "create", "rename"].includes(mode) &&
                      !entry.trim())
                  }
                >
                  {sending
                    ? "处理中…"
                    : mode === "cancel"
                      ? current?.cancelPending
                        ? "取消中"
                        : "确认取消生成"
                      : mode === "login"
                        ? "登录"
                        : mode === "create"
                          ? "创建"
                          : mode === "remove" || mode === "deleteAsset"
                            ? "确认删除"
                            : mode === "logout"
                              ? "退出"
                              : "确定"}
                </button>
              </div>
            </form>
          </>
        )}
      </dialog>
      {renaming && (
        <FileRename
          key={renaming.id}
          title={renaming.title}
          fallback={
            renaming.job?.defaultTitle ??
            examples.find((item) => item.id === renaming.id)?.title ??
            renaming.title
          }
          hint={
            !renaming.job
              ? "示例文件的名称仅保存在本机。"
              : !renaming.job.mine
                ? "仅修改你看到的名称，其他人不受影响。"
                : byId.get(renaming.folder)?.shared
                  ? "同事将在公开文件夹中看到新名称。"
                  : ""
          }
          save={renameFile}
          close={() => setRenaming(undefined)}
        />
      )}
    </main>
  );
}
