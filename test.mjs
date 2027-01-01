// Offline contract checks. No network access, external credentials or real tasks.
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import ts from "typescript";
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(readFileSync("drizzle/0000_confused_zzzax.sql", "utf8"));
sqlite.exec(readFileSync("drizzle/0001_free_blackheart.sql", "utf8"));
sqlite.exec(readFileSync("drizzle/0002_pale_annihilus.sql", "utf8"));
sqlite.exec(readFileSync("drizzle/0003_asset_board.sql", "utf8"));
sqlite.exec(readFileSync("drizzle/0004_reedit.sql", "utf8"));
sqlite.exec(`
  INSERT INTO folders (id,owner,name,created,shared) VALUES ('old-folder','旧用户','旧目录',1,1);
  INSERT INTO jobs(id,owner,title,created,checked,status,model,folder) VALUES
  ('old-success','旧用户','旧任务',1000,89000,'SUCCESS','plus','old-folder'),
  ('old-failure','旧用户','旧任务',1000,3150,'FAILED','default','old-folder'),
  ('old-running','旧用户','旧任务',1000,9000,'RUNNING','plus','old-folder'),
  ('old-upload','旧用户','素材',1000,1000,'SUCCESS','upload','old-folder');
`);
sqlite.exec(readFileSync("drizzle/0005_folder_tree_runtime.sql", "utf8"));
sqlite.exec(readFileSync("drizzle/0006_avatar_workflows.sql", "utf8"));
sqlite.exec(readFileSync("drizzle/0007_avatar_aspect_ratio.sql", "utf8"));
// The numbered placeholders must leave a new deployment’s existing rows alone.
const beforeReserved = sqlite.prepare("SELECT * FROM jobs ORDER BY id").all();
for (const file of [
  "0008_checked_submissions",
  "0009_checked_connection_refusal",
  "0010_confirmed_cancellation",
]) {
  sqlite.exec(readFileSync("drizzle/" + file + ".sql", "utf8"));
}
assert.deepEqual(
  sqlite.prepare("SELECT * FROM jobs ORDER BY id").all(),
  beforeReserved,
);
sqlite.exec(readFileSync("drizzle/0011_task_controls.sql", "utf8"));
sqlite.exec(readFileSync("drizzle/0012_asset_names.sql", "utf8"));
assert.equal(
  sqlite.prepare("SELECT COUNT(aspectRatio) AS n FROM jobs").get().n,
  0,
);
assert.deepEqual(
  sqlite
    .prepare("SELECT workflow FROM jobs ORDER BY rowid")
    .all()
    .map((j) => j.workflow),
  ["general", "general", "general", null],
);
assert.deepEqual(
  sqlite
    .prepare("SELECT finished FROM jobs ORDER BY rowid")
    .all()
    .map((j) => j.finished),
  [89000, 3150, null, null],
);
assert.equal(
  sqlite.prepare("SELECT parent FROM folders WHERE id='old-folder'").get()
    .parent,
  "",
);
assert.equal(
  sqlite
    .prepare("SELECT COUNT(*) AS n FROM jobs WHERE folder='old-folder'")
    .get().n,
  4,
);
sqlite.exec(
  "DELETE FROM jobs WHERE owner='旧用户'; DELETE FROM folders WHERE owner='旧用户'",
);
console.log(
  "PASS upgrade preserves existing jobs, folders and backfills terminal times only",
);
const files = new Map();
const bucket = {
  async put(k, body, meta) {
    files.set(k, {
      ...meta,
      data: new Uint8Array(await new Response(body).arrayBuffer()),
    });
  },
  async get(k, opts) {
    const v = files.get(k);
    if (!v) return null;
    const part = opts?.range?.length
      ? v.data.slice(0, opts.range.length)
      : v.data;
    return {
      ...v,
      size: v.data.length,
      body: new Response(part).body,
      arrayBuffer: async () => part.buffer,
    };
  },
  async delete(keys) {
    keys.forEach((k) => files.delete(k));
  },
};
const db = {
  prepare(query) {
    return {
      bind(...args) {
        const stmt = sqlite.prepare(query);
        return {
          run: async () => ({ meta: stmt.run(...args) }),
          first: async (key) => {
            const row = stmt.get(...args);
            return key ? row?.[key] : row;
          },
          all: async () => ({ results: stmt.all(...args) }),
        };
      },
    };
  },
  batch: (stmts) => Promise.all(stmts.map((s) => s.run())),
};
const env = {
  DB: db,
  BUCKET: bucket,
  STAFF_NAMES: "测试甲,测试乙,测试丙,测试丁,测试戊",
  RUNNINGHUB_API_KEY: "fixture",
  RUNNINGHUB_CALLBACK_ORIGIN: "https://studio.example.com",
};
const posted = [];
let nextSubmit, nextQuery, reportedWebhook, reportedEvent;
const queries = [];
const cancelCalls = [];
let nextCancel;
let lookupCount = 0;
let expectedGeneralPrompt = "口播";
let rejectNext = false;
let tasks = 0,
  sentFiles = 0;
async function mock(url, opts) {
  assert.equal(opts.redirect, "manual");
  if (String(url) === "https://example.org/test.mp4")
    return new Response("video", { headers: { "content-type": "video/mp4" } });
  assert.equal(opts.headers.Authorization, "Bearer fixture");
  if (url === "https://www.runninghub.cn/task/openapi/cancel") {
    assert.equal(opts.method, "POST");
    const { apiKey, taskId } = JSON.parse(opts.body);
    assert.equal(apiKey, "fixture");
    assert.equal(typeof taskId, "string");
    cancelCalls.push(taskId);
    if (nextCancel) {
      const response = nextCancel;
      nextCancel = null;
      return response(taskId);
    }
    return Response.json({ code: 0, msg: "success", data: null });
  }
  if (url.endsWith("upload/binary")) {
    sentFiles++;
    const raw = await new Response(opts.body).text();
    const captured = raw.match(/filename="source\.(png|wav)"/);
    if (captured)
      assert.ok(raw.includes('Content-Disposition: form-data; name="file"'));
    return Response.json({
      code: 0,
      data: { fileName: "openapi/" + (captured ? "test." + captured[1] : raw) },
    });
  }
  if (url.endsWith("/getWebhookDetail")) {
    lookupCount++;
    const { apiKey, taskId } = JSON.parse(opts.body);
    assert.equal(apiKey, "fixture");
    return Response.json({
      code: 0,
      data: [
        {
          taskId,
          webhookUrl: reportedWebhook,
          eventData: reportedEvent,
          userApiKey: "fixture",
        },
      ],
    });
  }
  if (url.endsWith("/query")) {
    const queried = JSON.parse(opts.body).taskId;
    queries.push(queried);
    if (nextQuery) {
      const respond = nextQuery;
      nextQuery = null;
      return respond(queried);
    }
    return Response.json({
      taskId: queried,
      status: "SUCCESS",
      results: [{ url: "https://example.org/test.mp4", outputType: "mp4" }],
    });
  }
  const quick =
    url ===
    "https://www.runninghub.cn/openapi/v2/run/ai-app/2138223607594708994";
  const senseNova =
    url ===
    "https://www.runninghub.cn/openapi/v2/run/ai-app/2138595322401222658";
  if (!quick && !senseNova)
    assert.equal(
      url,
      "https://www.runninghub.cn/openapi/v2/run/ai-app/2138295760256065537",
    );
  const input = JSON.parse(opts.body);
  posted.push({ quick, senseNova, input });
  assert.match(
    input.webhookUrl,
    /^https:\/\/studio\.example\.com\/api\/studio\?op=callback&id=[a-f0-9-]+&token=[a-f0-9-]+$/,
  );
  assert.ok(!("retainSeconds" in input));
  if (senseNova) {
    assert.deepEqual(input.nodeInfoList, [
      { nodeId: "2", fieldName: "image", fieldValue: "openapi/test.png" },
      { nodeId: "4", fieldName: "audio", fieldValue: "openapi/test.wav" },
    ]);
  } else
    assert.deepEqual(
      input.nodeInfoList.map((v) => [v.nodeId, v.fieldName, v.fieldValue]),
      [
        ["36", "image", "openapi/test.png"],
        ["34", "audio", "openapi/test.wav"],
        ...(quick || !expectedGeneralPrompt
          ? []
          : [["107", "text", expectedGeneralPrompt]]),
      ],
    );
  assert.equal(input.usePersonalQueue, false);
  assert.equal(input.instanceType, "plus");
  if (nextSubmit) {
    const respond = nextSubmit;
    nextSubmit = null;
    return respond(input);
  }
  if (rejectNext) {
    rejectNext = false;
    return Response.json({ status: "FAILED", errorMessage: "测试拒绝提交" });
  }
  return Response.json({ taskId: String(++tasks), status: "RUNNING" });
}
function moduleFor(path) {
  const js = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports = {};
  new Function("exports", "require", "fetch", "FixedLengthStream", js)(
    exports,
    (k) =>
      k === "cloudflare:workers"
        ? { env }
        : moduleFor(
            k.endsWith("storage")
              ? "app/storage.ts"
              : k.endsWith("runninghub")
                ? "app/runninghub.ts"
                : "app/settings.ts",
          ),
    mock,
    class extends TransformStream {
      constructor() {
        super();
      }
    },
  );
  return exports;
}
const { callbackOrigin, callbackURL } = moduleFor("app/runninghub.ts");
assert.equal(
  callbackOrigin("https://studio.example.com/"),
  "https://studio.example.com",
);
for (const invalid of [
  undefined,
  "",
  "http://studio.example.com",
  "https://id@studio.example.com",
  "https://studio.example.com/extra",
  "https://studio.example.com?x=y",
  "https://studio.example.com/#anchor",
]) {
  assert.equal(callbackOrigin(invalid), null);
}
assert.equal(
  callbackURL("https://studio.example.com", "a&b", "c=d"),
  "https://studio.example.com/api/studio?op=callback&id=a%26b&token=c%3Dd",
);
console.log(
  "PASS configurable HTTPS callback origin, validation and URL encoding",
);
const { POST } = moduleFor("app/api/studio/route.ts");
const { GET } = moduleFor("app/api/download/route.ts");
const { arrange, moveTile, togglePin, elapsed, folderRows, visibleFolders } =
  moduleFor("app/board.ts");
const { boardKinds, week, fileStamp, canCancel, removeForMe } =
  moduleFor("app/settings.ts");
