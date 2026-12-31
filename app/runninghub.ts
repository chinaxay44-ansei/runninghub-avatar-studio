// Server-side helpers. Never use a URL or a generation result from a webhook
// body. Its only purpose is to locate the task for an authenticated V2 query.
export type Answer = {
  data?: { fileName: string; type?: string };
  code?: number | string;
  errorCode?: string | number;
  status?: string;
  errorMessage?: string;
  message?: string;
  msg?: string;
  taskId?: string;
  results?: { url?: string; outputType?: string }[];
};

export const apiRoot = "https://www.runninghub.cn/openapi/v2/";
// The cancellation API uses the legacy envelope even for V2 AI app jobs.
// A 200 without an explicit success code is not a cancellation receipt.
export async function cancelTask(key: string, task: string) {
  if (!key || !taskNumber(task)) throw new Error("invalid-cancel-request");
  const r = await fetch("https://www.runninghub.cn/task/openapi/cancel", {
    method: "POST",
    // Workers support manual/follow. Never forward the key on a redirect.
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ apiKey: key, taskId: task }),
  });
  const response = parseHub(await r.text());
  return (
    r.ok &&
    (response.code === 0 || response.code === "0") &&
    (response.taskId == null || taskNumber(response.taskId) === task) &&
    (response.errorCode == null || String(response.errorCode) === "0") &&
    (!response.status ||
      ["SUCCESS", "CANCELED", "CANCELLED"].includes(String(response.status)))
  );
}
// The operator supplies a fixed origin. Never trust the incoming Host header.
export function callbackOrigin(value: string | undefined) {
  try {
    const url = new URL(value?.trim() || "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function callbackURL(origin: string, id: string, token: string) {
  const url = new URL("/api/studio", origin);
  url.search = new URLSearchParams({ op: "callback", id, token }).toString();
  return url.href;
}

type Dict = Record<string, unknown>;
function object(value: unknown): Dict {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Dict)
    : {};
}

// RunningHub normally sends strings. Preserve all digits if it sends a
// 19-digit JSON number instead, before JS can round it to a different task.
export function parseHub(text: string): Dict {
  try {
    return object(
      JSON.parse(
        text.replace(/("taskId"\s*:\s*)(\d{16,24})(?=\s*[,}])/g, '$1"$2"'),
      ),
    );
  } catch {
    return {};
  }
}

export function taskNumber(v: unknown) {
  const s =
    typeof v === "string" ? v.trim() : Number.isSafeInteger(v) ? String(v) : "";
  return /^[1-9]\d{0,23}$/.test(s) ? s : "";
}

export function eventTask(text: string): string | null {
  const payload = parseHub(text);
  const inner =
    typeof payload.eventData === "string"
      ? parseHub(payload.eventData)
      : object(payload.eventData);
  const ids = [payload.taskId, inner.taskId]
    .filter((x) => x != null)
    .map(taskNumber);
  if (ids.some((id) => !id || id !== ids[0])) return null;
  return ids[0] || "";
}

const errorLabels: Record<string, string> = {
  "301": "参数格式有误，请检查素材和工作流设置",
  "415": "当前没有空闲实例，请稍后再试",
  "416": "RunningHub 账户余额不足",
  "421": "共享队列的并发已满，请等已有任务完成",
  "433": "工作流校验未通过，请检查输入参数",
  "812": "RunningHub 企业账户余额不足",
  "901": "当前账号无法访问这个应用",
  "1002": "RunningHub 凭据无效，请联系管理员",
  "1003": "请求过于频繁，请稍后再试",
  "1007": "输入参数无效，请检查文件和工作流设置",
  "1014": "RunningHub 账号权限不足",
  "1101": "工作流节点参数有误",
  "1520": "账号并发已满，请等已有任务完成",
};

function errorCode(a: Answer) {
  const code = String(a.errorCode || a.code || "");
  return /^(?:\d{3,5}|[A-Z][A-Z_]{2,47})$/.test(code) ? code : "";
}

