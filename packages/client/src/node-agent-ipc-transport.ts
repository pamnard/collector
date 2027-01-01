/**
 * Node-only local IPC transport (`agent.sock` / Named Pipe) for `collector-mcp`
 * and `collector-cli` (#1015).
 *
 * Uses `node:http` over `socketPath` — never dials the private UI TCP port and
 * never leaks internal socket paths, ports, or tokens in error messages.
 */

import http from "node:http";
import type { CollectorApiError } from "@collector/api";
import {
  hostWireError,
  type HostWireRequestOptions,
  type ServiceHostHealthResult,
} from "@collector/service/wire";
import type { CollectorHostTransport } from "./http-host-transport/types.js";

export type AgentIpcTransportOptions = {
  socketPath: string;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
};

const NOT_RUNNING_MESSAGE = "Collector is not running";

function isPreConnectCode(code: string | undefined): boolean {
  return code === "ENOENT" || code === "ECONNREFUSED" || code === "EACCES";
}

function sendIpcHttp(options: {
  socketPath: string;
  method: "GET" | "POST";
  path: string;
  body?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(
        hostWireError({
          layer: "transport",
          code: "cancelled",
          message: "Request cancelled",
        }),
      );
      return;
    }

    let settled = false;
    let socketConnected = false;
    const finish = (fn: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      fn();
    };

    const req = http.request(
      {
        socketPath: options.socketPath,
        path: options.path,
        method: options.method,
        headers:
          options.body === undefined
            ? undefined
            : {
                "content-type": "application/json",
                "content-length": Buffer.byteLength(options.body),
              },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          finish(() =>
            resolve({
              status: res.statusCode ?? 0,
              text: Buffer.concat(chunks).toString("utf8"),
            }),
          );
        });
        res.on("error", () => {
          finish(() =>
            reject(
              hostWireError({
                layer: "transport",
                code: "disconnected",
                message: NOT_RUNNING_MESSAGE,
              }),
            ),
          );
        });
      },
    );

    const onAbort = () => {
      req.destroy();
      finish(() =>
        reject(
          hostWireError({
            layer: "transport",
            code: "cancelled",
            message: "Request cancelled",
          }),
        ),
      );
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
      req.setTimeout(options.timeoutMs, () => {
        req.destroy();
        finish(() =>
          reject(
            hostWireError({
              layer: "transport",
              code: "timeout",
              message: "Request timed out",
            }),
          ),
        );
      });
    }

    req.on("socket", (socket) => {
      if (!socket.connecting) {
        socketConnected = true;
      } else {
        socket.once("connect", () => {
          socketConnected = true;
        });
      }
    });

    req.on("error", (err: NodeJS.ErrnoException) => {
      finish(() =>
        reject(
          hostWireError({
            layer: "transport",
            code:
              !socketConnected && isPreConnectCode(err.code)
                ? "not_connected"
                : "disconnected",
            message: NOT_RUNNING_MESSAGE,
          }),
        ),
      );
    });

    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

let nextReqId = 1;

export async function createAgentIpcTransport(
  options: AgentIpcTransportOptions,
): Promise<CollectorHostTransport> {
  const { socketPath, connectTimeoutMs = 2_000, requestTimeoutMs } = options;
  let closed = false;

  const assertOpen = () => {
    if (closed) {
      throw hostWireError({
        layer: "transport",
        code: "not_connected",
        message: NOT_RUNNING_MESSAGE,
      });
    }
  };

  const health = async (
    requestOptions?: HostWireRequestOptions,
  ): Promise<ServiceHostHealthResult> => {
    assertOpen();
    const res = await sendIpcHttp({
      socketPath,
      method: "GET",
      path: "/health",
      timeoutMs: requestOptions?.timeoutMs ?? requestTimeoutMs ?? connectTimeoutMs,
      signal: requestOptions?.signal,
    });
    if (res.status !== 200 && res.status !== 503) {
      throw hostWireError({
        layer: "transport",
        code: "disconnected",
        message: NOT_RUNNING_MESSAGE,
      });
    }
    return JSON.parse(res.text) as ServiceHostHealthResult;
  };

  // Dial on connect so closed Collector fails fast with `not_connected`.
  await health({ timeoutMs: connectTimeoutMs });

  return {
    health,
    ping: async (requestOptions) => {
      await health(requestOptions);
      return { ok: true as const, pong: true as const };
    },
    request: async (method, params, requestOptions) => {
      assertOpen();
      const res = await sendIpcHttp({
        socketPath,
        method: "POST",
        path: "/api/rpc",
        body: JSON.stringify({ id: String(nextReqId++), method, params }),
        timeoutMs: requestOptions?.timeoutMs ?? requestTimeoutMs,
        signal: requestOptions?.signal,
      });
      if (res.status !== 200) {
        throw hostWireError({
          layer: "transport",
          code: "disconnected",
          message: NOT_RUNNING_MESSAGE,
        });
      }
      const parsed = JSON.parse(res.text) as {
        result?: unknown;
        error?: CollectorApiError;
      };
      if (parsed.error) {
        throw hostWireError(parsed.error);
      }
      return parsed.result;
    },
    onEvent: () => () => {},
    async close() {
      closed = true;
    },
  };
}