assert.equal(fileStamp(Date.parse("2026-12-31T16:00:01Z")), "0101_000001");
assert.equal(fileStamp(Date.parse("2026-12-31T07:03:29Z")), "1231_150329");
const activeFixture = {
  created: 2000,
  checked: 5000,
  status: "RUNNING",
  model: "plus",
  videoDeleted: 0,
  imageKey: "img",
  audioKey: "voice",
};
assert.equal(elapsed(activeFixture, 1000), "00:00");
assert.equal(elapsed(activeFixture, 83000), "01:21");
assert.equal(elapsed(activeFixture, 3619000), "01:00:17");
assert.equal(
  elapsed({ ...activeFixture, status: "FAILED", finished: 3055 }, 230000),
  "00:01",
);
assert.equal(elapsed({ ...activeFixture, status: "UNKNOWN" }, 12000), null);
assert.equal(elapsed({ ...activeFixture, status: "NO_RECORD" }, 12000), null);
assert.equal(elapsed({ ...activeFixture, model: "upload" }, 12000), null);
assert.deepEqual(boardKinds(activeFixture, 3000), ["video"]);
assert.deepEqual(boardKinds({ ...activeFixture, videoDeleted: 1 }, 3000), []);
assert.deepEqual(
  boardKinds({ ...activeFixture, videoDeleted: 1, model: "upload" }, 3000),
  ["image", "audio"],
);
assert.deepEqual(
  boardKinds(
    { ...activeFixture, videoDeleted: 1, model: "upload" },
    3000 + week,
  ),
  [],
);
console.log(
  "PASS board excludes generation inputs, preserves uploads and computes wall time",
);
const tiles = ["a", "b", "c", "d"].map((id) => ({ id }));
const sequence = (board) =>
  arrange(tiles, board)
    .map((x) => x.id)
    .join("");
const moved = moveTile(["a", "b", "c", "d"], [], "d", "b");
assert.equal(sequence(moved), "adbc");
const pinned = togglePin(moved, "c");
assert.equal(sequence(pinned), "cadb");
assert.equal(sequence(togglePin(pinned, "c")), "adbc");
assert.equal(
  arrange([{ id: "new" }, ...tiles], pinned)
    .map((x) => x.id)
    .join(""),
  "cnewadb",
);
assert.equal(sequence(moveTile(["c", "a", "d", "b"], ["c"], "c", "d")), "adcb");
console.log("PASS drag order, pin, unpin and placement of new items");
const rawCall = (op, data = {}, cookie = "") =>
  POST(
    new Request("https://example.com/api/studio?op=" + op, {
      method: "POST",
      headers: {
        "X-Studio": "1",
        "Content-Type":
          typeof data === "string"
            ? "multipart/form-data; boundary=test"
            : "application/json",
        "content-length": "100",
        cookie,
      },
      body: typeof data === "string" ? data : JSON.stringify(data),
    }),
  );
const call = (op, data = {}, cookie = "", status = 200) =>
  rawCall(op, data, cookie).then(async (r) => {
    const result = await r.json();
    assert.equal(r.status, status, JSON.stringify(result));
    return { ...result, cookie: r.headers.get("set-cookie")?.split(";")[0] };
  });
// Move the server clock without waiting or disturbing the other task fixtures.
{
  const realNow = Date.now,
    staff = env.STAFF_NAMES;
  const start = realNow(),
    day = 86400000;
  let now = start;
  Date.now = () => now;
  sqlite.exec("SAVEPOINT check_session_lifetime");
  try {
    const login = await rawCall("login", { name: "测试甲" });
    const header = login.headers.get("set-cookie");
    assert.match(header, /Max-Age=2592000(?:;|$)/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"])
      assert.ok(header.split("; ").includes(flag));
    const cookie = header.split(";")[0];
    const id = cookie.split("=")[1];
    const expiry = () =>
      sqlite.prepare("SELECT expires FROM sessions WHERE id=?").get(id)
        ?.expires;
    assert.equal(expiry(), start + 30 * day);

    // Existing 12-hour sessions are upgraded during their next valid visit.
    sqlite
      .prepare("UPDATE sessions SET expires=? WHERE id=?")
      .run(start + day / 2, id);
    now = start + day / 4;
    const resumed = await rawCall("session", {}, cookie);
    assert.equal((await resumed.json()).name, "测试甲");
    assert.equal(resumed.headers.get("set-cookie"), header);
    assert.equal(expiry(), now + 30 * day);
    now += 29 * day;
    assert.equal((await call("session", {}, cookie)).cookie, cookie);
    const deadline = now + 30 * day;
    assert.equal(expiry(), deadline);

    now += 2 * day;
    assert.equal((await call("list", {}, cookie)).cookie, undefined);
    assert.equal(expiry(), deadline);
    env.STAFF_NAMES = "测试乙";
    assert.equal((await call("session", {}, cookie)).name, "");
    await call("list", {}, cookie, 401);
    assert.equal(expiry(), deadline);
    env.STAFF_NAMES = staff;
    now = deadline;
    const expired = await call("session", {}, cookie);
    assert.equal(expired.name, "");
    assert.equal(expired.cookie, undefined);
    await call("list", {}, cookie, 401);
    const fresh = (await call("login", { name: "测试甲" })).cookie;
    const logout = await rawCall("logout", {}, fresh);
    assert.match(logout.headers.get("set-cookie"), /Max-Age=0(?:;|$)/);
    assert.equal((await call("session", {}, fresh)).name, "");
    await call("list", {}, fresh, 401);
  } finally {
    Date.now = realNow;
    env.STAFF_NAMES = staff;
    sqlite.exec(
      "ROLLBACK TO check_session_lifetime; RELEASE check_session_lifetime",
    );
  }
}
console.log(
  "PASS 30-day sliding sessions, legacy upgrade, idle polls, expiry, staff checks and logout",
);
await call("list", {}, "", 401);
await call("login", { name: "未授权" }, "", 403);
const a = (await call("login", { name: "测试甲" })).cookie,
  b = (await call("login", { name: "测试乙" })).cookie;
const image = (await call("upload&kind=image", "test.png", a)).id,
  audio = (await call("upload&kind=audio", "test.wav", a)).id;
const folder = (await call("create", { name: "第一期" }, a)).id;
await call("create", { name: "第一期" }, a, 409);
await call("rename", { folder, name: "第二期" }, b, 409);
await call("rename", { folder, name: "第二期" }, a);
const body = {
  folder,
  image,
  audio,
  id: crypto.randomUUID(),
  model: "plus",
  title: "测试",
  prompt: "口播",
};
await call("run", body, b, 400);
await Promise.all([
  call("run", body, a),
  call("run", body, a),
  call("run", { ...body, id: crypto.randomUUID() }, a),
]);
assert.equal(tasks, 2);
await call(
  "deleteAsset",
  { id: body.id, kind: "video", expectedStatus: "SUCCESS" },
  a,
  409,
);
assert.equal((await call("list", {}, b)).jobs.length, 0);
const token = sqlite
  .prepare("SELECT callback FROM jobs WHERE id=?")
  .get(body.id).callback;
const webhook = (code) =>
  POST(
    new Request(
      "https://example.com/api/studio?op=callback&id=" +
        body.id +
        "&token=" +
        code,
      { method: "POST" },
    ),
  );
assert.equal((await webhook("bad")).status, 404);
assert.equal((await webhook(token)).status, 200);
sqlite.exec("UPDATE jobs SET checked=0 WHERE status='RUNNING'");
const results = (await call("list", {}, a)).jobs;
assert.equal(results.length, 2);
assert.ok(
  results.every((j) => j.finished >= j.created && j.checked === j.finished),
);
const complete = results.find((j) => j.id === body.id);
assert.equal(
  elapsed(complete, Date.now()),
  elapsed(complete, Date.now() + 900000),
);
assert.equal((await webhook(token)).status, 404);
assert.equal(
  (await call("list", {}, a)).jobs.find((j) => j.id === body.id).finished,
  complete.finished,
);
assert.ok(
  results.every(
    (j) => j.status === "SUCCESS" && j.archived && j.folder === folder,
  ),
);
assert.equal(
  (
    await GET(
      new Request("https://example.com/api/download?id=" + body.id, {
        headers: { cookie: b },
      }),
    )
  ).status,
  403,
);
const view = () =>
  GET(
    new Request(
      "https://example.com/api/download?id=" + body.id + "&preview=1",
      { headers: { cookie: a } },
    ),
  );
assert.equal(await (await view()).text(), "video");
for (const suffix of ["", "&preview=1"]) {
  const direct = await GET(
    new Request("https://example.com/api/download?id=" + body.id + suffix, {
      headers: { cookie: a, "sec-fetch-mode": "navigate" },
    }),
  );
  assert.equal(direct.status, 403);
  assert.match(await direct.text(), /调色/);
}
assert.equal(complete.title, fileStamp(complete.created));
assert.equal(
  (await view()).headers.get("content-disposition"),
  `inline; filename="${complete.title}.mp4"; filename*=UTF-8''${complete.title}.mp4`,
);
assert.equal(files.size, 2);
await call("move", { id: body.id, folder: "" }, b, 404);
await call("remove", { folder }, b, 404);
const sharedView = () =>
  GET(
    new Request(
      "https://example.com/api/download?id=" + body.id + "&preview=1",
      { headers: { cookie: b } },
    ),
  );
const foreign = {
  ...body,
  id: crypto.randomUUID(),
  image: (await call("upload&kind=image", "test.png", b)).id,
  audio: (await call("upload&kind=audio", "test.wav", b)).id,
};
await call("run", foreign, b, 409);
await call("rename", { folder, name: "第二期", shared: true }, a);
const shared = await call("list", {}, b);
assert.equal(shared.folders[0].mine, 0);
assert.equal(shared.folders[0].shared, 1);
assert.equal(shared.jobs.length, 2);
assert.equal(shared.jobs[0].task, null);
assert.equal(await (await sharedView()).text(), "video");
const sharedOrder = {
  order: results.map((j) => j.id + "video").reverse(),
  pins: [body.id + "video"],
};
await call("arrange", sharedOrder, b);
assert.deepEqual((await call("list", {}, b)).layout, sharedOrder);
assert.deepEqual((await call("list", {}, a)).layout, { order: [], pins: [] });
await call("arrange", { order: ["missingvideo"], pins: [] }, a, 409);
await call("deleteAsset", { id: body.id, kind: "video" }, b, 404);
assert.equal((await sharedView()).status, 200);
await call("run", foreign, b);
assert.equal((await call("list", {}, a)).jobs.length, 3);
await call("move", { id: body.id, folder: "" }, b, 404);
await call("remove", { folder }, b, 404);
await call("rename", { folder, name: "第二期", shared: false }, a);
assert.equal((await sharedView()).status, 403);
const hidden = await call("list", {}, b);
assert.equal(hidden.folders.length, 0);
assert.deepEqual(hidden.layout, { order: [], pins: [] });
await call("arrange", sharedOrder, b, 409);
assert.equal(hidden.jobs.length, 1);
assert.equal(hidden.jobs[0].folder, null);
const pub = (await call("create", { name: "团队目录", shared: true }, b)).id;
await call("move", { id: body.id, folder: pub }, a);
assert.equal((await sharedView()).status, 200);
await call("remove", { folder: pub }, b);
assert.equal((await sharedView()).status, 403);
console.log(
  "PASS shared access, cross-account contribution, move, privacy changes and deletion",
);
assert.equal((await call("list", {}, a)).folders.length, 1);
await call("remove", { folder }, a);
assert.ok((await call("list", {}, a)).jobs.every((j) => j.folder === null));
const second = results.find((j) => j.id !== body.id).id;
for (const key of ["input/photo", "input/voice"]) {
  sqlite
    .prepare("INSERT INTO objects VALUES(?,?)")
    .run(key, Date.now() + 100000);
  await bucket.put(key, key, { httpMetadata: { contentType: "test" } });
}
sqlite.exec(
  "UPDATE jobs SET imageKey='input/photo',audioKey='input/voice' WHERE owner='测试甲'",
);
const readPart = async (id, kind) =>
  GET(
    new Request("https://example.com/api/download?id=" + id + "&kind=" + kind, {
      headers: { cookie: a },
    }),
  );
await call("deleteAsset", { id: body.id, kind: "image" }, a);
assert.equal((await readPart(body.id, "image")).status, 404);
assert.equal((await readPart(second, "image")).status, 200);
assert.ok(files.has("input/photo"));
await call("deleteAsset", { id: second, kind: "image" }, a);
assert.ok(!files.has("input/photo"));
await call("deleteAsset", { id: second, kind: "video" }, a);
assert.equal((await readPart(second, "video")).status, 404);
assert.ok(!files.has("video/" + second));
assert.equal((await readPart(second, "audio")).status, 200);
await call("deleteAsset", { id: second, kind: "audio" }, a);
assert.equal((await readPart(body.id, "audio")).status, 200);
assert.equal((await view()).status, 200);
assert.ok(!(await call("list", {}, a)).jobs.some((j) => j.id === second));
console.log(
  "PASS independent board order, private IDs, deletion rights, shared inputs, individual removal and direct-link revocation",
);
const lib = async (file, data, cookie, folder = "", code = 200) => {
  const reply = await POST(
    new Request("https://example.com/api/studio?op=library&folder=" + folder, {
      method: "POST",
      headers: {
        "x-studio": "1",
        "x-file-name": encodeURIComponent(file),
        "Content-Length": String(data.byteLength),
        cookie,
      },
      body: data,
    }),
  );
  const output = await reply.json();
  assert.equal(reply.status, code, JSON.stringify(output));
  return output.id;
};
const libraryFolder = (
  await call("create", { name: "可复用素材", shared: false }, a)
).id;
const png = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 32, 32, 32, 32, 32, 32,
]);
const wav = new TextEncoder().encode("RIFF1234WAVEfmt " + "a".repeat(80));
const movie = new TextEncoder().encode("0000ftypisom0012");
const initialTasks = tasks,
  initialFiles = sentFiles;
