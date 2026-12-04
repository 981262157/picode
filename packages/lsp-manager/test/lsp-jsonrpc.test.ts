import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { encodeLspMessage, LspJsonRpcConnection, LspJsonRpcError } from "../src/index.js";

function createPairedConnection(options: { requestTimeoutMs?: number } = {}) {
  const serverToClient = new PassThrough();
  const clientToServer = new PassThrough();
  const errors: Error[] = [];

  const connection = new LspJsonRpcConnection({
    input: serverToClient,
    output: clientToServer,
    requestTimeoutMs: options.requestTimeoutMs ?? 1000,
    onError: (err) => errors.push(err),
  });

  return {
    connection,
    serverToClient,
    clientToServer,
    errors,
  };
}

describe("LspJsonRpcConnection", () => {
  const disposables: Array<() => void> = [];

  afterEach(() => {
    while (disposables.length > 0) {
      disposables.pop()?.();
    }
  });

  it("handles chunked Content-Length frames with multi-byte UTF-8 payloads", async () => {
    const { connection, serverToClient, clientToServer, errors } = createPairedConnection();
    disposables.push(() => connection.dispose());

    const receivedFrames: Buffer[] = [];
    clientToServer.on("data", (chunk: Buffer) => {
      receivedFrames.push(chunk);
    });

    const notifications: unknown[] = [];
    connection.onNotification("textDocument/publishDiagnostics", (params) => {
      notifications.push(params);
    });

    const responsePromise = connection.request<{ text: string }>("custom/echo", {
      msg: "你好世界 🚀",
    });

    const framed = encodeLspMessage({
      jsonrpc: "2.0",
      id: 1,
      result: { text: "响应内容 ✅" },
    });
    const notifFramed = encodeLspMessage({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: { uri: "file:///d:/app.ts", diagnostics: [] },
    });
    const combined = Buffer.concat([framed, notifFramed]);

    // Split across multi-byte UTF-8 boundaries to verify byte-level buffering
    serverToClient.write(combined.subarray(0, 17));
    serverToClient.write(combined.subarray(17, 45));
    serverToClient.write(combined.subarray(45));

    const result = await responsePromise;
    expect(result).toEqual({ text: "响应内容 ✅" });
    expect(notifications).toEqual([{ uri: "file:///d:/app.ts", diagnostics: [] }]);
    expect(errors).toEqual([]);

    const sentRaw = Buffer.concat(receivedFrames).toString("utf8");
    const expectedBodyLen = Buffer.byteLength(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "custom/echo",
        params: { msg: "你好世界 🚀" },
      }),
      "utf8",
    );
    expect(sentRaw).toContain(`Content-Length: ${expectedBodyLen}\r\n\r\n`);
  });

  it("propagates JSON-RPC error responses and request timeouts", async () => {
    const { connection, serverToClient } = createPairedConnection({ requestTimeoutMs: 50 });
    disposables.push(() => connection.dispose());

    const errPromise = connection.request("textDocument/hover", {});
    serverToClient.write(
      encodeLspMessage({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32602, message: "Invalid params" },
      }),
    );

    await expect(errPromise).rejects.toBeInstanceOf(LspJsonRpcError);
    await expect(errPromise).rejects.toThrow("Invalid params");

    await expect(connection.request("textDocument/definition", {})).rejects.toThrow(
      "LSP request timed out",
    );
  });

  it("answers server-initiated requests automatically and via registered handlers", async () => {
    const { connection, serverToClient, clientToServer } = createPairedConnection();
    disposables.push(() => connection.dispose());

    connection.onRequest("workspace/applyEdit", () => ({ applied: true }));

    const sentPayloads: string[] = [];
    clientToServer.on("data", (chunk: Buffer) => {
      sentPayloads.push(chunk.toString("utf8"));
    });

    serverToClient.write(
      encodeLspMessage({
        jsonrpc: "2.0",
        id: 10,
        method: "client/registerCapability",
        params: { registrations: [] },
      }),
    );
    serverToClient.write(
      encodeLspMessage({
        jsonrpc: "2.0",
        id: 11,
        method: "workspace/applyEdit",
        params: {},
      }),
    );

    await new Promise((r) => setTimeout(r, 30));
    const joined = sentPayloads.join("");
    expect(joined).toContain('{"jsonrpc":"2.0","id":10,"result":null}');
    expect(joined).toContain('{"jsonrpc":"2.0","id":11,"result":{"applied":true}}');
  });
});
