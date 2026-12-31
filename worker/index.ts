import { purge } from "../app/storage";
import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";

const worker = {
  fetch(
    request: Request,
    env: Cloudflare.Env,
    ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>,
  ) {
    if (
      env.DB &&
      env.BUCKET &&
      (new URL(request.url).pathname === "/" ||
        new URL(request.url).pathname === "/api/studio")
    ) {
      ctx.waitUntil(
        purge(env.DB, env.BUCKET).catch(() =>
          console.warn("Storage cleanup postponed"),
        ),
      );
    }
    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt)
            return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return {
              status: "request_context_expired",
              message: "This request has expired. Please try again.",
            };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    const response = runWithConnectorBinding(binding, () =>
      handler.fetch(request, env, ctx),
    );
    // Keep the submission or cancellation and its D1 receipt alive if the tab closes.
    const url = new URL(request.url);
    if (
      request.method === "POST" &&
      url.pathname === "/api/studio" &&
      ["run", "cancel"].includes(url.searchParams.get("op") || "")
    ) {
      ctx.waitUntil(
        Promise.resolve(response).then(
          () => undefined,
          () => undefined,
        ),
      );
    }
    return response;
  },
};

export default worker;