await lib("图.png", png, "", libraryFolder, 401);
await lib("图.png", png, b, libraryFolder, 403);
await lib("图.png", movie, a, libraryFolder, 400);
await lib("不可用.svg", png, a, libraryFolder, 400);
const imported = await lib("中文名素材.png", png, a, libraryFolder);
const voiceAsset = await lib("旁白.wav", wav, a, libraryFolder);
const clip = await lib("已完成.mp4", movie, a, libraryFolder);
assert.equal(tasks, initialTasks);
assert.equal(sentFiles, initialFiles);
const libraryJobs = (await call("list", {}, a)).jobs.filter(
  (x) => x.model === "upload",
);
assert.equal(libraryJobs.length, 3);
assert.ok(libraryJobs.every((x) => x.title === fileStamp(x.created)));
for (const [fileId, kind, ext] of [
  [imported, "image", "png"],
  [voiceAsset, "audio", "wav"],
  [clip, "video", "mp4"],
]) {
  const download = await GET(
    new Request(
      "https://example.com/api/download?id=" + fileId + "&kind=" + kind,
      { headers: { cookie: a } },
    ),
  );
  const filename = libraryJobs.find((x) => x.id === fileId).title + "." + ext;
  assert.equal(download.status, 200);
  assert.equal(
    download.headers.get("content-disposition"),
    `attachment; filename="${filename}"; filename*=UTF-8''${filename}`,
  );
}
console.log(
  "PASS Beijing-time names for new and historical items, preview and download with the correct extension",
);
assert.equal(libraryJobs.find((x) => x.id === imported).videoDeleted, 1);
assert.ok(
  libraryJobs.every((x) => x.folder === libraryFolder && x.workflow === null),
);
assert.equal((await readPart(imported, "video")).status, 404);
assert.equal((await readPart(imported, "audio")).status, 404);
assert.equal(
  (await readPart(clip, "video")).headers.get("content-type"),
  "video/mp4",
);
// Manual previews have no separate board entry, cannot be replaced by a
// viewer, and have exactly the same expiration and deletion as their video.
const jpeg = Uint8Array.from([
  255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 255, 217,
]);
const addPoster = async (id, cookie, bytes = jpeg) =>
  (
    await POST(
      new Request("https://example.com/api/studio?op=poster&id=" + id, {
        method: "POST",
        headers: {
          "x-studio": "1",
          "content-type": "image/jpeg",
          "content-length": String(bytes.length),
          cookie,
        },
        body: bytes,
      }),
    )
  ).status;
const getJob = async (id, cookie) =>
  (await call("list", {}, cookie)).jobs.find((j) => j.id === id);
const renameFile = async (id, kind, name, cookie, code = 200) =>
  call("renameAsset", { id, kind, name }, cookie, code);
const downloadedName = async (id, kind, cookie) => {
  const resp = await GET(
    new Request("https://example.com/api/download?id=" + id + "&kind=" + kind, {
      headers: { cookie },
    }),
  );
  assert.equal(resp.status, 200);
  const h = resp.headers.get("content-disposition");
  assert.match(h, /^attachment; filename="[^"]+"; filename\*=UTF-8''/);
  return decodeURIComponent(h.split("UTF-8''")[1]);
};
await renameFile(imported, "image", "冒名", "", 401);
await renameFile(imported, "image", "无权限", b, 404);
await renameFile(imported, "audio", "错误类型", a, 404);
for (const invalid of [
  "　",
  "..",
  "../出片",
  "名称\r\nx-test",
  "CON",
  "a:b",
  'x"y',
  "a".repeat(81),
  "\u202etxt",
  "x\ud800",
  ".mp4",
])
  await renameFile(imported, "image", invalid, a, 400);
const initialBytes = files.size;
for (const [id, kind, title, ext] of [
  [imported, "image", "主播 照片 01", "png"],
  [voiceAsset, "audio", "مقدمة v1.2", "wav"],
  [clip, "video", "口播 #3 (A) '50%' 🎙", "mp4"],
]) {
  const orig = await getJob(id, a);
  const saved = await renameFile(id, kind, "  " + title + "." + ext + "  ", a);
  assert.equal(saved.name, title);
  const updated = await getJob(id, a);
  assert.deepEqual(updated, { ...orig, title });
  assert.equal(await downloadedName(id, kind, a), title + "." + ext);
  await renameFile(id, kind, orig.defaultTitle, a);
  assert.deepEqual(await getJob(id, a), orig);
}
assert.equal(initialBytes, files.size);
assert.equal(initialTasks, tasks);
console.log(
  "PASS persisted image, audio and video names, safe Unicode downloads, extension handling, validation, default and private access",
);
assert.equal((await getJob(clip, a)).coverId, null);
assert.equal(await addPoster(clip, b), 409);
assert.equal(await addPoster(imported, a), 409);
assert.equal(await addPoster(clip, a, png), 400);
assert.equal(await addPoster(clip, a, new Uint8Array(96 * 1024 + 1)), 400);
assert.equal(await addPoster(clip, a), 200);
assert.equal(await addPoster(clip, a), 409);
assert.equal((await getJob(clip, a)).coverId, clip);
assert.equal(
  (await readPart(clip, "poster")).headers.get("content-type"),
  "image/jpeg",
);
assert.deepEqual(
  new Uint8Array(await (await readPart(clip, "poster")).arrayBuffer()),
  jpeg,
);
assert.equal(
  sqlite
    .prepare("SELECT expires FROM objects WHERE key=?")
    .get("poster/" + clip).expires,
  sqlite.prepare("SELECT expires FROM objects WHERE key=?").get("video/" + clip)
    .expires,
);
const seePoster = () =>
  GET(
    new Request(
      "https://example.com/api/download?id=" + clip + "&kind=poster",
      { headers: { cookie: b } },
    ),
  );
assert.equal((await seePoster()).status, 403);
assert.deepEqual(
  new Uint8Array(await (await readPart(imported, "image")).arrayBuffer()),
  png,
);
assert.equal(
  (await call("list", {}, b)).jobs.some((x) => x.id === imported),
  false,
);
await call("reuse&kind=image", { id: imported }, b, 404);
await call(
  "rename",
  { folder: libraryFolder, name: "可复用素材", shared: true },
  a,
);
const publicAudio = await lib("同事录音.wav", wav, b, libraryFolder);
assert.equal((await seePoster()).status, 200);
assert.equal((await getJob(clip, b)).coverId, clip);
await call("deleteAsset", { id: clip, kind: "video" }, b, 404);
await call("deleteAsset", { id: publicAudio, kind: "audio" }, a, 404);
assert.equal(
  (await call("list", {}, b)).jobs.filter((x) => x.model === "upload").length,
  4,
);
await call("reuse&kind=audio", { id: imported }, b, 404);
await call("reuse&kind=video", { id: clip }, b, 400);
const alreadyStored = files.size;
const usePhoto = await call("reuse&kind=image", { id: imported }, b);
const useVoice = await call("reuse&kind=audio", { id: voiceAsset }, b);
assert.equal(sentFiles, initialFiles + 2);
assert.equal(tasks, initialTasks);
const reusedId = crypto.randomUUID();
await call(
  "run",
  {
    ...body,
    id: reusedId,
    folder: libraryFolder,
    image: usePhoto.id,
    audio: useVoice.id,
  },
  b,
);
assert.equal(tasks, initialTasks + 1);
assert.equal(files.size, alreadyStored);
const reusedJob = (await call("list", {}, b)).jobs.find(
  (x) => x.id === reusedId,
);
assert.equal(reusedJob.imageKey, null);
assert.equal(reusedJob.audioKey, null);
const recipeOf = async (id, cookie) =>
  (await call("recipe", { id }, cookie)).recipe;