export function isQueryError(a: Answer) {
  // Access errors and API-level throttling during a status check don't say
  // anything about the outcome of a previously accepted generation.
  return (
    a.status === "FAILED" &&
    [
      "1002",
      "1003",
      "1004",
      "1014",
      "804",
      "807",
      "813",
      "APIKEY_TASK_NOT_FOUND",
      "APIKEY_TASK_IS_RUNNING",
      "APIKEY_TASK_IS_QUEUED",
    ].includes(errorCode(a))
  );
}
export function hubMessage(
  a: Answer,
  key: string | undefined,
  fallback = "生成失败，请检查素材或联系管理员",
) {
  const code = errorCode(a);
  const msg =
    [a.errorMessage, a.message, a.msg].find(
      (x) =>
        typeof x === "string" && x.trim() && !/^(success|ok)$/i.test(x.trim()),
    ) || "";
  const safe = msg
    .replaceAll(key || "__key__", "***")
    .replace(
      /https?:\/\/\S+|(?:Bearer|apiKey|token)[\s"':=]+[^\s,]+|[\da-f-]{32,}/gi,
      "***",
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  const label = Object.hasOwn(errorLabels, code)
    ? errorLabels[code]
    : safe || fallback;
  return label + (code ? "（" + code + "）" : "");
}

type Submission =
  | { kind: "received"; answer: Answer; task: string }
  | {
      kind: "refused" | "rejected" | "uncertain";
      reason: string;
      diagnostic: string;
    };

// A Cloudflare-generated 521 means that the origin refused the connection.
// Require an edge signature. A proxy 5xx or an ambiguous response to a paid
// POST (including 522/524) must never be used as permission to repeat it.
function originRefused(r: Response, body: string) {
  if (
    r.status !== 521 ||
    /taskId|eventData|nodeInfoList|webhookUrl/i.test(body)
  )
    return false;
  const marker = r.headers.get("cf-error-type")?.trim();
  const diagnostic =
    !!r.headers.get("cf-error-origin") && /^52(x|1)$/i.test(marker || "");
  const edge =
    !!r.headers.get("cf-ray") ||
    /^cloudflare$/i.test(r.headers.get("server") || "");
  const plain = /^error code:\s*521$/i.test(body.trim());
  const page =
    /cloudflare/i.test(body) &&
    /web server is down/i.test(body) &&
    /\b521\b/.test(body);
  if (/^[\[{]/.test(body.trim())) return false;
  return diagnostic || (edge && (plain || page));
}

// Perform exactly one wire attempt. The caller owns the database gate for
// the one optional reconnect and the total time budget.
export async function submitTask(
  key: string,
  appId: string,
  payload: object,
  timeoutMs = 110000,
): Promise<Submission> {
  let r: Response | undefined;
  let data: Dict;
  let raw: string;
  try {
    r = await fetch(apiRoot + "run/ai-app/" + appId, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (r.status >= 300 && r.status < 400) {
      return {
        kind: "uncertain",
        diagnostic: "http-" + r.status + "-redirect",
        reason: "提交请求被重定向，未收到有效回执",
      };
    }
    raw = await r.text();
    data = parseHub(raw);
  } catch (e) {
    const timeout =
      e instanceof Error &&
      (["TimeoutError", "AbortError"].includes(e.name) ||
        /timed? ?out/i.test(e.message));
    const transport = e instanceof Error ? e.message : "";
    // Only log a fixed category, never the raw exception or callback URL.
    const fault = timeout
      ? "timeout"
      : r
        ? "response-interrupted"
        : /dns|getaddrinfo|ENOTFOUND/i.test(transport)
          ? "dns"
          : /TLS|certificate|handshake/i.test(transport)
            ? "tls"
            : /reset|closed|disconnected|terminated/i.test(transport)
              ? "disconnected"
              : "network";
    return {
      kind: "uncertain",
      diagnostic: (r ? "http-" + r.status + "-" : "") + fault,
      reason: timeout
        ? "等待 RunningHub 提交回执超时"
        : "与 RunningHub 的连接中断，未收到完整回执",
    };
  }
  const a = data as Answer;
  const nested = object(data.data);
  const rawIds = [data.taskId, nested.taskId].filter(
    (id) => id != null && !["", "0", "null"].includes(String(id).trim()),
  );
  const task = taskNumber(rawIds[0]);
  const code = errorCode(a);
  // An issued task ID is more important than a proxy HTTP status.
  if (task && rawIds.every((id) => taskNumber(id) === task)) {
    const answer = { ...a, taskId: task };
    if (answer.status === "CANCELLED") answer.status = "CANCELED";
    if (
      !r.ok ||
      !["QUEUED", "RUNNING", "SUCCESS", "FAILED", "CANCELED"].includes(
        String(answer.status),
      ) ||
      isQueryError(answer) ||
      (answer.status === "SUCCESS" &&
        (!Array.isArray(answer.results) ||
          !answer.results.some(
            (result) =>
              typeof result?.url === "string" &&
              /^https:\/\//i.test(result.url),
          )))
    )
      answer.status = "CONFIRMING";
    return { kind: "received", task, answer };
  }
  const http = "HTTP " + r.status;
  const ray = r.headers.get("cf-ray") || "";
  const diagnostic =
    "http-" +
    r.status +
    (code ? "-rh-" + code : "") +
    (r.status === 521 && /^[a-f0-9]{12,20}-[A-Z]{3}$/i.test(ray)
      ? "-ray-" + ray
      : "");
  const accepted =
    ["804", "813", "APIKEY_TASK_IS_RUNNING", "APIKEY_TASK_IS_QUEUED"].includes(
      code,
    ) || ["RUNNING", "QUEUED", "SUCCESS"].includes(String(a.status));
  if (accepted || rawIds.length)
    return {
      kind: "uncertain",
      diagnostic: diagnostic + "-no-valid-id",
      reason: accepted
        ? "RunningHub 已返回任务状态，但缺少有效任务号"
        : "RunningHub 返回的任务号格式异常",
    };
  if (!a.status && !code && originRefused(r, raw)) {
    return {
      kind: "refused",
      diagnostic: diagnostic + "-origin-refused",
      reason: "未能连接到 RunningHub，提交失败（HTTP 521）。请稍后再试。",
    };
  }
  const rejected =
    (a.status === "FAILED" && r.ok) ||
    Object.hasOwn(errorLabels, code) ||
    (r.status >= 400 &&
      r.status < 500 &&
      ![408, 409, 425, 499].includes(r.status));
  if (rejected) {
    const fallback =
      r.status === 429
        ? "请求过于频繁，请稍后再试"
        : [401, 403].includes(r.status)
          ? "访问被拒绝，请联系管理员核对权限"
          : "RunningHub 拒绝了本次提交";
    return {
      kind: "rejected",
      diagnostic,
      reason: hubMessage(a, key, fallback) + (r.ok ? "" : " · " + http),
    };
  }
  return {
    kind: "uncertain",
    diagnostic:
      diagnostic + (Object.keys(data).length ? "-no-id" : "-bad-reply"),
    reason:
      hubMessage(
        a,
        key,
        r.ok
          ? "RunningHub 回执缺少任务号"
          : r.status === 521
            ? "连接 RunningHub 时被拒绝，未能确认提交结果"
            : [408, 504, 522, 524].includes(r.status)
              ? "等待 RunningHub 提交回执超时"
              : "未收到明确的提交结果",
      ) +
      " · " +
      http,
  };
}

// For a manually supplied task number, require the exact per-job callback
// URL reported by RunningHub. Knowing another user's task number is insufficient.
export async function findReceipt(key: string, task: string, url: string) {
  const r = await fetch(
    "https://www.runninghub.cn/task/openapi/getWebhookDetail",
    {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ apiKey: key, taskId: task }),
    },
  );
  if (!r.ok) throw new Error("receipt-unavailable");
  const response = parseHub(await r.text());
  if (String(response.code) !== "0") return null;
  const records = Array.isArray(response.data)
    ? response.data
    : [response.data];
  for (const record of records) {
    const row = object(record);
    if (taskNumber(row.taskId) !== task || row.webhookUrl !== url) continue;
    const event =
      typeof row.eventData === "string"
        ? parseHub(row.eventData)
        : object(row.eventData);
    if (event.taskId != null && taskNumber(event.taskId) !== task) continue;
    // Some canceled tasks disappear from V2. Code 807 means "not found",
    // so do not claim a cancellation unless the provider explicitly says so.
    const ended =
      taskNumber(event.taskId) === task &&
      (String(event.errorCode ?? event.code) === "807" ||
        event.errorMessage === "APIKEY_TASK_NOT_FOUND") &&
      (!event.status || event.status === "FAILED");
    const canceled =
      taskNumber(event.taskId) === task &&
      ["CANCELLED", "CANCELED"].includes(String(event.status));
    return { ended, canceled };
  }
  return null;
}
