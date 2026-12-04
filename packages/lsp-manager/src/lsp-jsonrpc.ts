import type { Readable, Writable } from "node:stream";

export interface LspJsonRpcConnectionOptions {
  input: Readable;
  output: Writable;
  requestTimeoutMs?: number;
  onError?: (error: Error) => void;
}

export class LspJsonRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = "LspJsonRpcError";
    this.code = code;
    this.data = data;
  }
}

interface PendingRequest {
  method: string;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

export type LspNotificationHandler = (params: unknown) => void;
export type LspServerRequestHandler = (params: unknown) => unknown | Promise<unknown>;

/**
 * Encode a JSON-RPC 2.0 message with an LSP byte-accurate `Content-Length` header.
 */
export function encodeLspMessage(payload: unknown): Buffer {
  const json = JSON.stringify(payload);
  const body = Buffer.from(json, "utf8");
  const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
  return Buffer.concat([header, body]);
}

function findHeaderDelimiter(buffer: Buffer): { index: number; length: number } | null {
  const crlfIndex = buffer.indexOf("\r\n\r\n");
  const lfIndex = buffer.indexOf("\n\n");
  if (crlfIndex === -1 && lfIndex === -1) {
    return null;
  }
  if (crlfIndex === -1) {
    return { index: lfIndex, length: 2 };
  }
  if (lfIndex === -1 || crlfIndex <= lfIndex) {
    return { index: crlfIndex, length: 4 };
  }
  return { index: lfIndex, length: 2 };
}

function parseContentLength(headerText: string): number | null {
  const match = /^content-length:\s*(\d+)\s*$/im.exec(headerText);
  if (!match?.[1]) {
    return null;
  }
  const length = Number.parseInt(match[1], 10);
  if (!Number.isSafeInteger(length) || length < 0) {
    return null;
  }
  return length;
}

/**
 * Lightweight LSP JSON-RPC 2.0 transport over Node Readable/Writable streams.
 */
export class LspJsonRpcConnection {
  private readonly input: Readable;
  private readonly output: Writable;
  private readonly requestTimeoutMs: number;
  private readonly onError?: (error: Error) => void;
  private readonly pendingRequests = new Map<number, PendingRequest>();
  private readonly notificationHandlers = new Map<string, Set<LspNotificationHandler>>();
  private readonly requestHandlers = new Map<string, LspServerRequestHandler>();
  private readonly closeHandlers = new Set<() => void>();

  private buffer: Buffer = Buffer.alloc(0);
  private nextRequestId = 1;
  private disposed = false;