const publicRecipe = await recipeOf(reusedId, a);
assert.deepEqual(publicRecipe, {
  model: "plus",
  workflow: "general",
  aspectRatio: null,
  prompt: "口播",
  fast: false,
  image: {
    id: imported,
    title: libraryJobs.find((j) => j.id === imported).title,
  },
  audio: {
    id: voiceAsset,
    title: libraryJobs.find((j) => j.id === voiceAsset).title,
  },
});
await renameFile(voiceAsset, "audio", "共用的原音频", a);
assert.equal((await getJob(voiceAsset, b)).title, "共用的原音频");
assert.equal((await recipeOf(reusedId, b)).audio.title, "共用的原音频");
await renameFile(voiceAsset, "audio", "我用的版本", b);
assert.equal((await recipeOf(reusedId, b)).audio.title, "我用的版本");
assert.equal((await recipeOf(reusedId, a)).audio.title, "共用的原音频");
assert.equal(await downloadedName(voiceAsset, "audio", a), "共用的原音频.wav");
assert.equal(await downloadedName(voiceAsset, "audio", b), "我用的版本.wav");
await renameFile(voiceAsset, "audio", "新版共用", a);
assert.equal((await getJob(voiceAsset, b)).title, "我用的版本");
assert.equal((await getJob(voiceAsset, b)).defaultTitle, "新版共用");
await renameFile(voiceAsset, "audio", "新版共用", b);
await renameFile(voiceAsset, "audio", publicRecipe.audio.title, a);
assert.deepEqual(await recipeOf(reusedId, b), publicRecipe);
console.log(
  "PASS shared author names, per-viewer overrides, reset, re-edit and downloads",
);
await call("recipe", { id: clip }, a, 404);
const rawTicket = (await call("original", { id: voiceAsset }, b)).id;
await call("original", { id: imported }, b, 404);
const fastId = crypto.randomUUID();
await call(
  "run",
  {
    ...body,
    id: fastId,
    folder: "",
    image: usePhoto.id,
    audio: useVoice.id,
    fast: true,
    original: rawTicket,
  },
  b,
);
await call("recipe", { id: fastId }, a, 404);
assert.deepEqual(await recipeOf(fastId, b), { ...publicRecipe, fast: true });
await call(
  "run",
  {
    ...body,
    id: crypto.randomUUID(),
    folder: "",
    image: usePhoto.id,
    audio: useVoice.id,
    fast: true,
  },
  b,
  400,
);
// All workflows share the uploaded-media and 1.1x speed paths. The
// public request must never be able to specify another paid application.
const quickBody = {
  ...body,
  folder: libraryFolder,
  id: crypto.randomUUID(),
  image: usePhoto.id,
  audio: useVoice.id,
  workflow: "quick",
};
delete quickBody.prompt;
const beforeQuick = tasks;
const filesBeforeQuick = files.size;
for (const workflow of [
  "bad",
  "__proto__",
  "2138223607594708994",
  "2138595322401222658",
  ["sensenova"],
  null,
  {},
]) {
  await call("run", { ...quickBody, workflow, prompt: "口播" }, b, 400);
}
await call(
  "run",
  { ...quickBody, workflow: "general", prompt: "字".repeat(2001) },
  b,
  400,
);
assert.equal(tasks, beforeQuick);
await call("run", quickBody, b);
await call("run", quickBody, b);
assert.equal(tasks, beforeQuick + 1);
assert.equal(files.size, filesBeforeQuick);
assert.equal(posted.at(-1).quick, true);
assert.equal(posted.at(-1).input.instanceType, "plus");
assert.deepEqual(posted.at(-1).input.nodeInfoList, [
  { nodeId: "36", fieldName: "image", fieldValue: "openapi/test.png" },
  { nodeId: "34", fieldName: "audio", fieldValue: "openapi/test.wav" },
]);
assert.equal(
  (await call("list", {}, a)).jobs.find((j) => j.id === quickBody.id).workflow,
  "quick",
);
const quickRecipe = { ...publicRecipe, workflow: "quick", prompt: null };
assert.deepEqual(await recipeOf(quickBody.id, a), quickRecipe);
const q2 = {
  ...quickBody,
  folder: "",
  id: crypto.randomUUID(),
  model: "default",
  prompt: "忽略这个通用版草稿",
  aspectRatio: "3:4",
  fast: true,
  original: rawTicket,
};
await call("run", q2, b);
assert.equal(tasks, beforeQuick + 2);
assert.ok(posted.at(-1).quick);
assert.equal(posted.at(-1).input.instanceType, "plus");
assert.ok(!JSON.stringify(posted.at(-1).input).includes("通用版草稿"));
assert.deepEqual(await recipeOf(q2.id, b), {
  ...quickRecipe,
  model: "plus",
  fast: true,
});
assert.equal(
  sqlite.prepare("SELECT prompt FROM recipes WHERE id=?").get(q2.id).prompt,
  "",
);
const q3 = { ...quickBody, id: crypto.randomUUID(), model: "ultra" };
await call("run", q3, b);
assert.equal(posted.at(-1).input.instanceType, "plus");
assert.ok(posted.at(-1).quick);
const quickToken = sqlite
  .prepare("SELECT callback FROM jobs WHERE id=?")
  .get(quickBody.id).callback;
const qResult = await POST(
  new Request(
    "https://example.com/api/studio?op=callback&id=" +
      quickBody.id +
      "&token=" +
      quickToken,
    { method: "POST" },
  ),
);
assert.equal(qResult.status, 200);
const quickDone = (await call("list", {}, a)).jobs.find(
  (j) => j.id === quickBody.id,
);
assert.ok(
  quickDone.finished && quickDone.archived && quickDone.workflow === "quick",
);
assert.deepEqual(boardKinds(quickDone, Date.now()), ["video"]);
assert.equal(await (await readPart(quickBody.id, "video")).text(), "video");
assert.deepEqual(await recipeOf(quickBody.id, b), quickRecipe);
await call(
  "run",
  {
    ...quickBody,
    workflow: "general",
    aspectRatio: "21:9",
    prompt: "口播",
    id: crypto.randomUUID(),
  },
  b,
);
assert.equal(posted.at(-1).quick, false);
assert.deepEqual(posted.at(-1).input.nodeInfoList[2], {
  nodeId: "107",
  fieldName: "text",
  fieldValue: "口播",
});
const legacyTemplate =
  "保持与 <图片 1> 完全一致的构图和景别，没有任何剪辑、变焦或镜头移动，图中的博主在进行口播讲解，镜头全程固定不动，不切镜，一镜到底，One-take shot";
for (const [prompt, extra] of [
  [undefined, ""],
  ["  ", ""],
  [legacyTemplate, ""],
  [legacyTemplate + "\n微笑", "微笑"],
  ["  轻轻点头  ", "轻轻点头"],
]) {
  sqlite.exec("SAVEPOINT prompt_check");
  const id = crypto.randomUUID();
  expectedGeneralPrompt = extra;
  const checkpoint = posted.length;
  await call("run", { ...quickBody, workflow: "general", id, prompt }, b);
  assert.equal(posted.length, checkpoint + 1);
  const sent = posted.at(-1).input.nodeInfoList;
  assert.equal(sent.length, extra ? 3 : 2);
  assert.ok(!JSON.stringify(sent).includes(legacyTemplate));
  if (extra)
    assert.deepEqual(sent[2], {
      nodeId: "107",
      fieldName: "text",
      fieldValue: extra,
    });
  assert.equal((await recipeOf(id, b)).prompt, extra);
  sqlite
    .prepare("UPDATE recipes SET prompt=? WHERE id=?")
    .run(legacyTemplate + "\n" + extra, id);
  assert.equal((await recipeOf(id, b)).prompt, extra);
  sqlite.exec("ROLLBACK TO prompt_check; RELEASE prompt_check");
}
expectedGeneralPrompt = "口播";
console.log(
  "PASS optional 107.text, no default override, re-edit and old tab compatibility",
);
console.log(
  "PASS quick and general app routing, speed independence, forced 48G, secure validation, re-edit, shared viewing, callback and deduplication",
);
// The workflow owns 9:16. Older clients can still send obsolete ratio fields.
const c = (await call("login", { name: "测试丙" })).cookie;
const senseBody = {
  ...quickBody,
  workflow: "sensenova",
  id: crypto.randomUUID(),
  image: (await call("reuse&kind=image", { id: imported }, c)).id,
  audio: (await call("reuse&kind=audio", { id: voiceAsset }, c)).id,
};
const senseBefore = tasks;
const inputsBefore = files.size;
await call("run", senseBody, c);
await call("run", { ...senseBody, aspectRatio: "1:1" }, c);
assert.equal(tasks, senseBefore + 1);
assert.equal(posted.at(-1).senseNova, true);
assert.equal(posted.at(-1).input.nodeInfoList.length, 2);
const senseRecipe = {
  ...quickRecipe,
  workflow: "sensenova",
  aspectRatio: "9:16",
};
assert.deepEqual(await recipeOf(senseBody.id, b), senseRecipe);
const sourceVoice = (await call("original", { id: voiceAsset }, c)).id;
const legacyRatios = [
  "16:9",
  "1:1",
  "3:4",
  "21:9",
  "not-a-ratio",
  null,
  ["9:16"],
  {},
];
for (const aspectRatio of legacyRatios) {
  const fast = aspectRatio === "16:9";
  const model = fast ? "ultra" : aspectRatio === "1:1" ? "default" : "plus";
  const id = crypto.randomUUID();
  await call(
    "run",
    {
      ...senseBody,
      id,
      aspectRatio,
      model,
      fast,
      original: fast ? sourceVoice : undefined,
      prompt: "保留在通用版的草稿",
      folder: fast ? "" : libraryFolder,
    },
    c,
  );
  const sent = posted.at(-1);
  assert.ok(sent.senseNova);
  assert.equal(sent.input.nodeInfoList.length, 2);
  assert.equal(sent.input.instanceType, "plus");
  assert.ok(!JSON.stringify(sent.input).includes("草稿"));
  assert.equal(
    sqlite.prepare("SELECT prompt FROM recipes WHERE id=?").get(id).prompt,
    "",
  );
  const activeJob = (await call("list", {}, c)).jobs.find((j) => j.id === id);
  assert.equal(activeJob.workflow, "sensenova");
  assert.equal(activeJob.aspectRatio, "9:16");
  assert.equal(activeJob.status, "RUNNING");
  assert.deepEqual(boardKinds(activeJob, Date.now()), ["video"]);
  if (fast) await call("recipe", { id }, a, 404);
  assert.deepEqual(await recipeOf(id, fast ? c : a), {
    ...senseRecipe,
    model: "plus",
    fast,
  });
}
assert.equal(tasks, senseBefore + 1 + legacyRatios.length);
assert.equal(files.size, inputsBefore);
const senseToken = sqlite
  .prepare("SELECT callback FROM jobs WHERE id=?")
  .get(senseBody.id).callback;
