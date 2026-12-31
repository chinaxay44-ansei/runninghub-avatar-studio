import { fileStamp, week } from "./settings";

// Bind the logged-in viewer at the first placeholder. Never fall back to
// jobs.title, which can still contain historical input file names.
export const nameColumns = `(SELECT name FROM assetNames WHERE job=jobs.id AND viewer=?) AS myName,
  (SELECT name FROM assetNames WHERE job=jobs.id AND viewer=jobs.owner) AS sharedName`;
export type NamedRow = {
  created: number;
  myName: string | null;
  sharedName: string | null;
};
export const fileTitle = (row: NamedRow) =>
  row.myName || row.sharedName || fileStamp(row.created);
export const sqlFor =
  (db: D1Database) =>
  (query: string, ...values: unknown[]) =>
    db.prepare(query).bind(...values);
export async function purge(db: D1Database, bucket: R2Bucket) {
  const sql = sqlFor(db),
    now = Date.now();
  await sql("DELETE FROM recipes WHERE expires<=?", now).run();
  await sql("DELETE FROM hiddenAssets WHERE expires<=?", now).run();
  await sql(
    `DELETE FROM assetNames WHERE expires<=? AND NOT EXISTS (
       SELECT 1 FROM jobs WHERE id=assetNames.job AND
       (created>? OR checked>? OR (videoDeleted=0 AND status NOT IN
        ('SUCCESS','FAILED','CANCELED','ENDED','UNKNOWN','NO_RECORD'))))`,
    now,
    now - week,
    now - week,
  ).run();
  for (let n = 0; n < 4; n++) {
    const expired = (
      await sql(
        "SELECT key FROM objects WHERE expires<=? ORDER BY expires LIMIT 100",
        now,
      ).all<{ key: string }>()
    ).results.map((x) => x.key);
    if (!expired.length) return;
    await bucket.delete(expired);
    await sql(
      "DELETE FROM objects WHERE expires<=? AND key IN (SELECT value FROM json_each(?))",
      now,
      JSON.stringify(expired),
    ).run();
    if (expired.length < 100) return;
  }
}
export async function archive(db: D1Database, bucket: R2Bucket, id: string) {
  const now = Date.now(),
    sql = sqlFor(db);
  const job = await sql(
    "UPDATE jobs SET retry=? WHERE id=? AND videoDeleted=0 AND status='SUCCESS' AND archived IS NULL AND url IS NOT NULL AND checked>? AND (retry IS NULL OR retry<?) RETURNING url,checked",
    now,
    id,
    now - 86400000,
    now - 120000,
  ).first<{ url: string; checked: number }>();
  if (!job) return;
  const key = "video/" + id;
  try {
    const link = new URL(job.url);
    if (link.protocol !== "https:") throw Error();
    const response = await fetch(link, {
      redirect: "manual",
      signal: AbortSignal.timeout(100000),
    });
    if (
      !response.ok ||
      !response.body ||
      response.headers.get("content-type")?.startsWith("text/")
    )
      throw Error();
    const ext =
      link.pathname.match(/\.(mov|webm|m4v|avi|mp4)$/i)?.[1]?.toLowerCase() ||
      "mp4";
    const mime =
      ext === "webm"
        ? "video/webm"
        : ext === "mov"
          ? "video/quicktime"
          : "video/mp4";
    await sql(
      "INSERT OR REPLACE INTO objects VALUES(?,?)",
      key,
      job.checked + week,
    ).run();
    await bucket.put(key, response.body, {
      httpMetadata: { contentType: mime },
      customMetadata: { ext },
    });
    const saved = await sql(
      "UPDATE jobs SET archived=?,url=NULL,callback=NULL WHERE id=? AND videoDeleted=0",
      Date.now(),
      id,
    ).run();
    // A deletion can finish while the remote video is still streaming into R2.
    if (!saved.meta.changes) {
      await sql("INSERT OR REPLACE INTO objects VALUES(?,0)", key).run();
      await bucket.delete([key]);
      await sql("DELETE FROM objects WHERE key=? AND expires=0", key).run();
    }
  } catch {
    throw new Error("暂时无法转存视频");
  }
}
const mime: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

export async function putMedia(
  db: D1Database,
  bucket: R2Bucket,
  key: string,
  body: ReadableStream<Uint8Array>,
  ext: string,
) {
  await sqlFor(db)(
    "INSERT INTO objects VALUES(?,?)",
    key,
    Date.now() + 3600000,
  ).run();
  await bucket.put(key, body, {
    httpMetadata: { contentType: mime[ext] },
    customMetadata: { ext },
  });
}
export async function stage(
  db: D1Database,
  bucket: R2Bucket,
  body: ReadableStream<Uint8Array>,
  id: string,
  ext: string,
) {
  const key = "input/" + id;
  await putMedia(db, bucket, key, body, ext);
  return forGeneration(bucket, key, id);
}
export async function forGeneration(bucket: R2Bucket, key: string, id: string) {
  const obj = await bucket.get(key);
  if (!obj) throw Error("素材已过期或被删除");
  const ext =
    obj.customMetadata?.ext ||
    Object.keys(mime).find((e) => mime[e] === obj.httpMetadata?.contentType);
  if (
    !ext ||
    !["jpg", "jpeg", "png", "webp", "wav", "mp3", "m4a"].includes(ext)
  )
    throw Error("素材格式不符合要求");
  const boundary = "rh" + id,
    enc = new TextEncoder();
  const head = enc.encode(
    "--" +
      boundary +
      '\r\nContent-Disposition: form-data; name="file"; filename="source.' +
      ext +
      '"\r\nContent-Type: ' +
      mime[ext] +
      "\r\n\r\n",
  );
  const tail = enc.encode("\r\n--" + boundary + "--\r\n");
  const stream = new FixedLengthStream(head.length + obj.size + tail.length);
  async function pump() {
    const writer = stream.writable.getWriter();
    try {
      await writer.write(head);
      const reader = obj!.body.getReader();
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        await writer.write(item.value);
      }
      await writer.write(tail);
      await writer.close();
    } catch (e) {
      await writer.abort(e).catch(() => {});
    }
  }
  void pump();
  return {
    stream: stream.readable,
    content: "multipart/form-data; boundary=" + boundary,
  };
}