  constructor(options: LspJsonRpcConnectionOptions) {
    this.input = options.input;
    this.output = options.output;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
    this.onError = options.onError;

    this.input.on("data", this.handleData);
    this.input.on("close", this.handleStreamClose);
    this.input.on("end", this.handleStreamClose);
    this.input.on("error", this.handleStreamError);
    this.output.on("error", this.handleStreamError);
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  request<TResult = unknown>(
    method: string,
    params?: unknown,
    timeoutMs = this.requestTimeoutMs,
  ): Promise<TResult> {
    if (this.disposed) {
      return Promise.reject(new Error(`LSP connection disposed before request: ${method}`));
    }

    const id = this.nextRequestId;
    this.nextRequestId += 1;

    return new Promise<TResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`LSP request timed out (${timeoutMs}ms): ${method}`));
      }, timeoutMs);

      this.pendingRequests.set(id, {
        method,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      const payload: Record<string, unknown> = {
        jsonrpc: "2.0",
        id,
        method,
      };
      if (params !== undefined) {
        payload.params = params;
      }

      try {
        this.writeFrame(payload);
      } catch (error) {
        clearTimeout(timer);
        this.pendingRequests.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.disposed) {
      return;
    }

    const payload: Record<string, unknown> = {
      jsonrpc: "2.0",
      method,
    };
    if (params !== undefined) {
      payload.params = params;
    }

    try {
      this.writeFrame(payload);
    } catch (error) {
      this.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  }

  onNotification(method: string, handler: LspNotificationHandler): () => void {
    const handlers = this.notificationHandlers.get(method) ?? new Set<LspNotificationHandler>();
    handlers.add(handler);
    this.notificationHandlers.set(method, handlers);
    return () => {
      handlers.delete(handler);
      if (handlers.size === 0) {
        this.notificationHandlers.delete(method);
      }
    };
  }

  onRequest(method: string, handler: LspServerRequestHandler): () => void {
    this.requestHandlers.set(method, handler);
    return () => {
      if (this.requestHandlers.get(method) === handler) {
        this.requestHandlers.delete(method);
      }
    };
  }

  onClose(handler: () => void): () => void {
    this.closeHandlers.add(handler);
    return () => {
      this.closeHandlers.delete(handler);
    };
  }

  dispose(reason = "LSP JSON-RPC connection disposed"): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    this.input.off("data", this.handleData);
    this.input.off("close", this.handleStreamClose);
    this.input.off("end", this.handleStreamClose);
    this.input.off("error", this.handleStreamError);
    this.output.off("error", this.handleStreamError);

    for (const [id, pending] of this.pendingRequests) {
      clearTimeout(pending.timer);
      this.pendingRequests.delete(id);
      pending.reject(new Error(`${reason} (${pending.method})`));
    }

    this.buffer = Buffer.alloc(0);
    for (const handler of this.closeHandlers) {
      handler();
    }
    this.closeHandlers.clear();
  }

  private writeFrame(payload: unknown): void {
    if (this.disposed || this.output.destroyed || !this.output.writable) {
      throw new Error("LSP output stream is not writable.");
    }
    this.output.write(encodeLspMessage(payload));
  }

  private readonly handleData = (chunk: Buffer | string): void => {
    if (this.disposed) {
      return;
    }
    const nextBuf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    this.buffer = this.buffer.length === 0 ? nextBuf : Buffer.concat([this.buffer, nextBuf]);
    this.drainBuffer();
  };

  private readonly handleStreamClose = (): void => {
    this.dispose("LSP stream closed");
  };

  private readonly handleStreamError = (error: Error): void => {
    this.onError?.(error);
  };

  private drainBuffer(): void {
    while (!this.disposed && this.buffer.length > 0) {
      const delimiter = findHeaderDelimiter(this.buffer);
      if (!delimiter) {
        return;
      }

      const headerText = this.buffer.subarray(0, delimiter.index).toString("ascii");
      const contentLength = parseContentLength(headerText);
      const bodyStart = delimiter.index + delimiter.length;

      if (contentLength === null) {
        this.buffer = this.buffer.subarray(bodyStart);
        this.onError?.(new Error(`Invalid LSP header without Content-Length: ${headerText}`));
        continue;
      }

      const frameEnd = bodyStart + contentLength;
      if (this.buffer.length < frameEnd) {
        return;
      }

      const bodyJson = this.buffer.subarray(bodyStart, frameEnd).toString("utf8");
      this.buffer = this.buffer.subarray(frameEnd);

      try {
        const message = JSON.parse(bodyJson) as JsonRpcMessage;
        this.dispatchMessage(message);
      } catch (error) {
        this.onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  private dispatchMessage(message: JsonRpcMessage): void {
    // Response to an outbound request
    if (message.id !== undefined && message.method === undefined) {
      if (typeof message.id !== "number") {
        return;
      }
      const pending = this.pendingRequests.get(message.id);
      if (!pending) {
        return;
      }
      clearTimeout(pending.timer);
      this.pendingRequests.delete(message.id);

      if (message.error) {
        pending.reject(
          new LspJsonRpcError(
            message.error.code ?? -32603,
            message.error.message ?? `LSP error on ${pending.method}`,
            message.error.data,
          ),
        );
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    // Inbound server-initiated request (must be answered so the server does not stall)
    if (message.id !== undefined && typeof message.method === "string") {
      const handler = this.requestHandlers.get(message.method);
      if (!handler) {
        this.sendServerResponse(
          message.id,
          message.method === "workspace/configuration" ? [] : null,
        );
        return;
      }

      Promise.resolve()
        .then(() => handler(message.params))
        .then(
          (result) => {
            this.sendServerResponse(message.id as number | string, result ?? null);
          },
          (error: unknown) => {
            if (this.disposed || this.output.destroyed || !this.output.writable) {
              return;
            }
            const errMsg = error instanceof Error ? error.message : String(error);
            try {
              this.writeFrame({
                jsonrpc: "2.0",
                id: message.id,
                error: { code: -32603, message: errMsg },
              });
            } catch {
              // ignore write error after disposal
            }
          },
        );
      return;
    }

    // Inbound notification
    if (typeof message.method === "string") {
      const handlers = this.notificationHandlers.get(message.method);
      if (!handlers) {
        return;
      }
      for (const handler of handlers) {
        try {
          handler(message.params);
        } catch (error) {
          this.onError?.(error instanceof Error ? error : new Error(String(error)));
        }
      }
    }
  }

  private sendServerResponse(id: number | string, result: unknown): void {
    if (this.disposed || this.output.destroyed || !this.output.writable) {
      return;
    }
    try {
      this.writeFrame({
        jsonrpc: "2.0",
        id,
        result,
      });
    } catch {
      // ignore write failures during shutdown
    }
  }
}