const senseCallback = await POST(
  new Request(
    "https://example.com/api/studio?op=callback&id=" +
      senseBody.id +
      "&token=" +
      senseToken,
    { method: "POST" },
  ),
);
assert.equal(senseCallback.status, 200);
const senseDone = (await call("list", {}, a)).jobs.find(
  (j) => j.id === senseBody.id,
);
assert.ok(
  senseDone.finished &&
    senseDone.archived &&
    senseDone.workflow === "sensenova",
);
assert.equal(senseDone.aspectRatio, "9:16");
assert.equal(senseDone.coverId, imported);
assert.deepEqual(await recipeOf(senseDone.id, a), senseRecipe);
assert.equal(await (await readPart(senseDone.id, "video")).text(), "video");
console.log(
  "PASS SenseNova image/audio only, ignore obsolete ratios, 9:16 metadata, callback, speed, sharing and re-edit",
);
const keepOriginal = await POST(
  new Request("https://example.com/api/studio?op=original&ext=wav", {
    method: "POST",
    headers: {
      "x-studio": "1",
      "content-length": String(wav.length),
      cookie: a,
    },
    body: wav,
  }),
);
assert.equal(keepOriginal.status, 200);
const localRaw = (await keepOriginal.json()).id;
const directId = crypto.randomUUID();
await call(
  "run",
  { ...body, id: directId, folder: "", fast: true, original: localRaw },
  a,
);
assert.equal((await recipeOf(directId, a)).audio.id, directId);
assert.equal((await recipeOf(directId, a)).fast, true);
assert.deepEqual(
  new Uint8Array(await (await readPart(directId, "audio")).arrayBuffer()),
  wav,
);
const beforeRead = tasks;
await recipeOf(directId, a);
assert.equal(tasks, beforeRead);
sqlite.prepare("DELETE FROM recipes WHERE id=?").run(directId);
assert.equal((await recipeOf(directId, a)).prompt, null);
await call(
  "rename",
  { folder: libraryFolder, name: "可复用素材", shared: false },
  a,
);
assert.deepEqual(await recipeOf(reusedId, b), {
  model: "plus",
  workflow: "general",
  aspectRatio: null,
  prompt: "口播",
  fast: false,
  image: null,
  audio: null,
});
await call("recipe", { id: reusedId }, a, 404);
assert.equal((await seePoster()).status, 403);
assert.equal(await getJob(senseDone.id, b), undefined);
assert.equal((await getJob(senseDone.id, c)).coverId, null);
assert.equal((await getJob(quickDone.id, b)).coverId, null);
assert.equal((await recipeOf(fastId, b)).audio, null);
console.log(
  "PASS both original audio paths, speed setting, legacy fallback, shared and private re-edit without resubmission",
);
await call("reuse&kind=image", { id: imported }, b, 404);
assert.equal(
  (await call("list", {}, b)).jobs.find((x) => x.id === publicAudio).folder,
  null,
);
await call("deleteAsset", { id: clip, kind: "video" }, a);
assert.equal((await readPart(clip, "video")).status, 404);
assert.ok(!files.has("video/" + clip));
assert.ok(!files.has("poster/" + clip));
assert.equal((await readPart(clip, "poster")).status, 404);
assert.equal(await addPoster(clip, a), 409);
console.log(
  "PASS private and shared stills, uploader-only thumbnail storage, independent input permissions and poster cleanup",
);
sqlite
  .prepare("UPDATE jobs SET created=0,checked=0 WHERE id=?")
  .run(voiceAsset);
await call("reuse&kind=audio", { id: voiceAsset }, a, 404);
assert.equal((await readPart(voiceAsset, "audio")).status, 410);
console.log(
  "PASS manual upload without RunningHub, file signatures, shared reuse without extra copies, access changes, seven-day expiry",
);
// Exercise actual stage -> run -> re-edit -> run with a local R2 fixture.
async function stageFile(kind, ext, bytes) {
  const r = await POST(
    new Request(
      "https://example.com/api/studio?op=stage&kind=" + kind + "&ext=" + ext,
      {
        method: "POST",
        headers: {
          "x-studio": "1",
          "content-length": String(bytes.length),
          cookie: a,
        },
        body: bytes,
      },
    ),
  );
  assert.equal(r.status, 200);
  return (await r.json()).id;
}
const freshId = crypto.randomUUID();
const freshPhoto = await stageFile("image", "png", png);
const freshVoice = await stageFile("audio", "wav", wav);
const beforeNew = (await call("list", {}, a)).jobs;
await call(
  "run",
  { ...body, folder: "", id: freshId, image: freshPhoto, audio: freshVoice },
  a,
);
const withNew = await call("list", {}, a);
assert.equal(withNew.jobs.length, beforeNew.length + 1);
assert.ok(
  withNew.serverNow >= withNew.jobs.find((j) => j.id === freshId).created,
);
const one = withNew.jobs.find((j) => j.id === freshId);
assert.equal(one.imageKey, null);
assert.equal(one.audioKey, null);
assert.deepEqual(boardKinds(one, withNew.serverNow), ["video"]);
assert.equal(one.finished, null);
assert.equal(one.status, "RUNNING");
const savedOriginal = await recipeOf(freshId, a);
assert.equal(savedOriginal.image.id, freshId);
assert.equal(savedOriginal.audio.id, freshId);
const objectCount = files.size;
const nextId = crypto.randomUUID();
const args = {
  ...body,
  folder: "",
  id: nextId,
  image: (await call("reuse&kind=image", { id: savedOriginal.image.id }, a)).id,
  audio: (await call("reuse&kind=audio", { id: savedOriginal.audio.id }, a)).id,
};
await call("run", args, a);
assert.equal(files.size, objectCount);
assert.deepEqual(await recipeOf(nextId, a), savedOriginal);
const two = (await call("list", {}, a)).jobs.filter((j) =>
  [freshId, nextId].includes(j.id),
);
assert.deepEqual(
  two.flatMap((j) => boardKinds(j, Date.now())),
  ["video", "video"],
);
sqlite
  .prepare(
    "INSERT INTO layouts(owner,data) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET data=excluded.data",
  )
  .run(
    "测试甲",
    JSON.stringify({
      order: [
        freshId + "image",
        freshId + "video",
        nextId + "video",
        freshId + "audio",
      ],
      pins: [freshId + "image", freshId + "video"],
    }),
  );
assert.deepEqual((await call("list", {}, a)).layout, {
  order: [freshId + "video", nextId + "video"],
  pins: [freshId + "video"],
});
await call("arrange", { order: [freshId + "image"], pins: [] }, a, 409);
sqlite
  .prepare(
    "UPDATE jobs SET status='FAILED',finished=created+1050,checked=created+1050 WHERE id=?",
  )
  .run(freshId);
const shareOriginal = (
  await call("create", { name: "测试素材共享", shared: true }, a)
).id;
await call("move", { id: freshId, folder: shareOriginal }, a);
assert.equal((await recipeOf(freshId, b)).image.id, freshId);
await call("deleteAsset", { id: freshId, kind: "video" }, a);
await call("recipe", { id: freshId }, b, 404);
await call("remove", { folder: shareOriginal }, a);
assert.ok(!(await call("list", {}, a)).jobs.some((j) => j.id === freshId));
assert.deepEqual(await recipeOf(nextId, a), savedOriginal);
assert.equal((await readPart(freshId, "image")).status, 200);
rejectNext = true;
const failedId = crypto.randomUUID();
await call("run", { ...args, id: failedId }, a);
const failed = (await call("list", {}, a)).jobs.find((j) => j.id === failedId);
assert.equal(failed.status, "FAILED");
assert.ok(failed.finished >= failed.created);
assert.equal(elapsed(failed, Date.now() + 120000), elapsed(failed, Date.now()));
console.log(
  "PASS first generation and subsequent re-edits yield exactly one tile per job, with retrievable originals and clean pins",
);

// Exercise lost submission receipts without calling the paid API twice.
const d = (await call("login", { name: "测试丁" })).cookie;
const testRequest = {
  image: (await call("upload&kind=image", "test.png", d)).id,
  audio: (await call("upload&kind=audio", "test.wav", d)).id,
  workflow: "quick",
  title: "提交核对.wav",
};
const dbJob = (id) => sqlite.prepare("SELECT * FROM jobs WHERE id=?").get(id);
const tryOnce = async (respond, extra = {}) => {
  const before = posted.length;
  nextSubmit = respond;
  const request = { ...testRequest, id: crypto.randomUUID(), ...extra };
  const response = await call("run", request, d);
  assert.equal(posted.length, before + 1);
  const saved = dbJob(request.id);
  assert.equal(saved.model, "plus");
  assert.equal(response.status, saved.status);
  assert.equal(response.message, saved.message);
  assert.ok(!JSON.stringify(response).includes("fixture"));
  return { ...saved, request, callbackURL: posted.at(-1).input.webhookUrl };
};
const notifyJob = (url, data) =>
  POST(
    new Request(url, {
      method: "POST",
      body: typeof data === "string" ? data : JSON.stringify(data),
    }),
  );
