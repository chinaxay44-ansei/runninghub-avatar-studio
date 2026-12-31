export const promptDefault =
  "保持与 <图片 1> 完全一致的构图和景别，没有任何剪辑、变焦或镜头移动，图中的博主在进行口播讲解，镜头全程固定不动，不切镜，一镜到底，One-take shot";
export const generationModel = "plus";
export const generationLabel = "Plus · 48G";
type StoredModel = "default" | "plus" | "ultra";
export const workflowNames = {
  general: "通用版",
  quick: "快速版",
  sensenova: "商汤版",
} as const;
export type Workflow = keyof typeof workflowNames;
// The board stores the ratio. RunningHub expects the entire option string.
export const aspectRatios = {
  "9:16": "9:16 (Portrait Widescreen)",
  "16:9": "16:9 (Widescreen)",
  "1:1": "1:1 (Square)",
  "3:4": "3:4 (Portrait Standard)",
  "4:3": "4:3 (Standard)",
  "2:3": "2:3 (Portrait Photo)",
  "3:2": "3:2 (Photo)",
  "21:9": "21:9 (Ultrawide)",
} as const;
export type AspectRatio = keyof typeof aspectRatios;
export const defaultAspectRatio: AspectRatio = "9:16";
export const types = {
  image: ["jpg", "jpeg", "png", "webp"],
  audio: ["mp3", "wav", "m4a"],
};
export const limits = { image: 10, audio: 50 };
export type Kind = keyof typeof types;
export const libraryTypes = { ...types, video: ["mp4", "mov", "m4v", "webm"] };
export type LibraryKind = keyof typeof libraryTypes;
export const fileLimit = {
  image: limits.image * 1048576,
  audio: limits.audio * 1048576,
  video: 100_000_000,
};
export const fileHint = {
  image: "图片最大 10 MB",
  audio: "音频最大 50 MB",
  video: "视频最大 100 MB",
};
export const uploadRequirement: Record<Kind, string> = {
  image: "请上传 JPG、PNG 或 WebP 图片，最大 10 MB",
  audio: "请上传 MP3、WAV 或 M4A 音频，最大 50 MB",
};

// File names are stems. The media extension always comes from the stored
// object, so pasting "访谈 v1.2.mp4" does not produce a double extension.
export const maxAssetName = 80;
export function assetStem(value: string) {
  return value
    .trim()
    .normalize("NFC")
    .replace(/(?:\.(?:png|jpe?g|webp|mp3|wav|m4a|mp4|webm|m4v|mov|avi))+$/i, "")
    .trim();
}
export function nameError(value: string) {
  const stem = assetStem(value);
  if (!stem || !stem.replace(/[\s.\u200b-\u200f\ufeff]/gu, ""))
    return "请输入文件名";
  if (
    Array.from(stem).length > maxAssetName ||
    new TextEncoder().encode(stem).length > 246
  )
    return "文件名过长，请缩短到 80 个字符以内";
  if (
    /[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(
      stem,
    ) ||
    /[.]$/.test(stem)
  )
    return '文件名不能包含特殊符号 \\ / : * ? " < > | 或以句点结尾';
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem))
    return "这是系统保留名称，请换一个文件名";
  return "";
}
// Only a small header is read back, even for a large video.
export function validHeader(data: Uint8Array, ext: string) {
  const is = (signature: string, at = 0) =>
    Array.from(signature).every(
      (char, i) => data[at + i] === char.charCodeAt(0),
    );
  switch (ext) {
    case "jpg":
    case "jpeg":
      return is("\xff\xd8\xff");
    case "png":
      return is("\x89PNG\r\n\x1a\n");
    case "webp":
      return is("RIFF") && is("WEBP", 8);
    case "wav":
      return (is("RIFF") || is("RF64")) && is("WAVE", 8);
    case "mp3":
      return is("ID3") || (data[0] === 255 && (data[1] & 224) === 224);
    case "webm":
      return is("\x1a\x45\xdf\xa3");
    case "mov":
    case "mp4":
    case "m4v":
    case "m4a":
      return is("ftyp", 4) || is("moov", 4) || is("mdat", 4) || is("wide", 4);
    default:
      return false;
  }
}

export const libraryKind = (ext: string) =>
  (Object.keys(libraryTypes) as LibraryKind[]).find((kind) =>
    libraryTypes[kind].includes(ext),
  );
export type Job = {
  mine: number;
  id: string;
  title: string;
  defaultTitle: string;
  task: string | null;
  accepted: number;
  cancelPending: number;
  awaitingReceipt: number;
  created: number;
  checked: number;
  finished: number | null;
  status: string;
  message: string;
  url: string | null;
  folder: string | null;
  archived: number | null;
  coverId: string | null;
  imageKey: string | null;
  audioKey: string | null;
  videoDeleted: number;
  model: StoredModel | "upload";
  workflow: Workflow | null;
  aspectRatio: AspectRatio | null;
};
export type BoardLayout = { order: string[]; pins: string[] };
export type InputFile = { id: string; title: string };
export type Recipe = {
  image: InputFile | null;
  audio: InputFile | null;
  model: StoredModel;
  workflow: Workflow;
  aspectRatio: AspectRatio | null;
  prompt: string | null;
  fast: boolean;
};
export const missingReceipt = (j: Job) =>
  j.status === "UNKNOWN" || j.status === "NO_RECORD";
export const terminal = (status: string) =>
  ["SUCCESS", "FAILED", "CANCELED", "ENDED"].includes(status);
export const active = (j: Job) => !terminal(j.status) && !missingReceipt(j);
export const week = 7 * 86400000;

// Use the same Beijing-time name on the board, on re-edit and in downloads.
// This also covers records created before the naming change.
export function fileStamp(created: number) {
  const iso = new Date(created + 8 * 3600000).toISOString();
  return (
    iso.slice(5, 10).replace("-", "") +
    "_" +
    iso.slice(11, 19).replaceAll(":", "")
  );
}

export const canCancel = (job: Job) =>
  !!job.mine &&
  job.model !== "upload" &&
  !job.cancelPending &&
  (job.status === "SUBMITTING" ||
    (job.status === "UNKNOWN" && !!job.awaitingReceipt) ||
    (!!job.task && active(job)));

export const sharedCleanup = (job: Job) =>
  job.model !== "upload" &&
  ["FAILED", "CANCELED", "ENDED", "NO_RECORD"].includes(job.status);

export const removeForMe = (job: Job) => !job.mine && !sharedCleanup(job);

// Only explicit library uploads are independent inputs. Generation inputs
// stay attached to their recipe, even for jobs created before this change.
export function boardKinds(job: Job, now: number): LibraryKind[] {
  const kinds: LibraryKind[] = [];
  if (
    !job.videoDeleted &&
    (job.status !== "SUCCESS" || job.checked + week > now)
  )
    kinds.push("video");
  if (job.model === "upload" && job.created + week > now) {
    if (job.imageKey) kinds.push("image");
    if (job.audioKey) kinds.push("audio");
  }
  return kinds;
}

export type Folder = {
  parent: string;
  shared: number;
  mine: number;
  id: string;
  name: string;
  created: number;
};
