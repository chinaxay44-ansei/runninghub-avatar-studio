import { env } from "cloudflare:workers";
import { fileStamp, week, type Job } from "../../settings";
import { fileTitle, type NamedRow } from "../../storage";
export const dynamic = "force-dynamic";
export async function GET(r: Request) {
  const db = env.DB!,
    url = new URL(r.url),
    id = url.searchParams.get("id") || "",
    kind = url.searchParams.get("kind") || "video";
  const sid =
    r.headers.get("cookie")?.match(/(?:^|;\s*)rh_session=([a-f0-9-]+)/)?.[1] ||
    "";
  const now = Date.now();
  const row = await db
    .prepare(
      `SELECT jobs.*, sessions.name AS viewer,
        (SELECT name FROM assetNames WHERE job=jobs.id AND viewer=sessions.name) AS myName,
        (SELECT name FROM assetNames WHERE job=jobs.id AND viewer=jobs.owner) AS sharedName
        FROM jobs JOIN sessions ON sessions.id=? WHERE jobs.id=? AND sessions.expires>? AND (jobs.owner=sessions.name OR EXISTS(SELECT 1 FROM folders WHERE folders.id=jobs.folder AND folders.shared=1))`,
    )
    .bind(sid, id, now)
    .first<Job & NamedRow & { viewer: string }>();
  if (
    !row ||
    !(env as { STAFF_NAMES?: string }).STAFF_NAMES?.split(
      /[,，、\s]+/,
    ).includes(row.viewer)
  )
    return new Response("文件不可用，请重新登录", { status: 403 });
  const key =
    kind === "image"
      ? row.imageKey
      : kind === "audio"
        ? row.audioKey
        : kind === "poster" &&
            row.model === "upload" &&
            !row.videoDeleted &&
            row.status === "SUCCESS"
          ? "poster/" + id
          : kind === "video" && !row.videoDeleted && row.status === "SUCCESS"
            ? "video/" + id
            : null;
  if (!key) return new Response("文件不可用", { status: 404 });
  // Browsers load generated frames into the grading pipeline via media
  // requests and fetch. Old links must not open an ungraded player.
  if (
    kind === "video" &&
    row.model !== "upload" &&
    r.headers.get("sec-fetch-mode") === "navigate"
  )
    return new Response("请在工作台预览或无损下载调色后的视频", {
      status: 403,
      headers: {
        "cache-control": "private, no-store",
        "content-type": "text/plain; charset=utf-8",
      },
    });
  if (
    (kind === "video" || kind === "poster" ? row.checked : row.created) +
      week <=
    now
  )
    return new Response("已超过 7 天保存期", { status: 410 });
  const inline = url.searchParams.has("preview");
  const headers = new Headers({
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "accept-ranges": "bytes",
    "cross-origin-resource-policy": "same-origin",
    "content-security-policy": "default-src 'none'; media-src 'self'; sandbox",
  });
  const disposition = (ext: string) => {
    const filename = fileTitle(row) + "." + ext;
    const ascii = /^[a-zA-Z0-9 _().-]+$/.test(filename)
      ? filename
      : fileStamp(row.created) + "." + ext;
    const utf8 = encodeURIComponent(filename).replace(
      /['()*]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
    headers.set(
      "content-disposition",
      (inline ? "inline" : "attachment") +
        '; filename="' +
        ascii +
        '"; filename*=UTF-8\x27\x27' +
        utf8,
    );
  };
  try {
    if (kind === "video" && !row.archived) {
      if (!row.url || now >= row.checked + 86400000)
        return new Response("暂时没有可下载的文件", { status: 410 });
      const range = r.headers.get("range");
      const res = await fetch(row.url, {
        redirect: "manual",
        headers: range ? { Range: range } : {},
      });
      if (!res.ok) throw Error();
      for (const k of ["content-length", "content-range"]) {
        const v = res.headers.get(k);
        if (v) headers.set(k, v);
      }
      const ext =
        new URL(row.url).pathname
          .match(/\.(mov|webm|m4v|avi|mp4)$/i)?.[1]
          ?.toLowerCase() || "mp4";
      headers.set(
        "content-type",
        ext === "webm"
          ? "video/webm"
          : ext === "mov"
            ? "video/quicktime"
            : ext === "avi"
              ? "video/x-msvideo"
              : "video/mp4",
      );
      disposition(ext);
      return new Response(res.body, { headers, status: res.status });
    }
    const obj = await env.BUCKET!.get(key, { range: r.headers });
    if (!obj) return new Response("未找到文件", { status: 404 });
    disposition(obj.customMetadata?.ext || "mp4");
    headers.set(
      "content-type",
      obj.httpMetadata?.contentType || "application/octet-stream",
    );
    let status = 200,
      size = obj.size;
    if (obj.range && r.headers.has("range")) {
      const part = obj.range as {
        offset?: number;
        length?: number;
        suffix?: number;
      };
      const start =
        typeof part.suffix === "number"
          ? Math.max(0, obj.size - part.suffix)
          : (part.offset ?? 0);
      size = Math.min(obj.size - start, part.length ?? obj.size);
      headers.set(
        "content-range",
        "bytes " + start + "-" + (start + size - 1) + "/" + obj.size,
      );
      status = 206;
    }
    headers.set("content-length", String(size));
    return new Response(obj.body, { status, headers });
  } catch {
    return new Response("读取失败，请稍后重试", { status: 502 });
  }
}