const offline = await tryOnce(() => {
  throw new TypeError("fixture: network error");
});
assert.equal(offline.status, "UNKNOWN");
assert.match(offline.message, /连接中断/);
assert.equal(offline.task, null);
const countAfterLoss = posted.length;
await call("run", offline.request, d);
await call("list", {}, d);
assert.equal(posted.length, countAfterLoss);
const badCallback = await notifyJob(
  offline.callbackURL.replace(/token=.*/, "token=wrong"),
  { taskId: "300" },
);
assert.equal(badCallback.status, 404);
assert.equal(
  (
    await notifyJob(offline.callbackURL, {
      taskId: "300",
      eventData: { taskId: "301" },
    })
  ).status,
  409,
);
assert.equal((await notifyJob(offline.callbackURL, {})).status, 503);
assert.equal(dbJob(offline.id).task, null);
const callbackId = "2138612345678901234";
nextQuery = () => new Response("proxy unavailable", { status: 502 });
const partial = await notifyJob(
  offline.callbackURL,
  '{"event":"TASK_END","eventData":{"taskId":' +
    callbackId +
    ',"status":"SUCCESS","results":[{"url":"https://untrusted.invalid/output.mp4"}]}}',
);
assert.equal(partial.status, 502);
assert.equal(dbJob(offline.id).task, callbackId);
assert.equal(dbJob(offline.id).status, "CONFIRMING");
assert.equal(dbJob(offline.id).url, null);
assert.equal(
  (await notifyJob(offline.callbackURL, { taskId: "302" })).status,
  409,
);
sqlite.prepare("UPDATE jobs SET checked=0 WHERE id=?").run(offline.id);
const caughtUp = (await call("list", {}, d)).jobs.find(
  (j) => j.id === offline.id,
);
assert.equal(queries.at(-1), callbackId);
assert.ok(
  caughtUp.archived && caughtUp.finished && caughtUp.status === "SUCCESS",
);
assert.equal(posted.length, countAfterLoss);
assert.equal(
  (await notifyJob(offline.callbackURL, { taskId: callbackId })).status,
  404,
);

const elapsedTimeout = await tryOnce(() => {
  throw new DOMException("fixture", "TimeoutError");
});
assert.match(elapsedTimeout.message, /超时/);
const noJson = await tryOnce(
  () => new Response("<html>fixture</html>", { status: 504 }),
);
assert.equal(noJson.status, "UNKNOWN");
assert.match(noJson.message, /504/);
assert.match(noJson.message, /超时/);
const refusedWithZero = await tryOnce(() =>
  Response.json({ status: "FAILED", taskId: "0", errorCode: "812" }),
);
assert.equal(refusedWithZero.status, "FAILED");
assert.match(refusedWithZero.message, /余额/);
assert.equal(refusedWithZero.task, null);
const throttled = await tryOnce(
  () => Response.json({ code: 421, msg: "TASK_QUEUE_MAXED" }, { status: 429 }),
  { workflow: "general", model: "ultra", prompt: "口播" },
);
assert.equal(throttled.status, "FAILED");
assert.match(throttled.message, /并发/);
assert.match(throttled.message, /421/);
assert.match(throttled.message, /429/);
assert.ok(throttled.finished && !throttled.task);
const rejected = await tryOnce(() =>
  Response.json(
    { errorMessage: "不支持，fixture https://invalid.test/token?id=fixture" },
    { status: 403 },
  ),
);
assert.equal(rejected.status, "FAILED");
assert.match(rejected.message, /403/);
assert.ok(!rejected.message.includes("invalid.test"));
const malformed = await tryOnce(() => new Response("not-json"));
assert.equal(malformed.status, "UNKNOWN");
const awaiting = await tryOnce(() =>
  Response.json({ code: 813, msg: "任务已排队" }),
);
assert.equal(awaiting.status, "UNKNOWN");
const issued = await tryOnce(
  () => new Response('{"taskId":2138612345678901266}', { status: 503 }),
);
assert.equal(issued.status, "CONFIRMING");
assert.equal(issued.task, "2138612345678901266");
const noOutput = await tryOnce(() =>
  Response.json({
    status: "SUCCESS",
    taskId: "",
    data: { taskId: "2138612345678901267" },
    results: [],
  }),
);
assert.equal(noOutput.status, "CONFIRMING");
assert.equal(noOutput.task, "2138612345678901267");
nextQuery = () => Response.json({ status: "FAILED", errorCode: "1003" });
assert.equal(
  (await notifyJob(noOutput.callbackURL, { taskId: noOutput.task })).status,
  502,
);
assert.equal(dbJob(noOutput.id).status, "CONFIRMING");
assert.equal(
  (await notifyJob(noOutput.callbackURL, { taskId: noOutput.task })).status,
  200,
);
assert.ok(dbJob(noOutput.id).archived);

const beforeEarlyCallback = posted.length;
const early = await tryOnce(async (input) => {
  const res = await notifyJob(input.webhookUrl, {
    eventData: JSON.stringify({ taskId: "789" }),
  });
  assert.equal(res.status, 200);
  throw new TypeError("lost after callback");
});
assert.ok(early.status === "SUCCESS" && early.archived && early.task === "789");
assert.equal(posted.length, beforeEarlyCallback + 1);
const countBeforeVerification = posted.length;
const lookup = { id: noJson.id, task: "2138612345678901342" };
await call("reconcile", lookup, a, 409);
await call("reconcile", { ...lookup, task: "bad" }, d, 400);
assert.equal(lookupCount, 0);
reportedWebhook = elapsedTimeout.callbackURL;
await call("reconcile", lookup, d, 409);
reportedWebhook = noJson.callbackURL.replace(/token=.*/, "token=wrong");
await call("reconcile", lookup, d, 409);
assert.equal(dbJob(noJson.id).task, null);
reportedWebhook = noJson.callbackURL;
sqlite.prepare("UPDATE jobs SET status='NO_RECORD' WHERE id=?").run(noJson.id);
await call("reconcile", lookup, d);
assert.equal(dbJob(noJson.id).task, lookup.task);
assert.ok(dbJob(noJson.id).archived);
assert.equal(posted.length, countBeforeVerification);
sqlite
  .prepare(
    "UPDATE jobs SET status='SUBMITTING',created=created-165000,checked=checked-165000 WHERE id=?",
  )
  .run(malformed.id);
const stale = (await call("list", {}, d)).jobs.find(
  (j) => j.id === malformed.id,
);
assert.equal(stale.status, "UNKNOWN");
assert.match(stale.message, /中断/);
assert.equal(posted.length, countBeforeVerification);
console.log(
  "PASS dropped/late receipts, independent callback verification, 19-digit IDs, stale submissions, safe reconciliation, 48G-only generation and no paid replay",
);

// A refused connection is the only retryable submit. Each scenario below
// counts HTTP calls as well as persisted tasks to catch unintended replays.
const e = (await call("login", { name: "测试戊" })).cookie;
const retryBody = {
  image: (await call("upload&kind=image", "test.png", e)).id,
  audio: (await call("upload&kind=audio", "test.wav", e)).id,
  prompt: "口播",
  title: "重连.mp3",
  workflow: "general",
};
const gateway521 = () =>
  new Response("error code: 521", {
    status: 521,
    headers: { server: "cloudflare", "cf-ray": "fixture" },
  });
const sendFixture = async (respond, expectedAttempts = 1, overrides = {}) => {
  const id = crypto.randomUUID();
  const count = posted.length;
  nextSubmit = respond;
  const res = await call("run", { ...retryBody, ...overrides, id }, e);
  assert.equal(posted.length - count, expectedAttempts);
  assert.equal(dbJob(id).status, res.status);
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) n FROM jobs WHERE id=?").get(id).n,
    1,
  );
  if (expectedAttempts === 2) assert.deepEqual(posted.at(-1), posted.at(-2));
  return dbJob(id);
};
const connected = await sendFixture(() => {
  nextSubmit = () =>
    Response.json({ taskId: "1234567890123456789", status: "RUNNING" });
  return gateway521();
}, 2);
assert.equal(connected.task, "1234567890123456789");
assert.equal(connected.status, "RUNNING");
assert.equal(connected.message, "");
const attemptsAfterConnect = posted.length;
await call("run", { ...retryBody, id: connected.id }, e);
assert.equal(posted.length, attemptsAfterConnect);
const refusedTwice = await sendFixture(
  () => {
    nextSubmit = gateway521;
    return new Response("", {
      status: 521,
      headers: { "cf-error-type": "52x", "cf-error-origin": "origin" },
    });
  },
  2,
  { workflow: "sensenova" },
);
assert.match(refusedTwice.message, /521/);
assert.match(refusedTwice.message, /重连一次/);
assert.equal(refusedTwice.status, "FAILED");
assert.ok(!refusedTwice.task && refusedTwice.finished);
const lateDuringReconnect = await sendFixture(async (input) => {
  const got = await notifyJob(input.webhookUrl, { taskId: "93210" });
  assert.equal(got.status, 200);
  return gateway521();
});
assert.equal(lateDuringReconnect.status, "SUCCESS");
assert.equal(lateDuringReconnect.task, "93210");
const receiptInstead = await sendFixture(() =>
  Response.json(
    { taskId: "54321", status: "RUNNING" },
    {
      status: 521,
      headers: { "cf-error-type": "52x", "cf-error-origin": "origin" },
    },
  ),
);
assert.equal(receiptInstead.task, "54321");
assert.equal(receiptInstead.status, "CONFIRMING");
const opaque521 = await sendFixture(
  () => new Response("unknown response", { status: 521 }),
);
assert.equal(opaque521.status, "UNKNOWN");
assert.match(opaque521.message, /拒绝.*521/);
const structured521 = await sendFixture(() =>
  Response.json(
    { data: { status: "PENDING" } },
    {
      status: 521,
      headers: { "cf-error-type": "52x", "cf-error-origin": "origin" },
    },
  ),
);
assert.equal(structured521.status, "UNKNOWN");
for (const status of [502, 504, 522, 524]) {
  const timed = await sendFixture(
    () =>
      new Response("error code: " + status, {
        status,
        headers: { "cf-error-type": "52x", "cf-error-origin": "origin" },
      }),
  );
  assert.equal(timed.status, "UNKNOWN");
}
const noThird = await sendFixture(
  () => {
    nextSubmit = () => new Response("gateway timeout", { status: 504 });
    return gateway521();
  },
  2,
  { workflow: "quick" },
);
assert.equal(noThird.status, "UNKNOWN");
assert.match(noThird.message, /504/);
// A real cancellation produced blank status, query error 1004, and an 807
// terminal event in the provider's callback history, not a normal FAILED.
const lostQuery = (taskId) =>
  Response.json({
    taskId,
    errorCode: "1004",
    status: "",
    errorMessage: "Task not found",
  });
const taskEvent = {
  taskId: connected.task,
  status: "",
  errorCode: "807",
  errorMessage: "APIKEY_TASK_NOT_FOUND",
};
const urlOf = (row) =>
  "https://studio.example.com/api/studio?op=callback&id=" +
  row.id +
  "&token=" +
  row.callback;
