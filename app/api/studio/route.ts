import {
  archive,
  stage,
  forGeneration,
  putMedia,
  nameColumns,
  fileTitle,
  type NamedRow,
} from "../../storage";
import { week } from "../../settings";
import {
  apiRoot,
  callbackOrigin,
  callbackURL,
  cancelTask,
  eventTask,
  hubMessage,
  isQueryError,
  findReceipt,
  parseHub,
  submitTask,
  taskNumber,
  type Answer,
} from "../../runninghub";
import { env } from "cloudflare:workers";
import {
  limits,
  libraryKind,
  fileLimit,
  fileHint,
  fileStamp,
  assetStem,
  nameError,
  uploadRequirement,
  validHeader,
  generationModel,
  aspectRatios,
  defaultAspectRatio,
  types,
  type AspectRatio,
  type Kind,
  type Job,
  type Workflow,
  type BoardLayout,
  terminal,
  boardKinds,
} from "../../settings";
export const dynamic = "force-dynamic";
const day = 86400000;
const sessionLifetime = 30 * day;
// The client can select a workflow, never an arbitrary app or node.
const apps: Record<Workflow, { id: string; image: string; audio: string }> = {
  general: { id: "2138295760256065537", image: "36", audio: "34" },
  quick: { id: "2138223607594708994", image: "36", audio: "34" },
  sensenova: { id: "2138595322401222658", image: "2", audio: "4" },
};
function isWorkflow(value: unknown): value is Workflow {
  return typeof value === "string" && Object.hasOwn(apps, value);
}
function isAspectRatio(value: unknown): value is AspectRatio {
  return typeof value === "string" && Object.hasOwn(aspectRatios, value);
}
type Runtime = {
  DB: D1Database;
  BUCKET: R2Bucket;
  STAFF_NAMES?: string;
  RUNNINGHUB_API_KEY?: string;
  RUNNINGHUB_CALLBACK_ORIGIN?: string;
};
class Problem extends Error {
  constructor(
    message: string,
    readonly code = 400,
  ) {
    super(message);
  }
}
function configuredOrigin() {
  const origin = callbackOrigin((env as Runtime).RUNNINGHUB_CALLBACK_ORIGIN);
  if (!origin)
    throw new Problem(
      "请设置 RUNNINGHUB_CALLBACK_ORIGIN 为本站的 HTTPS 地址",
      503,
    );
  return origin;
}
function reply(data: object, code = 200, cookie?: string) {
  const headers = new Headers({
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
  if (cookie) headers.set("set-cookie", cookie);
  return Response.json(data, { status: code, headers });
}
function str(v: unknown) {
  return typeof v === "string" ? v.trim() : "";
}
async function upstream(
  path: string,
  body: BodyInit,
  content = "application/json",
) {
  const key = (env as Runtime).RUNNINGHUB_API_KEY;
  if (!key) throw new Problem("尚未配置生成服务", 503);
  const r = await fetch(apiRoot + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": content },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(path === "query" ? 15000 : 110000),
  });
  if (!r.ok) throw new Problem("RunningHub 请求失败（" + r.status + "）", 502);
  return parseHub(await r.text()) as Answer;
}
async function queryTask(task: string, id: string, token: string | null) {
  const answer = await upstream("query", JSON.stringify({ taskId: task }));
  if (answer.taskId != null && taskNumber(answer.taskId) !== task)
    throw new Problem("任务号不匹配，请稍后再试", 502);
  if (["CANCELED", "CANCELLED"].includes(str(answer.status)))
    return { status: "CANCELED", taskId: task };
  const code = String(answer.errorCode ?? answer.code ?? "");
  if (
    ["1004", "807", "APIKEY_TASK_NOT_FOUND"].includes(code) &&
    (!answer.status || answer.status === "FAILED")
  ) {
    // A missing task can also be a temporary lookup failure. Only stop the
    // clock when RunningHub's independent record matches this exact webhook.
    const key = (env as Runtime).RUNNINGHUB_API_KEY;
    const receipt =
      key && token
        ? await findReceipt(
            key,
            task,
            callbackURL(configuredOrigin(), id, token),
          )
        : null;
    if (receipt?.canceled) return { status: "CANCELED", taskId: task };
    if (receipt?.ended) return { status: "ENDED", taskId: task };
    throw new Problem("暂时查不到此任务，稍后继续同步", 502);
  }
  if (
    isQueryError(answer) ||
    !["QUEUED", "RUNNING", "SUCCESS", "FAILED"].includes(str(answer.status))
  )
    throw new Problem("RunningHub 暂未返回有效的任务状态", 502);
  return answer;
}
// This retry helper is only for idempotent database writes.
async function persist<T>(write: () => Promise<T>) {
  try {
    return await write();
  } catch {
    return await write();
  }
}
function logIssue(id: string, category: string, start: number) {
  console.error(
    JSON.stringify({
      operation: "runninghub",
      job: id.slice(0, 8),
      category,
      elapsedMs: Date.now() - start,
    }),
  );
}
async function route(r: Request) {
  const runtime = env as Runtime,
    db = runtime.DB;
  const allowed = (runtime.STAFF_NAMES || "")
    .split(/[,，、\s]+/)
    .filter(Boolean);
  const sql = (q: string, ...v: unknown[]) => db.prepare(q).bind(...v);
  const now = Date.now(),
    url = new URL(r.url),
    op = url.searchParams.get("op");
  const sid =
    r.headers.get("cookie")?.match(/(?:^|;\s*)rh_session=([a-f0-9-]+)/)?.[1] ||
    "";
  const cookie = (id: string) =>
    "rh_session=" +
    id +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    (id ? sessionLifetime / 1000 : 0) +
    (url.protocol === "https:" ? "; Secure" : "");
  if (
    op !== "callback" &&
    (r.headers.get("x-studio") !== "1" ||
      r.headers.get("sec-fetch-site") === "cross-site")
  )
    throw new Problem("请求无效", 403);
  async function throttle(target: string, max: number, span = 60000) {
    const key = target + ":" + Math.floor(now / span);
    const hits = await sql(
      "INSERT INTO attempts VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count",
      key,
      now + span,
    ).first<number>("count");
    if (!hits || hits > max) throw new Problem("操作过于频繁，请稍后再试", 429);
  }
  const size = Number(r.headers.get("content-length") || 0);
  async function json(max = 12000) {
    if (
      size > max ||
      !r.headers.get("content-type")?.startsWith("application/json")
    )
      throw new Problem("参数无效");
    return (await r.json()) as Record<string, unknown>;
  }
  if (op === "login") {
    await throttle(
      "login:" + (r.headers.get("cf-connecting-ip") || "local"),
      20,
      300000,
    );
    const name = str((await json()).name);
    if (!name || !allowed.includes(name))
      throw new Problem("姓名不在名单中，请核对或联系管理员", 403);
    const token = crypto.randomUUID();
    await db.batch([
      sql("DELETE FROM attempts WHERE expires<?", now),
      sql("DELETE FROM media WHERE expires<?", now),
      sql("DELETE FROM sessions WHERE expires<? OR id=?", now, sid),
      sql(
        "INSERT INTO sessions VALUES (?,?,?)",
        token,
        name,
        now + sessionLifetime,
      ),
    ]);
    return reply({ name }, 200, cookie(token));
  }
  if (op === "logout") {
    await sql("DELETE FROM sessions WHERE id=?", sid).run();
    return reply({}, 200, cookie(""));
  }
  async function save(id: string, a: Answer, task: string, owner: string) {
    const results = Array.isArray(a.results) ? a.results : [];
    const video = results.find(
      (v) =>
        /^(mp4|mov|webm|m4v|avi)$/i.test(v?.outputType || "") ||
        /\.(mp4|mov|webm|m4v|avi)(\?|$)/i.test(v?.url || ""),
    );
    const link = str(video?.url || results[0]?.url);
    const status =
      a.status === "SUCCESS" && !link ? "FAILED" : a.status || "QUEUED";
    const error =
      status === "CANCELED"
        ? "RunningHub 已取消这条任务。"
        : status === "ENDED"
          ? "RunningHub 已发出结束通知，未返回成片。任务可能已取消或移除（807）。"
          : status === "FAILED"
            ? a.status === "SUCCESS"
              ? "没有可用的输出文件"
              : hubMessage(a, runtime.RUNNINGHUB_API_KEY)
            : "";
    const checked = Date.now();
    // Freeze the first terminal result. Archival retries and later callbacks
    // must not extend the runtime or restart the seven-day retention period.
    await persist(() =>
      sql(
        `UPDATE jobs SET checked=?,finished=?,task=?,status=?,message=?,url=?,
          cancelClaim=CASE WHEN ? THEN NULL ELSE cancelClaim END
          WHERE id=? AND owner=? AND videoDeleted=0 AND status NOT IN ('SUCCESS','FAILED','CANCELED','ENDED')
            AND (task IS NULL OR task=?) AND NOT (status='RUNNING' AND ? IN ('QUEUED','CONFIRMING'))`,
        checked,
        terminal(status) ? checked : null,
        task,
        status,
        error,
        status === "SUCCESS" && /^https:\/\//i.test(link) ? link : null,
        terminal(status) ? 1 : 0,
        id,
        owner,
        task,
        status,
      ).run(),
    );
    if (status === "SUCCESS")
      await archive(db, runtime.BUCKET, id).catch(() => {});
  }

  // Claim exactly once, including when a cancellation was requested while
  // the first submit was in flight. Never accept a task ID from the browser.
  async function sendCancellation(id: string, submitter: string) {
    const key = runtime.RUNNINGHUB_API_KEY;
    if (!key) throw new Problem("尚未配置生成服务", 503);
    const claim = Date.now();
    const row = await sql(
      `UPDATE jobs SET cancelClaim=?
         WHERE id=? AND owner=? AND cancelClaim=0 AND task IS NOT NULL
           AND model<>'upload' AND status IN ('QUEUED','RUNNING','CONFIRMING')
         RETURNING task,callback`,
      claim,
      id,
      submitter,
    ).first<{ task: string; callback: string | null }>();
    if (!row) return;
    const ok = await cancelTask(key, row.task).catch(() => false);
    if (ok) {
      const finished = Date.now();
      await persist(() =>
        sql(
          `UPDATE jobs SET status='CANCELED',message='',checked=?,finished=?,cancelClaim=NULL
          WHERE id=? AND owner=? AND task=? AND (cancelClaim=? OR status='ENDED')
            AND status NOT IN ('SUCCESS','FAILED','CANCELED')`,
          finished,
          finished,
          id,
          submitter,
          row.task,
          claim,
        ).run(),
      );
      return;
    }
    // A result might have been delivered during cancellation, or the response
    // might have been lost. Query before reporting failure, never re-submit.
    const result = await queryTask(row.task, id, row.callback).catch(
      () => null,
    );
    if (result && terminal(result.status || ""))
      await save(id, result, row.task, submitter);
    const reset = await sql(
      `UPDATE jobs SET cancelClaim=NULL, message='取消未获确认，请检查任务状态后重试'
        WHERE id=? AND owner=? AND task=? AND cancelClaim=?`,
      id,
      submitter,
      row.task,
      claim,
    ).run();
    if (reset.meta.changes) logIssue(id, "cancel-unconfirmed", claim);
  }

  // Save a proven task number before making another network call. If a query
  // fails, the regular board refresh will now be able to resume it.
  async function recover(id: string, owner: string, task: string) {
    const result = await persist(() =>
      sql(
        "UPDATE jobs SET task=?,status='CONFIRMING',checked=?,message='' WHERE id=? AND owner=? AND (videoDeleted=0 OR cancelClaim=0) AND task IS NULL AND status IN ('SUBMITTING','UNKNOWN','NO_RECORD') AND NOT EXISTS (SELECT 1 FROM jobs WHERE task=? AND id<>?) RETURNING cancelClaim",
        task,
        Date.now(),
        id,
        owner,
        task,
        id,
      ).first<{ cancelClaim: number | null }>(),
    );
    const existing =
      result ||
      (await sql(
        "SELECT cancelClaim FROM jobs WHERE id=? AND owner=? AND (task=? OR videoDeleted=1)",
        id,
        owner,
        task,
      ).first<{ cancelClaim: number | null }>());
    if (!existing) throw new Problem("任务号与本条提交不匹配", 409);
    return existing.cancelClaim === 0;
  }
  if (op === "callback") {
    const token = url.searchParams.get("token") || "";
    const job = await sql(
      "SELECT id,task,owner FROM jobs WHERE id=? AND callback=? AND (videoDeleted=0 OR cancelClaim=0) AND created>?",
      url.searchParams.get("id") || "",
      token,
      now - week,
    ).first<{ id: string; task: string | null; owner: string }>();
    if (!job || !token) return reply({}, 404);
    if (size > 1024 * 1024 && !job.task) return reply({}, 413);
    const received = size > 1024 * 1024 ? "" : eventTask(await r.text());
    if (received === null || (job.task && received && job.task !== received))
      return reply({}, 409);
    const task = job.task || received;
    if (!task) return reply({}, 503);
    const cancelRequested =
      !job.task && (await recover(job.id, job.owner, task));
    const a = await queryTask(task, job.id, token);
    await save(job.id, a, task, job.owner);
    if (cancelRequested && !terminal(a.status || ""))
      await sendCancellation(job.id, job.owner);
    if (!terminal(a.status || "")) return reply({}, 503);
    if (
      a.status === "SUCCESS" &&
      !(await sql("SELECT archived FROM jobs WHERE id=?", job.id).first(
        "archived",
      ))
    )
      return reply({}, 503);
    return reply({ ok: true });
  }
  const owner = sid
    ? await sql(
        "SELECT name FROM sessions WHERE id=? AND expires>?",
        sid,
        now,
      ).first<string>("name")
    : null;
  if (!owner || !allowed.includes(owner)) {
    if (op === "session") return reply({ name: "" });
    throw new Problem("请先输入姓名登录", 401);
  }
  if (op === "session") {
    // Refresh the same allowlisted session, including older 12-hour logins.
    // A simultaneous logout must not allow this request to recreate the row.
    const renewed = await sql(
      "UPDATE sessions SET expires=MAX(expires,?) WHERE id=? AND name=? AND expires>? RETURNING name",
      now + sessionLifetime,
      sid,
      owner,
      now,
    ).first<string>("name");
    return renewed
      ? reply({ name: renewed }, 200, cookie(sid))
      : reply({ name: "" });
  }

  if (op === "cancel") {
    const id = str((await json(512)).id);
    if (!id) throw new Problem("请选择要取消的任务");
    if (!runtime.RUNNINGHUB_API_KEY) throw new Problem("尚未配置生成服务", 503);
    await throttle("cancel:" + owner, 30);
    const read = () =>
      sql(
        `SELECT task,status,cancelClaim FROM jobs WHERE id=? AND owner=?
         AND videoDeleted=0 AND model<>'upload'`,
        id,
        owner,
      ).first<{
        task: string | null;
        status: string;
        cancelClaim: number | null;
      }>();
    await sql(
      `UPDATE jobs SET cancelClaim=0
         WHERE id=? AND owner=? AND model<>'upload' AND videoDeleted=0 AND cancelClaim IS NULL
           AND (status='SUBMITTING'
             OR (status='UNKNOWN' AND task IS NULL AND callback IS NOT NULL AND created>?)
             OR (status IN ('RUNNING','QUEUED','CONFIRMING') AND task IS NOT NULL))`,
      id,
      owner,
      now - week,
    ).run();
    let job = await read();
    if (!job) throw new Problem("任务不存在或无权取消", 404);
    if (job.cancelClaim === 0 && job.task) {
      await sendCancellation(id, owner);
      job = await read();
    }
    if (!job) throw new Problem("该任务已删除", 404);
    if (job.status === "CANCELED") return reply({ id, status: job.status });
    if (terminal(job.status)) throw new Problem("任务已结束，无法取消", 409);
    if (job.cancelClaim !== null)
      return reply(
        {
          id,
          status: job.status,
          message: job.task
            ? "正在向 RunningHub 申请取消"
            : "已记录取消请求，收到任务号后将自动申请取消",
        },
        202,
      );
    if (!job.task) throw new Problem("尚未收到任务号，请先核对任务", 409);
    throw new Problem("RunningHub 未确认取消，请检查任务状态后重试", 502);
  }

  if (op === "reconcile") {
    const b = await json(512);
    const id = str(b.id),
      task = taskNumber(b.task);
    if (!task) throw new Problem("请输入账单中的数字任务 ID");
    await throttle("reconcile:" + owner, 6);
    const job = await sql(
      "SELECT callback FROM jobs WHERE owner=? AND id=? AND videoDeleted=0 AND task IS NULL AND status IN ('UNKNOWN','NO_RECORD') AND created>?",
      owner,
      id,
      now - week,
    ).first<{ callback: string | null }>();
    if (!job?.callback)
      throw new Problem("记录已更新或无权核对，请刷新看板", 409);
    const key = runtime.RUNNINGHUB_API_KEY;
    if (!key) throw new Problem("尚未配置生成服务", 503);
    const matches = await findReceipt(
      key,
      task,
      callbackURL(configuredOrigin(), id, job.callback),
    ).catch(() => {
      throw new Problem("暂时无法查询回调记录，请稍后再试", 502);
    });
    if (!matches)
      throw new Problem(
        "没有匹配的回调记录。请核对任务 ID，若仍在生成，请等任务结束后再查。",
        409,
      );
    const cancelRequested = await recover(id, owner, task);
    try {
      await save(id, await queryTask(task, id, job.callback), task, owner);
      if (cancelRequested) await sendCancellation(id, owner);
    } catch {
      logIssue(id, "reconcile-query", now);
    }
    return reply({ id });
  }

  const visibleJobs = async () =>
    (
      await sql(
        // A generated video's still image follows the input's own visibility
        // and expiry. Sharing a video must not expose a private source photo.
        `SELECT id,created,checked,finished,${nameColumns},CASE WHEN owner=? THEN task END AS task,
          task IS NOT NULL AS accepted,cancelClaim IS NOT NULL AS cancelPending,status,archived,folder,
          (status='UNKNOWN' AND task IS NULL AND callback IS NOT NULL AND created>?) AS awaitingReceipt,
          CASE WHEN model='upload' THEN imageKey END AS imageKey,
          CASE WHEN model='upload' THEN audioKey END AS audioKey,
          videoDeleted,CASE WHEN owner=? THEN message END AS message,model,workflow,aspectRatio,owner=? AS mine,
          CASE WHEN status='SUCCESS' AND videoDeleted=0 THEN
            CASE WHEN model='upload' THEN
              CASE WHEN EXISTS (SELECT 1 FROM objects WHERE key='poster/'||jobs.id AND expires>?) THEN jobs.id END
            ELSE
              (SELECT src.id FROM jobs src WHERE src.id=COALESCE(
                (SELECT imageSource FROM recipes WHERE id=jobs.id AND expires>?),jobs.id)
                AND src.imageKey IS NOT NULL AND src.created>?
                AND (src.owner=? OR src.folder IN (SELECT id FROM folders WHERE shared=1)))
            END
          END AS coverId
        FROM jobs WHERE (owner=? OR folder IN (SELECT id FROM folders WHERE shared=1))
          AND (created>? OR checked>? OR status NOT IN ('SUCCESS','FAILED','CANCELED','ENDED','UNKNOWN','NO_RECORD'))
          AND (videoDeleted=0 OR (model='upload' AND (imageKey IS NOT NULL OR audioKey IS NOT NULL)))
          AND NOT EXISTS (SELECT 1 FROM hiddenAssets WHERE viewer=? AND job=jobs.id)
        ORDER BY created DESC,id DESC`,
        owner,
        owner,
        now - week,
        owner,
        owner,
        now,
        now,
        now - week,
        owner,
        owner,
        now - week,
        now - week,
        owner,
      ).all<Job & NamedRow>()
    ).results.map(({ myName, sharedName, ...job }) => ({
      ...job,
      title: myName || sharedName || fileStamp(job.created),
      defaultTitle: (!job.mine && sharedName) || fileStamp(job.created),
    }));

  // Store only the viewer's own ordering, and prune expired or no-longer-shared IDs on read.
  function cleanLayout(value: BoardLayout, jobs: Job[]): BoardLayout {
    const accessible = new Set<string>();
    for (const j of jobs) {
      for (const kind of boardKinds(j, now)) accessible.add(j.id + kind);
    }
    const keep = (ids: string[]) => [
      ...new Set(ids.filter((id) => accessible.has(id))),
    ];
    return { order: keep(value.order), pins: keep(value.pins) };
  }
  if (op === "arrange") {
    const data = await json(1000000);
    if (
      !Array.isArray(data.order) ||
      !Array.isArray(data.pins) ||
      data.order.length + data.pins.length > 21000 ||
      ![...data.order, ...data.pins].every(
        (x) => typeof x === "string" && x.length <= 48,
      )
    ) {
      throw new Problem("作品顺序无效，请刷新看板");
    }
    await throttle("layout:" + owner, 120);
    const layout = cleanLayout(
      { order: data.order, pins: data.pins },
      await visibleJobs(),
    );
    if (
      layout.order.length !== data.order.length ||
      layout.pins.length !== data.pins.length
    )
      throw new Problem("作品列表有变动，请刷新后再试", 409);
    await sql(
      "INSERT INTO layouts (owner,data) VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET data=excluded.data",
      owner,
      JSON.stringify(layout),
    ).run();
    return reply({ ok: true });
  }
  if (op === "renameAsset") {
    const data = await json(2048);
    const id = str(data.id),
      kind = str(data.kind),
      value = str(data.name);
    if (!id || !["video", "audio", "image"].includes(kind))
      throw new Problem("文件类型无效");
    const issue = nameError(value);
    if (issue) throw new Problem(issue);
    await throttle("renameAsset:" + owner, 60);
    // Match list visibility and kind; never give a viewer write access to a
    // colleague's name. The viewer and effective fallback come from D1.
    const row = await sql(
      `SELECT id, created, checked, status, model, videoDeleted, imageKey, audioKey,
        owner=? AS mine, (SELECT name FROM assetNames WHERE job=jobs.id AND viewer=jobs.owner) AS sharedName
        FROM jobs WHERE id=? AND (owner=? OR folder IN (SELECT id FROM folders WHERE shared=1))
        AND (created>? OR checked>? OR status NOT IN ('SUCCESS','FAILED','CANCELED','ENDED','UNKNOWN','NO_RECORD'))
        AND NOT EXISTS (SELECT 1 FROM hiddenAssets WHERE job=jobs.id AND viewer=?)`,
      owner,
      id,
      owner,
      now - week,
      now - week,
      owner,
    ).first<Job & Pick<NamedRow, "sharedName">>();
    if (!row || !boardKinds(row, now).some((k) => k === kind))
      throw new Problem("文件不存在、已过期或无权查看", 404);
    const fallback = (!row.mine && row.sharedName) || fileStamp(row.created);
    const next = assetStem(value);
    if (next === fallback) {
      await sql(
        "DELETE FROM assetNames WHERE job=? AND viewer=?",
        id,
        owner,
      ).run();
    } else {
      await sql(
        "INSERT OR REPLACE INTO assetNames(job,viewer,name,expires) VALUES(?,?,?,?)",
        id,
        owner,
        next,
        Math.max(row.created, row.checked) + week,
      ).run();
    }
    return reply({ id, name: next });
  }
  if (op === "deleteAsset") {
    const data = await json(),
      id = str(data.id),
      kind = str(data.kind);
    if (!id || !["image", "audio", "video"].includes(kind))
      throw new Problem("文件类型无效");
    await throttle("delete:" + owner, 60);
    if (data.onlyMine === true) {
      // A shared item may still be running or have a late result. A viewer
      // can remove it from their own board without revoking anyone's access.
      const hidden = await sql(
        `INSERT OR REPLACE INTO hiddenAssets(viewer,job,expires)
           SELECT ?,id,? FROM jobs WHERE id=? AND owner<>?
             AND folder IN (SELECT id FROM folders WHERE shared=1)
             AND ((?='video' AND videoDeleted=0)
               OR (model='upload' AND ((?='image' AND imageKey IS NOT NULL)
                 OR (?='audio' AND audioKey IS NOT NULL))))`,
        owner,
        now + 2 * week,
        id,
        owner,
        kind,
        kind,
        kind,
      ).run();
      if (!hidden.meta.changes) throw new Problem("文件不存在或无权删除", 404);
      return reply({ ok: true });
    }
    if (kind === "video") {
      // Shared terminal records without a video can be cleared by colleagues.
      // Check the current state atomically so a late result cannot be erased.
      const removed = await sql(
        `UPDATE jobs SET videoDeleted=1,callback=NULL,url=NULL,folder=NULL
          WHERE id=? AND model<>'upload' AND videoDeleted=0
            AND status IN ('FAILED','CANCELED','ENDED','NO_RECORD')
            AND (owner=? OR (folder IN (SELECT id FROM folders WHERE shared=1)
              AND (created>? OR checked>?)))`,
        id,
        owner,
        now - week,
        now - week,
      ).run();
      if (removed.meta.changes) return reply({ ok: true });
    }
    const job = await sql(
      "SELECT * FROM jobs WHERE id=? AND owner=?",
      id,
      owner,
    ).first<Job>();
    if (!job) throw new Problem("文件不存在或无权删除", 404);
    if (
      kind === "video" &&
      data.expectedStatus &&
      job.status !== data.expectedStatus
    )
      throw new Problem("任务状态已变化，请刷新后再删除", 409);
    const key =
      kind === "video"
        ? !job.videoDeleted && "video/" + id
        : kind === "image"
          ? job.imageKey
          : job.audioKey;
    if (!key) throw new Problem("文件已删除或不存在", 404);
    const unlink =
      kind === "video"
        ? sql(
            `UPDATE jobs SET videoDeleted=1, url=NULL, archived=NULL,
              callback=CASE WHEN cancelClaim IS NOT NULL THEN callback END, folder=NULL
              WHERE id=? AND owner=? AND videoDeleted=0 AND status=?`,
            id,
            owner,
            job.status,
          )
        : kind === "image"
          ? sql(
              "UPDATE jobs SET imageKey=NULL WHERE id=? AND owner=? AND imageKey=?",
              id,
              owner,
              key,
            )
          : sql(
              "UPDATE jobs SET audioKey=NULL WHERE id=? AND owner=? AND audioKey=?",
              id,
              owner,
              key,
            );
    const posterKey = kind === "video" ? "poster/" + id : key;
    // One uploaded file can be referenced by several jobs. Remove it only after the last reference.
    const [removed, expired] = await db.batch([
      unlink,
      sql(
        "UPDATE objects SET expires=0 WHERE key IN (?,?) AND NOT EXISTS (SELECT 1 FROM jobs WHERE imageKey=? OR audioKey=?) AND (?<>'video' OR EXISTS(SELECT 1 FROM jobs WHERE id=? AND videoDeleted=1))",
        key,
        posterKey,
        key,
        key,
        kind,
        id,
      ),
      sql(
        "DELETE FROM media WHERE 'input/'||id=? AND EXISTS (SELECT 1 FROM objects WHERE key=? AND expires=0)",
        key,
        key,
      ),
      sql(
        "DELETE FROM recipes WHERE id=? AND EXISTS(SELECT 1 FROM jobs WHERE id=? AND owner=? AND videoDeleted=1 AND imageKey IS NULL AND audioKey IS NULL)",
        id,
        id,
        owner,
      ),
    ]);
    if (!removed.meta.changes) throw new Problem("文件已删除或不可用", 404);
    if (expired.meta.changes) {
      try {
        await runtime.BUCKET.delete(
          kind === "video" ? [key, posterKey] : [key],
        );
        await sql(
          "DELETE FROM objects WHERE key IN (?,?) AND expires=0",
          key,
          posterKey,
        ).run();
      } catch {
        // Removed files are already inaccessible. The normal cleanup pass retries R2 deletion.
      }
    }
    return reply({ ok: true });
  }

  if (["create", "rename", "remove", "move"].includes(op || "")) {
    const b = await json(),
      target = str(b.folder),
      name = str(b.name),
      id = str(b.id);
    await throttle("edit:" + owner, 60);
    // Folder structure belongs to one owner. A child can only be created
    // inside that owner's tree. Public folders accept everyone's files.
    const subtree = `WITH RECURSIVE tree(id) AS (
        SELECT id FROM folders WHERE id=? AND owner=?
        UNION
        SELECT f.id FROM folders f JOIN tree t ON f.parent=t.id WHERE f.owner=?
      ) SELECT id FROM tree`;
    const branch = [target, owner, owner];
    if (op === "create" || op === "rename") {
      if (
        !name ||
        name.length > 40 ||
        ["全部", "未分类", "示例文件夹"].includes(name)
      )
        throw new Problem("请填写 1–40 字的文件夹名称，避开系统名称");
      const folder = op === "create" ? crypto.randomUUID() : target;
      const visibility =
        b.shared === undefined
          ? null
          : b.shared === true
            ? 1
            : b.shared === false
              ? 0
              : -1;
      if (visibility === -1) throw new Problem("无效的可见性设置");
      if (op === "create") {
        const parent = str(b.parent);
        const inserted = parent
          ? await sql(
              "INSERT OR IGNORE INTO folders(id,owner,name,created,shared,parent) SELECT ?,owner,?,?,shared,id FROM folders WHERE id=? AND owner=?",
              folder,
              name,
              now,
              parent,
              owner,
            ).run()
          : await sql(
              "INSERT OR IGNORE INTO folders(id,owner,name,created,shared) VALUES(?,?,?,?,?)",
              folder,
              owner,
              name,
              now,
              visibility ?? 0,
            ).run();
        if (!inserted.meta.changes)
          throw new Problem("同级文件夹已重名，或上级目录不可用", 409);
      } else {
        // Changing a parent pointer is not a rename. Derive visibility from the
        // actual root setting, including when a conflicting rename was ignored.
        const [renamed] = await db.batch([
          sql(
            "UPDATE OR IGNORE folders SET name=?,shared=CASE WHEN parent='' THEN coalesce(?,shared) ELSE shared END WHERE id=? AND owner=?",
            name,
            visibility,
            target,
            owner,
          ),
          sql(
            `UPDATE folders SET shared=(SELECT shared FROM folders WHERE id=?)
              WHERE id IN (${subtree}) AND id<>?
              AND EXISTS (SELECT 1 FROM folders WHERE id=? AND parent='' AND name=?)`,
            target,
            ...branch,
            target,
            target,
            name,
          ),
          sql(
            `UPDATE jobs SET folder=NULL WHERE folder IN (${subtree}) AND owner<>?
              AND EXISTS (SELECT 1 FROM folders WHERE id=? AND parent='' AND name=? AND shared=0)`,
            ...branch,
            owner,
            target,
            name,
          ),
        ]);
        if (!renamed.meta.changes)
          throw new Problem("同级文件夹已重名，或文件夹不存在", 409);
      }
      return reply({ id: folder });
    }
    if (op === "remove") {
      // Reject stale confirmations, including old clients unaware of children.
      const expected = Number.isSafeInteger(b.descendants)
        ? Number(b.descendants) + 1
        : 1;
      const confirmed = `WITH branch AS (${subtree}) SELECT id FROM branch WHERE (SELECT count(*) FROM branch)=?`;
      const [, removed] = await db.batch([
        sql(
          `UPDATE jobs SET folder=NULL WHERE folder IN (${confirmed})`,
          ...branch,
          expected,
        ),
        sql(
          `DELETE FROM folders WHERE id IN (${confirmed})`,
          ...branch,
          expected,
        ),
      ]);
      if (!removed.meta.changes) {
        if (
          await sql(
            "SELECT id FROM folders WHERE id=? AND owner=?",
            target,
            owner,
          ).first()
        )
          throw new Problem("子文件夹数量已变化，请刷新后重新确认", 409);
        throw new Problem("文件夹不存在或无权删除", 404);
      }
      return reply({ ok: true });
    }
    const result = await sql(
      "UPDATE jobs SET folder=? WHERE id=? AND owner=? AND (?='' OR EXISTS(SELECT 1 FROM folders WHERE id=? AND (owner=? OR shared=1)))",
      target || null,
      id,
      owner,
      target,
      target,
      owner,
    ).run();
    if (!result.meta.changes) throw new Problem("作品或文件夹不存在", 404);
    return reply({ ok: true });
  }
  const sourceJob = (id: string) =>
    sql(
      `SELECT id,created,${nameColumns},imageKey,audioKey,model,workflow,aspectRatio FROM jobs WHERE id=? AND created>? AND (videoDeleted=0 OR imageKey IS NOT NULL OR audioKey IS NOT NULL) AND (owner=? OR folder IN (SELECT id FROM folders WHERE shared=1))`,
      owner,
      id,
      now - week,
      owner,
    ).first<
      NamedRow &
        Pick<
          Job,
          | "id"
          | "created"
          | "imageKey"
          | "audioKey"
          | "model"
          | "workflow"
          | "aspectRatio"
        >
    >();
  if (op === "recipe") {
    const id = str((await json()).id);
    const job = await sourceJob(id);
    if (!job || job.model === "upload")
      throw new Problem("这条生成记录已过期或不可访问", 404);
    const recipe = await sql(
      "SELECT prompt,fast,imageSource,audioSource FROM recipes WHERE id=? AND expires>?",
      id,
      now,
    ).first<{
      prompt: string;
      fast: number;
      imageSource: string | null;
      audioSource: string | null;
    }>();
    // Sharing the output never grants additional access to a linked private input.
    const resolve = async (source: string | null | undefined, kind: Kind) => {
      const ref = source ? await sourceJob(source) : job;
      if (!ref || !(kind === "image" ? ref.imageKey : ref.audioKey))
        return null;
      return { id: ref.id, title: fileTitle(ref) };
    };
    const [image, audio] = await Promise.all([
      resolve(recipe?.imageSource, "image"),
      resolve(recipe?.audioSource, "audio"),
    ]);
    const workflow = job.workflow ?? "general";
    return reply({
      recipe: {
        image,
        audio,
        model: job.model,
        workflow,
        aspectRatio: job.aspectRatio,
        prompt: workflow === "general" ? (recipe?.prompt ?? null) : null,
        fast: !!recipe?.fast,
      },
    });
  }
  if (op === "original") {
    // Preserve the original recording for re-editing. Only the rendered 1.1x audio goes to RunningHub.
    const ext = str(url.searchParams.get("ext")).toLowerCase();
    const id = crypto.randomUUID();
    let source: string | null = null;
    await throttle("original:" + owner, 20);
    if (ext) {
      if (
        !types.audio.includes(ext) ||
        !r.body ||
        !size ||
        size > fileLimit.audio
      )
        throw new Problem("音频格式或大小不符合要求");
      const key = "input/" + id;
      await putMedia(db, runtime.BUCKET, key, r.body, ext);
      const head = await runtime.BUCKET.get(key, {
        range: { offset: 0, length: Math.min(64, size) },
      });
      if (
        !head ||
        head.size !== size ||
        !validHeader(new Uint8Array(await head.arrayBuffer()), ext)
      )
        throw new Problem("原始音频不可用");
    } else {
      source = str((await json()).id);
      if (!(await sourceJob(source))?.audioKey)
        throw new Problem("原音频不可用，请重新选择", 404);
    }
    await sql(
      "INSERT INTO media(id,owner,kind,path,expires,source) VALUES(?,?,'original','',?,?)",
      id,
      owner,
      now + 3600000,
      source,
    ).run();
    return reply({ id });
  }
  if (op === "poster") {
    // Only the uploader may attach one small JPEG, with the video's original
    // expiration date. There is no separate board tile for this preview.
    const id = url.searchParams.get("id") || "";
    if (
      !id ||
      !size ||
      size > 96 * 1024 ||
      !r.body ||
      r.headers.get("content-type") !== "image/jpeg"
    )
      throw new Problem("请使用 96 KB 以内的 JPEG 封面");
    await throttle("poster:" + owner, 60);
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length !== size || !validHeader(bytes, "jpg"))
      throw new Problem("封面格式无效");
    const key = "poster/" + id;
    const saved = await sql(
      `INSERT OR IGNORE INTO objects(key,expires)
       SELECT ?, checked+? FROM jobs WHERE id=? AND owner=? AND model='upload'
       AND status='SUCCESS' AND videoDeleted=0 AND archived IS NOT NULL AND checked>?`,
      key,
      week,
      id,
      owner,
      now - week,
    ).run();
    if (!saved.meta.changes) throw new Problem("视频不可用或已有封面", 409);
    try {
      await runtime.BUCKET.put(key, bytes, {
        httpMetadata: { contentType: "image/jpeg" },
        customMetadata: { ext: "jpg" },
      });
      if (
        !(await sql(
          "SELECT 1 FROM objects WHERE key=? AND expires>?",
          key,
          Date.now(),
        ).first())
      )
        await runtime.BUCKET.delete([key]);
    } catch {
      await sql("DELETE FROM objects WHERE key=?", key).run();
      throw new Problem("封面保存失败", 503);
    }
    return reply({ id });
  }
  if (op === "library") {
    const folder = str(url.searchParams.get("folder"));
    let title = "";
    try {
      title = decodeURIComponent(r.headers.get("x-file-name") || "")
        .replace(/[\\/\x00-\x1f\x7f]/g, "_")
        .trim();
    } catch {
      throw new Problem("文件名无效");
    }
    const ext = title.split(".").pop()!.toLowerCase(),
      kind = libraryKind(ext);
    if (
      !title.includes(".") ||
      title.length > 255 ||
      !kind ||
      !r.body ||
      size <= 0
    )
      throw new Problem("请选择支持的图片、音频或视频");
    if (size > fileLimit[kind]) throw new Problem(fileHint[kind]);
    await throttle("library:" + owner, 60);
    if (
      folder &&
      !(await sql(
        "SELECT id FROM folders WHERE id=? AND (owner=? OR shared=1)",
        folder,
        owner,
      ).first())
    )
      throw new Problem("文件夹已删除或没有上传权限", 403);
    const id = crypto.randomUUID(),
      key = (kind === "video" ? "video/" : "library/") + id;
    try {
      await putMedia(db, runtime.BUCKET, key, r.body, ext);
      const head = await runtime.BUCKET.get(key, {
        range: { offset: 0, length: Math.min(size, 64) },
      });
      if (
        !head ||
        head.size !== size ||
        !validHeader(new Uint8Array(await head.arrayBuffer()), ext)
      )
        throw new Problem("文件内容与格式不符，请检查文件");
      // Standalone assets use the same folder, permissions and lifetime as generated media.
      const [inserted] = await db.batch([
        sql(
          "INSERT INTO jobs (id,owner,title,created,checked,status,model,folder,imageKey,audioKey,videoDeleted,archived) SELECT ?,?,?,?,?,'SUCCESS','upload',?,?,?,?,? WHERE ?='' OR EXISTS(SELECT 1 FROM folders WHERE id=? AND (owner=? OR shared=1))",
          id,
          owner,
          fileStamp(now),
          now,
          now,
          folder || null,
          kind === "image" ? key : null,
          kind === "audio" ? key : null,
          kind === "video" ? 0 : 1,
          kind === "video" ? now : null,
          folder,
          folder,
          owner,
        ),
        sql(
          "UPDATE objects SET expires=? WHERE key=? AND EXISTS(SELECT 1 FROM jobs WHERE id=?)",
          now + week,
          key,
          id,
        ),
      ]);
      if (!inserted.meta.changes)
        throw new Problem("文件夹已删除或没有上传权限", 409);
    } catch (e) {
      // Only uncommitted files expire early, including interrupted requests.
      await sql(
        "UPDATE objects SET expires=0 WHERE key=? AND NOT EXISTS(SELECT 1 FROM jobs WHERE id=?)",
        key,
        id,
      )
        .run()
        .catch(() => {});
      throw e;
    }
    return reply({ id });
  }
  if (op === "upload" || op === "stage" || op === "reuse") {
    if (!runtime.RUNNINGHUB_API_KEY) throw new Problem("尚未配置生成服务", 503);
    configuredOrigin();
    const kind = url.searchParams.get("kind") as Kind,
      ct = r.headers.get("content-type") || "";
    if (
      (kind !== "image" && kind !== "audio") ||
      (op === "upload" && !ct.startsWith("multipart/form-data; boundary=")) ||
      !r.body ||
      !size ||
      size > limits[kind] * 1048576 + 2048
    )
      throw new Problem("请检查文件格式和大小");
    await throttle("upload:" + owner, 40);
    const id = crypto.randomUUID();
    let a: Answer,
      source: string | null = null;
    if (op === "reuse") {
      source = str((await json()).id);
      const job = await sourceJob(source);
      const key = kind === "image" ? job?.imageKey : job?.audioKey;
      if (!key) throw new Problem("素材不可用，请从看板重新选择", 404);
      const item = await forGeneration(runtime.BUCKET, key, id);
      a = await upstream("media/upload/binary", item.stream, item.content);
    } else if (op === "stage") {
      const ext = str(url.searchParams.get("ext")).toLowerCase();
      if (!types[kind].includes(ext) || size > limits[kind] * 1048576)
        throw new Problem(uploadRequirement[kind]);
      const item = await stage(db, runtime.BUCKET, r.body, id, ext);
      a = await upstream("media/upload/binary", item.stream, item.content);
    } else a = await upstream("media/upload/binary", r.body, ct);
    const path = str(a.data?.fileName);
    if (
      Number(a.code) !== 0 ||
      !path ||
      !types[kind].includes(path.split(".").pop()!.toLowerCase())
    )
      throw new Problem("上传失败，请检查素材格式或稍后重试", 502);
    await sql(
      "INSERT INTO media(id,owner,kind,path,expires,source) VALUES (?,?,?,?,?,?)",
      id,
      owner,
      kind,
      path,
      now + 3600000,
      source,
    ).run();
    return reply({ id });
  }
  if (op === "run") {
    const b = await json();
    // Requests from older tabs did not have a workflow field.
    const workflow = b.workflow === undefined ? "general" : b.workflow;
    if (!isWorkflow(workflow)) throw new Problem("请选择有效的数字人工作流");
    const app = apps[workflow];
    let aspectRatio: AspectRatio | null = null;
    if (workflow === "sensenova") {
      const ratio =
        b.aspectRatio === undefined ? defaultAspectRatio : b.aspectRatio;
      if (!isAspectRatio(ratio))
        throw new Problem("请选择商汤版支持的画面比例");
      aspectRatio = ratio;
    }
    const id = str(b.id),
      prompt = workflow === "general" ? str(b.prompt) : "",
      // Older tabs may still send a previous instance selection.
      model = generationModel,
      title = fileStamp(now);
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Problem("请检查素材和任务名称");
    if (workflow === "general" && (!prompt || prompt.length > 2000))
      throw new Problem("通用版需要 1–2000 字的提示词");
    if (!runtime.RUNNINGHUB_API_KEY) throw new Problem("尚未配置生成服务", 503);
    const origin = configuredOrigin();
    const ticket = (kind: Kind | "original") =>
      sql(
        "SELECT path,source FROM media WHERE id=? AND owner=? AND kind=? AND expires>?",
        str(b[kind]),
        owner,
        kind,
        now,
      ).first<{ path: string; source: string | null }>();
    // 'fast' in the saved recipe is only the 1.1x audio option.
    const speedUpAudio = b.fast === true;
    const [photo, voice, original] = await Promise.all([
      ticket("image"),
      ticket("audio"),
      speedUpAudio ? ticket("original") : null,
    ]);
    if (!photo || !voice || (speedUpAudio && !original))
      throw new Problem("素材已过期，请重新上传");
    const image = photo.path,
      audio = voice.path;
    const raw = original || voice;
    const audioKey = "input/" + (speedUpAudio ? b.original : b.audio);
    if (
      (photo.source && !(await sourceJob(photo.source))?.imageKey) ||
      (raw.source && !(await sourceJob(raw.source))?.audioKey)
    )
      throw new Problem("原素材已过期或不可访问，请重新选择", 409);
    await throttle("run:" + owner, 12);
    const folder = str(b.folder),
      token = crypto.randomUUID();
    const make = sql(
      "INSERT OR IGNORE INTO jobs(id,owner,title,created,checked,status,model,workflow,aspectRatio,folder,callback,imageKey,audioKey) SELECT ?,?,?,?,?,'SUBMITTING',?,?,?,?,?,(SELECT key FROM objects WHERE key=?),(SELECT key FROM objects WHERE key=?) WHERE ?='' OR EXISTS(SELECT 1 FROM folders WHERE id=? AND (owner=? OR shared=1))",
      id,
      owner,
      title,
      now,
      now,
      model,
      workflow,
      aspectRatio,
      folder || null,
      token,
      "input/" + b.image,
      audioKey,
      folder,
      folder,
      owner,
    );
    const [ins] = await db.batch([
      make,
      sql(
        "INSERT OR IGNORE INTO recipes(id,prompt,fast,imageSource,audioSource,expires) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM jobs WHERE id=? AND callback=?)",
        id,
        prompt,
        speedUpAudio ? 1 : 0,
        photo.source,
        raw.source,
        now + week,
        id,
        token,
      ),
      sql(
        "UPDATE objects SET expires=? WHERE key IN (?,?) AND EXISTS(SELECT 1 FROM jobs WHERE id=? AND callback=?)",
        now + week,
        "input/" + b.image,
        audioKey,
        id,
        token,
      ),
    ]);
    if (
      !ins.meta.changes &&
      !(await sql(
        "SELECT id FROM jobs WHERE id=? AND owner=?",
        id,
        owner,
      ).first())
    )
      throw new Problem("文件夹已被删除，请重新选择", 409);
    if (ins.meta.changes) {
      const nodeInfoList = [
        { nodeId: app.image, fieldName: "image", fieldValue: image },
        { nodeId: app.audio, fieldName: "audio", fieldValue: audio },
      ];
      if (workflow === "general")
        nodeInfoList.push({
          nodeId: "105",
          fieldName: "text",
          fieldValue: prompt,
        });
      if (aspectRatio)
        nodeInfoList.push({
          nodeId: "11",
          fieldName: "aspect_ratio",
          fieldValue: aspectRatios[aspectRatio],
        });
      const payload = {
        nodeInfoList,
        instanceType: model,
        usePersonalQueue: false,
        webhookUrl: callbackURL(origin, id, token),
      };
      const key = runtime.RUNNINGHUB_API_KEY;
      const deadline = Date.now() + 110000;
      let submission = await submitTask(key, app.id, payload);
      if (submission.kind === "refused" && deadline - Date.now() > 10000) {
        logIssue(id, workflow + "-reconnecting-" + submission.diagnostic, now);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        // Only the process that inserted this row may retry, once, using the
        // original callback. An intervening receipt cancels the retry.
        const claim = await sql(
          `UPDATE jobs SET message='与 RunningHub 建立连接失败（HTTP 521），正在重连一次'
           WHERE id=? AND owner=? AND callback=? AND status='SUBMITTING'
           AND task IS NULL AND videoDeleted=0 AND cancelClaim IS NULL AND COALESCE(message,'')=''`,
          id,
          owner,
          token,
        ).run();
        const remaining = deadline - Date.now();
        if (claim.meta.changes && remaining > 0) {
          submission = await submitTask(key, app.id, payload, remaining);
          if (submission.kind === "refused") {
            submission.reason =
              "连接 RunningHub 失败（HTTP 521），自动重连一次仍未成功。请稍后再试，若反复出现，请将提交时间告知管理员。";
          }
          if (submission.kind === "received") {
            console.info(
              JSON.stringify({
                operation: "runninghub",
                category: workflow + "-reconnected",
                job: id.slice(0, 8),
                elapsedMs: Date.now() - now,
              }),
            );
          }
        }
      }
      if (submission.kind === "received") {
        // Commit the ID separately. Even if result processing fails the
        // poller can resume the job without issuing another paid request.
        let cancelRequested;
        try {
          cancelRequested = await recover(id, owner, submission.task);
          await save(id, submission.answer, submission.task, owner);
        } catch {
          logIssue(id, workflow + "-save-receipt", now);
          cancelRequested = await recover(id, owner, submission.task);
        }
        if (cancelRequested && !terminal(submission.answer.status || ""))
          await sendCancellation(id, owner);
      } else {
        const failed =
          submission.kind === "rejected" || submission.kind === "refused";
        const checked = Date.now();
        const saved = await persist(() =>
          sql(
            "UPDATE jobs SET status=?,message=?,checked=?,finished=?,cancelClaim=CASE WHEN ? THEN NULL ELSE cancelClaim END WHERE id=? AND owner=? AND task IS NULL AND status='SUBMITTING'",
            failed ? "FAILED" : "UNKNOWN",
            submission.reason,
            checked,
            failed ? checked : null,
            failed ? 1 : 0,
            id,
            owner,
          ).run(),
        );
        if (saved.meta.changes)
          logIssue(
            id,
            workflow + "-" + submission.kind + "-" + submission.diagnostic,
            now,
          );
      }
    }
    const receipt = await sql(
      "SELECT status,message,videoDeleted,cancelClaim IS NOT NULL AS cancelPending FROM jobs WHERE id=? AND owner=?",
      id,
      owner,
    ).first();
    return reply({ id, ...receipt });
  }
  if (op === "list") {
    const list = (
      await sql(
        "SELECT id,task,created,checked,status,callback,cancelClaim FROM jobs WHERE owner=? AND videoDeleted=0 AND status NOT IN ('SUCCESS','FAILED','CANCELED','ENDED') AND (task IS NOT NULL OR (status='SUBMITTING' AND created<?)) AND checked<? ORDER BY checked LIMIT 6",
        owner,
        now - 150000,
        now - 5500,
      ).all<Job & { callback: string | null; cancelClaim: number | null }>()
    ).results;
    let delayed = false;
    await Promise.all(
      list.map(async (j) => {
        if (!j.task) {
          const expired = await sql(
            "UPDATE jobs SET status='UNKNOWN',checked=?,message='提交过程被中断，未收到 RunningHub 任务号' WHERE id=? AND owner=? AND task IS NULL AND status='SUBMITTING'",
            now,
            j.id,
            owner,
          ).run();
          if (expired.meta.changes) logIssue(j.id, "interrupted", j.created);
          return;
        }
        if (j.cancelClaim === 0) {
          await sendCancellation(j.id, owner);
          return;
        }
        if (j.cancelClaim !== null) {
          // If the original connection vanished, resume status checks, not
          // a second cancel. The owner can retry after seeing the result.
          if (now - j.cancelClaim < 60000) return;
          await sql(
            "UPDATE jobs SET cancelClaim=NULL WHERE id=? AND owner=? AND cancelClaim=?",
            j.id,
            owner,
            j.cancelClaim,
          ).run();
        }
        const lock = await sql(
          "UPDATE jobs SET checked=?,status=CASE WHEN status='UNKNOWN' THEN 'CONFIRMING' ELSE status END WHERE owner=? AND id=? AND checked=? AND task=? AND status NOT IN ('SUCCESS','FAILED','CANCELED','ENDED') AND videoDeleted=0",
          now,
          owner,
          j.id,
          j.checked,
          j.task,
        ).run();
        if (!lock.meta.changes) return;
        try {
          await save(
            j.id,
            await queryTask(j.task, j.id, j.callback),
            j.task,
            owner,
          );
        } catch {
          delayed = true;
        }
      }),
    );
    const copies = (
      await sql(
        "SELECT id FROM jobs WHERE owner=? AND status='SUCCESS' AND archived IS NULL AND url IS NOT NULL AND checked>? AND (retry IS NULL OR retry<?) LIMIT 2",
        owner,
        now - day,
        now - 120000,
      ).all<{ id: string }>()
    ).results;
    await Promise.all(
      copies.map((x) =>
        archive(db, runtime.BUCKET, x.id).catch(() => {
          delayed = true;
        }),
      ),
    );
    const jobs = await visibleJobs();
    const saved = await sql(
      "SELECT data FROM layouts WHERE owner=?",
      owner,
    ).first<string>("data");
    const layout = cleanLayout(
      saved ? JSON.parse(saved) : { order: [], pins: [] },
      jobs,
    );
    const folders = (
      await sql(
        "SELECT id,name,parent,created,shared,owner=? AS mine FROM folders WHERE owner=? OR shared=1 ORDER BY mine DESC,created,id",
        owner,
        owner,
      ).all()
    ).results;
    return reply({ jobs, folders, delayed, layout, serverNow: Date.now() });
  }
  throw new Problem("请求无效", 404);
}
export async function POST(r: Request) {
  try {
    return await route(r);
  } catch (e) {
    return e instanceof Problem
      ? reply({ error: e.message }, e.code)
      : reply({ error: "服务暂时不可用，请稍后重试" }, 503);
  }
}