reportedWebhook = urlOf(connected);
nextQuery = lostQuery;
assert.equal((await notifyJob(reportedWebhook, taskEvent)).status, 502);
assert.equal(dbJob(connected.id).status, "RUNNING");
reportedEvent = JSON.stringify({ ...taskEvent, taskId: "9999999" });
nextQuery = lostQuery;
assert.equal((await notifyJob(reportedWebhook, taskEvent)).status, 502);
assert.equal(dbJob(connected.id).status, "RUNNING");
reportedEvent = JSON.stringify(taskEvent);
reportedWebhook = urlOf(receiptInstead);
nextQuery = lostQuery;
assert.equal((await notifyJob(urlOf(connected), taskEvent)).status, 502);
assert.equal(dbJob(connected.id).status, "RUNNING");
reportedWebhook = urlOf(connected);
nextQuery = lostQuery;
assert.equal((await notifyJob(reportedWebhook, taskEvent)).status, 200);
const stopped = dbJob(connected.id);
assert.equal(stopped.status, "ENDED");
assert.match(stopped.message, /807/);
assert.ok(stopped.finished && !stopped.url && !stopped.archived);
assert.equal(
  elapsed(stopped, Date.now() + 300000),
  elapsed(stopped, Date.now()),
);
sqlite.prepare("UPDATE jobs SET checked=0 WHERE id=?").run(receiptInstead.id);
nextQuery = (taskId) => Response.json({ taskId, status: "CANCELLED" });
const canceled = await getJob(receiptInstead.id, e);
assert.equal(canceled.status, "CANCELED");
assert.ok(canceled.finished);
sqlite
  .prepare("UPDATE jobs SET checked=0 WHERE id IN (?,?)")
  .run(receiptInstead.id, connected.id);
const beforeStop = queries.length;
await call("list", {}, e);
assert.ok(
  !queries
    .slice(beforeStop)
    .some((id) => [connected.task, receiptInstead.task].includes(id)),
);
assert.equal(dbJob(connected.id).finished, stopped.finished);
await call("deleteAsset", { id: receiptInstead.id, kind: "video" }, e);
assert.equal(await getJob(receiptInstead.id, e), undefined);
reportedEvent = undefined;
console.log(
  "PASS explicit cancellation, matched 807 plus 1004, stalled callback recovery, frozen timing, no false stop on 1004 alone",
);
console.log(
  "PASS at most one reconnect on verified Cloudflare 521 only; no replay after timeout, ambiguous response, receipt or callback",
);

const root = (await call("create", { name: "产品线", shared: false }, a)).id;
const peer = (await call("create", { name: "另一条线", shared: true }, a)).id;
const child = (
  await call("create", { parent: root, name: "海外", shared: true }, a)
).id;
const leaf = (
  await call("create", { parent: child, name: "口播", shared: true }, a)
).id;
const other = (
  await call("create", { parent: peer, name: "海外", shared: false }, a)
).id;
const sibling = (await call("create", { parent: root, name: "国内" }, a)).id;
const branches = new Set([root, peer, child, leaf, other, sibling]);
// The in-memory API can create siblings in the same millisecond. Give the
// test records distinct times so the random UUID tie-breaker does not reorder them.
sqlite.exec("UPDATE folders SET created=rowid");
const visibleTree = async (cookie) =>
  folderRows(
    (await call("list", {}, cookie)).folders.filter((f) => branches.has(f.id)),
  );
let tree = await visibleTree(a);
assert.deepEqual(
  tree.map((f) => f.id),
  [root, child, leaf, sibling, peer, other],
);
assert.deepEqual(
  tree.map((f) => f.depth),
  [0, 1, 2, 1, 0, 1],
);
assert.deepEqual(
  tree.map((f) => f.descendants),
  [3, 1, 0, 0, 1, 0],
);
assert.deepEqual(
  tree.map((f) => f.shared),
  [0, 0, 0, 0, 1, 1],
);
assert.equal(tree[2].path, "产品线 / 海外 / 口播");
assert.deepEqual(
  visibleFolders(tree, new Set([root]), "").map((f) => f.id),
  [root, peer, other],
);
assert.deepEqual(
  visibleFolders(tree, new Set([root]), "口播").map((f) => f.id),
  [root, child, leaf],
);
assert.deepEqual(
  (await visibleTree(b)).map((f) => f.id),
  [peer, other],
);
await call("create", { parent: root, name: "海外" }, a, 409);
await call("create", { parent: root, name: "越权" }, b, 409);
await call("create", { parent: "does-not-exist", name: "测试" }, a, 409);
await call(
  "rename",
  { folder: child, name: "国际", shared: true, parent: peer },
  a,
);
assert.equal((await visibleTree(a))[2].path, "产品线 / 国际 / 口播");
assert.equal((await visibleTree(a))[1].shared, 0);
await call("rename", { folder: root, name: "另一条线", shared: true }, a, 409);
assert.deepEqual(
  (await visibleTree(b)).map((f) => f.id),
  [peer, other],
);
await call("move", { id: body.id, folder: leaf }, a);
await call("move", { id: failedId, folder: leaf }, a);
await call("deleteAsset", { id: failedId, kind: "video" }, b, 404);
assert.equal((await sharedView()).status, 403);
await lib("拒绝.png", png, b, leaf, 403);
await call("rename", { folder: root, name: "产品线", shared: true }, a);
assert.ok((await visibleTree(b)).every((f) => f.shared && !f.mine));
assert.equal((await visibleTree(b)).length, 6);
await call("create", { parent: child, name: "无管理权限" }, b, 409);
await call("rename", { folder: leaf, name: "口播", shared: false }, a);
assert.equal((await getJob(failedId, b)).mine, 0);
await call("deleteAsset", { id: failedId, kind: "image" }, b, 404);
await call("deleteAsset", { id: body.id, kind: "video" }, b, 404);
await call("deleteAsset", { id: failedId, kind: "video" }, b);
assert.equal(await getJob(failedId, a), undefined);
assert.equal(await getJob(failedId, b), undefined);
assert.ok(dbJob(failedId).videoDeleted);
assert.equal((await readPart(freshId, "image")).status, 200);
assert.deepEqual(await recipeOf(nextId, a), savedOriginal);
await call("deleteAsset", { id: failedId, kind: "video" }, b, 404);
await call("move", { id: refusedWithZero.id, folder: leaf }, d);
await call("deleteAsset", { id: refusedWithZero.id, kind: "video" }, a);
assert.equal(await getJob(refusedWithZero.id, d), undefined);
await call("move", { id: elapsedTimeout.id, folder: leaf }, d);
await call("deleteAsset", { id: elapsedTimeout.id, kind: "video" }, a, 404);
console.log(
  "PASS public subfolder failure cleanup by a colleague, protecting private jobs, unresolved receipts, originals and successful results",
);
assert.equal((await sharedView()).status, 200);
await call("remove", { folder: child, descendants: 1 }, b, 404);
const contribution = await lib("团队文件.png", png, b, leaf);
assert.ok((await call("list", {}, a)).jobs.some((j) => j.id === contribution));
await call("rename", { folder: root, name: "产品线", shared: false }, a);
assert.equal((await sharedView()).status, 403);
assert.deepEqual(
  (await visibleTree(b)).map((f) => f.id),
  [peer, other],
);
assert.equal(
  (await call("list", {}, b)).jobs.find((j) => j.id === contribution).folder,
  null,
);
await call("move", { id: nextId, folder: leaf }, a);
await call("remove", { folder: root, descendants: 1 }, a, 409);
assert.equal((await visibleTree(a)).length, 6);
assert.equal(
  (await call("list", {}, a)).jobs.find((j) => j.id === nextId).folder,
  leaf,
);
await call("remove", { folder: child, descendants: 1 }, a);
assert.deepEqual(
  (await visibleTree(a)).map((f) => f.id),
  [root, sibling, peer, other],
);
assert.ok(
  (await call("list", {}, a)).jobs
    .filter((j) => [body.id, nextId].includes(j.id))
    .every((j) => j.folder === null),
);
await call("remove", { folder: root, descendants: 1 }, a);
await call("remove", { folder: peer, descendants: 1 }, a);
assert.equal((await visibleTree(a)).length, 0);
assert.equal((await view()).status, 200);
console.log(
  "PASS nested folders, same names under separate parents, collapse, search, visibility, concurrent changes, inherited access and non-destructive subtree deletion",
);

// Independent owners and a two-level shared folder. Use only the fake transport.
env.STAFF_NAMES += ",测试己,测试庚";
const ownerSession = (await call("login", { name: "测试己" })).cookie;
const colleague = (await call("login", { name: "测试庚" })).cookie;
const topLevel = (
  await call("create", { name: "用户任务", shared: true }, ownerSession)
).id;
const subFolder = (
  await call("create", { name: "测试子目录", parent: topLevel }, ownerSession)
).id;
let fakeNo = 0;
function createTestTask(status, shared = true) {
  const id = crypto.randomUUID();
  const task = ["SUBMITTING", "UNKNOWN", "NO_RECORD"].includes(status)
    ? null
    : String(8990000000000000000n + BigInt(++fakeNo));
  const now = Date.now();
  sqlite
    .prepare(
      `INSERT INTO jobs(id,owner,title,created,checked,task,status,model,workflow,folder,callback)
    VALUES(?, '测试己','old-input-name',?,?,?,?,'plus','general',?,?)`,
    )
    .run(
      id,
      now - 2000,
      now,
      task,
      status,
      shared ? subFolder : null,
      crypto.randomUUID(),
    );
  return dbJob(id);
}
const cancel = (job, cookie = ownerSession, code = 200) =>
  call("cancel", { id: job.id, task: "12345" }, cookie, code);
const del = (job, cookie = ownerSession, onlyMine = false, code = 200) =>
  call("deleteAsset", { id: job.id, kind: "video", onlyMine }, cookie, code);
const stageRun = createTestTask("RUNNING");
assert.equal(
  (await getJob(stageRun.id, ownerSession)).title,
  fileStamp(stageRun.created),
);
assert.ok(canCancel(await getJob(stageRun.id, ownerSession)));
assert.ok(!canCancel(await getJob(stageRun.id, colleague)));
await renameFile(stageRun.id, "video", "正在生成的作品 v2", ownerSession);
assert.equal((await getJob(stageRun.id, colleague)).title, "正在生成的作品 v2");
await cancel(stageRun, "", 401);
await cancel(stageRun, colleague, 404);
const noCallback = createTestTask("UNKNOWN");
sqlite.prepare("UPDATE jobs SET callback=NULL WHERE id=?").run(noCallback.id);
assert.ok(!canCancel(await getJob(noCallback.id, ownerSession)));
await cancel(noCallback, ownerSession, 409);
await cancel(createTestTask("ENDED"), ownerSession, 409);
await cancel({ id: voiceAsset }, a, 404);
assert.equal(cancelCalls.length, 0);
let simultaneous;
nextCancel = async () => {
  simultaneous = await cancel(stageRun, ownerSession, 202);
  return Response.json({ code: 0, msg: "success", data: null });
};
assert.equal((await cancel(stageRun)).status, "CANCELED");
assert.ok(simultaneous.message);
assert.deepEqual(cancelCalls, [stageRun.task]);
assert.equal((await cancel(stageRun)).status, "CANCELED");
assert.equal(cancelCalls.length, 1);
assert.equal(
  (await getJob(stageRun.id, ownerSession)).title,
  "正在生成的作品 v2",
);
assert.equal((await getJob(stageRun.id, ownerSession)).status, "CANCELED");
const stoppedAt = dbJob(stageRun.id).finished;
assert.ok(stoppedAt);
nextQuery = (taskId) => Response.json({ taskId, status: "RUNNING" });
await notifyJob(urlOf(stageRun), { taskId: stageRun.task });
assert.equal(dbJob(stageRun.id).status, "CANCELED");
assert.equal(dbJob(stageRun.id).finished, stoppedAt);
for (const status of ["QUEUED", "CONFIRMING"]) {
  const j = createTestTask(status);
  assert.equal((await cancel(j)).status, "CANCELED");
  assert.equal(cancelCalls.at(-1), j.task);
}
const unavailableCancel = createTestTask("RUNNING");
for (const fail of [
  () => Response.json({ code: 807, msg: "APIKEY_TASK_NOT_FOUND" }),
  () => Response.json({ code: 0, taskId: "114477" }),
  () =>
    Response.json(
      { code: 0 },
      { status: 307, headers: { Location: "https://qa.invalid/" } },
    ),
  () => new Response("network issue", { status: 521 }),
  () => {
    throw new TypeError("disconnected");
  },
]) {
  nextCancel = fail;
  nextQuery = (taskId) => Response.json({ taskId, status: "RUNNING" });
  const res = await cancel(unavailableCancel, ownerSession, 502);
  assert.ok(!JSON.stringify(res).includes("fixture"));
  assert.equal(dbJob(unavailableCancel.id).status, "RUNNING");
  assert.equal(dbJob(unavailableCancel.id).cancelClaim, null);
}
nextCancel = () => {
  throw new Error("lost acknowledgement");
};
nextQuery = (taskId) => Response.json({ taskId, status: "CANCELLED" });
assert.equal((await cancel(unavailableCancel)).status, "CANCELED");
const lateVideo = createTestTask("RUNNING");
nextCancel = async (taskId) => {
  await notifyJob(urlOf(lateVideo), { taskId });
  return Response.json({ code: 0 });
};
await cancel(lateVideo, ownerSession, 409);
assert.equal(dbJob(lateVideo.id).status, "SUCCESS");
assert.ok(dbJob(lateVideo.id).archived);
console.log(
  "PASS owner-only cancellation, exact 19-digit task ID, idempotency, errors, in-flight results and late callbacks",
);

const runningInput = {
  image: (await call("upload&kind=image", "test.png", ownerSession)).id,
  audio: (await call("upload&kind=audio", "test.wav", ownerSession)).id,
  prompt: "口播",
  workflow: "general",
  folder: subFolder,
};
nextSubmit = () =>
  Response.json(
    { taskId: "9876", status: "RUNNING" },
    { status: 307, headers: { Location: "https://qa.invalid/" } },
  );
const redirected = await call(
  "run",
  { ...runningInput, id: crypto.randomUUID() },
  ownerSession,
);
assert.equal(redirected.status, "UNKNOWN");
assert.equal(dbJob(redirected.id).task, null);
assert.match(redirected.message, /重定向/);
const pendingTask = { ...runningInput, id: crypto.randomUUID() };
const baseCalls = cancelCalls.length;
nextSubmit = async () => {
  await cancel(pendingTask, ownerSession, 202);
  await cancel(pendingTask, ownerSession, 202);
  assert.equal(cancelCalls.length, baseCalls);
  assert.equal(dbJob(pendingTask.id).cancelClaim, 0);
  return Response.json({ taskId: "9010000000000000011", status: "QUEUED" });
};
assert.equal((await call("run", pendingTask, ownerSession)).status, "CANCELED");
assert.equal(cancelCalls.length, baseCalls + 1);
assert.equal(cancelCalls.at(-1), "9010000000000000011");
const interruptedTask = { ...runningInput, id: crypto.randomUUID() };
const baseSubmits = posted.length;
nextSubmit = async () => {
  await cancel(interruptedTask, ownerSession, 202);
  return gateway521();
};
assert.equal(
  (await call("run", interruptedTask, ownerSession)).status,
  "FAILED",
);
assert.equal(posted.length, baseSubmits + 1);
assert.equal(dbJob(interruptedTask.id).cancelClaim, null);
assert.equal(cancelCalls.length, baseCalls + 1);
const removedDuringSubmit = { ...runningInput, id: crypto.randomUUID() };
nextSubmit = async () => {
  await cancel(removedDuringSubmit, ownerSession, 202);
  await del(removedDuringSubmit);
  return Response.json({ taskId: "9010000000000000022", status: "RUNNING" });
};
const removedReply = await call("run", removedDuringSubmit, ownerSession);
assert.equal(removedReply.status, "CANCELED");
assert.equal(removedReply.videoDeleted, 1);
assert.equal(cancelCalls.at(-1), "9010000000000000022");
const delayedTask = { ...runningInput, id: crypto.randomUUID() };
nextSubmit = async () => {
  await cancel(delayedTask, ownerSession, 202);
  throw Error("no receipt");
};
const lostReply = await call("run", delayedTask, ownerSession);
assert.equal(lostReply.status, "UNKNOWN");
assert.equal(lostReply.cancelPending, 1);
nextQuery = (taskId) => Response.json({ taskId, status: "RUNNING" });
await notifyJob(urlOf(dbJob(delayedTask.id)), {
  taskId: "9010000000000000033",
});
assert.equal(dbJob(delayedTask.id).status, "CANCELED");
assert.equal(cancelCalls.at(-1), "9010000000000000033");
const lateUnknown = createTestTask("UNKNOWN");
assert.ok(canCancel(await getJob(lateUnknown.id, ownerSession)));
assert.ok(!canCancel(await getJob(lateUnknown.id, colleague)));
await cancel(lateUnknown, ownerSession, 202);
assert.equal(dbJob(lateUnknown.id).status, "UNKNOWN");
assert.equal(dbJob(lateUnknown.id).cancelClaim, 0);
nextQuery = (taskId) => Response.json({ taskId, status: "QUEUED" });
await notifyJob(urlOf(lateUnknown), { taskId: "9010000000000000044" });
assert.equal(dbJob(lateUnknown.id).status, "CANCELED");
assert.equal(cancelCalls.at(-1), "9010000000000000044");
console.log(
  "PASS cancellation requested before receipt, canceled reconnect, deletion in flight, late receipt",
);

const priorCount = cancelCalls.length;
for (const status of [
  "SUBMITTING",
  "CONFIRMING",
  "QUEUED",
  "RUNNING",
  "UNKNOWN",
  "ENDED",
  "NO_RECORD",
  "FAILED",
  "CANCELED",
  "SUCCESS",
]) {
  const self = createTestTask(status, false);
  await del(self, colleague, false, 404);
  await del(self, colleague, true, 404);
  await del(self);
  assert.equal(dbJob(self.id).videoDeleted, 1);
  assert.equal(
    (await notifyJob(urlOf(self), { taskId: self.task || "1234" })).status,
    404,
  );
  assert.equal(await getJob(self.id, ownerSession), undefined);
  const team = createTestTask(status, true);
  const card = await getJob(team.id, colleague);
  assert.ok(card);
  const hideOnly = removeForMe(card);
  await del(team, colleague, hideOnly);
  assert.equal(await getJob(team.id, colleague), undefined);
  assert.equal(!!(await getJob(team.id, ownerSession)), hideOnly);
  assert.equal(!!dbJob(team.id).videoDeleted, !hideOnly);
  if (hideOnly) await del(team);
}
assert.equal(cancelCalls.length, priorCount);
const sharedStill = await lib("保留.png", png, ownerSession, subFolder);
await renameFile(sharedStill, "image", "临时别名", colleague);
await call(
  "deleteAsset",
  { kind: "image", id: sharedStill, onlyMine: true },
  colleague,
);
assert.equal(await getJob(sharedStill, colleague), undefined);
assert.ok(await getJob(sharedStill, ownerSession));
await renameFile(sharedStill, "image", "已移除", colleague, 404);
const staleName = createTestTask("ENDED");
await renameFile(staleName.id, "video", "过期文件", ownerSession);
sqlite
  .prepare("UPDATE jobs SET created=0,checked=0 WHERE id=?")
  .run(staleName.id);
sqlite.prepare("UPDATE assetNames SET expires=0 WHERE job=?").run(staleName.id);
await renameFile(staleName.id, "video", "过期改名", ownerSession, 404);
await moduleFor("app/storage.ts").purge(db, bucket);
assert.equal(
  sqlite
    .prepare("SELECT count(*) n FROM assetNames WHERE job=?")
    .get(staleName.id).n,
  0,
);
console.log(
  "PASS task name survives status changes, no writes to hidden or expired files, expired name removal",
);
sqlite.exec("UPDATE hiddenAssets SET expires=0");
console.log(
  "PASS all statuses removable, shared no-result cleanup, private inputs, viewer-specific removal and non-canceling delete",
);
sqlite.exec(
  "UPDATE jobs SET checked=0; UPDATE objects SET expires=0; UPDATE recipes SET expires=0",
);
assert.equal((await view()).status, 410);
await moduleFor("app/storage.ts").purge(db, bucket);
assert.equal(sqlite.prepare("SELECT count(*) n FROM hiddenAssets").get().n, 0);
assert.equal(files.size, 0);
assert.equal(
  sqlite.prepare("SELECT COUNT(*) AS count FROM recipes").get().count,
  0,
);
console.log("PASS folders, webhook, R2 transfer, seven-day access and cleanup");
env.STAFF_NAMES = "测试甲";
await call("list", {}, b, 401);
await call("logout", {}, a);
await call("list", {}, a, 401);
console.log(
  "PASS login, revocation, session expiry on logout, media ownership, concurrency, deduplication, workflow payload, polling and download isolation",
);
