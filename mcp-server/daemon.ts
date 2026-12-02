import http from "http";
import WebSocket from "ws";
import { URL } from "url";
import { isErrorMessage } from "./browser-api";
import type { ExtensionError, ExtensionMessage } from "@browser-control-mcp/common";

const DEFAULT_PORT = 8089;
const EXTENSION_RECONNECT_WAIT_MS = 2500;
const REQUEST_TIMEOUT_MS = 30000;

interface PendingRequest {
  clientWs: WebSocket;
  timer: NodeJS.Timeout;
}

export class HubDaemon {
  private port: number;
  private secret: string;
  private servers: http.Server[] = [];
  private wss: WebSocket.Server;
  private extensionWs: WebSocket | null = null;
  private clientSockets: Set<WebSocket> = new Set();
  private pendingRequests: Map<string, PendingRequest> = new Map();

  constructor(port: number = DEFAULT_PORT, secret: string) {
    this.port = port;
    this.secret = secret;
    this.wss = new WebSocket.Server({ noServer: true });
    this.setupWss();
  }

  private setupWss() {
    this.wss.on("connection", (ws, request) => {
      const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
      if (url.pathname === "/client") {
        this.handleClientConnection(ws);
      } else {
        this.handleExtensionConnection(ws);
      }
    });
  }

  private handleExtensionConnection(ws: WebSocket) {
    if (this.extensionWs && this.extensionWs.readyState === WebSocket.OPEN) {
      try {
        this.extensionWs.close();
      } catch (e) {
        // Ignore
      }
    }
    this.extensionWs = ws;
    console.error("Browser extension connected to hub daemon");

    ws.on("message", (data) => {
      try {
        const decoded = JSON.parse(data.toString());
        const correlationId = isErrorMessage(decoded)
          ? decoded.correlationId
          : decoded.payload?.correlationId;

        if (correlationId && this.pendingRequests.has(correlationId)) {
          const { clientWs, timer } = this.pendingRequests.get(correlationId)!;
          clearTimeout(timer);
          this.pendingRequests.delete(correlationId);

          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(data.toString());
          }
        }
      } catch (err) {
        console.error("Error handling message from extension:", err);
      }
    });

    ws.on("close", () => {
      console.error("Browser extension disconnected from hub daemon");
      if (this.extensionWs === ws) {
        this.extensionWs = null;
      }
    });

    ws.on("error", (err) => {
      console.error("Extension WebSocket error:", err);
    });
  }

  private handleClientConnection(ws: WebSocket) {
    this.clientSockets.add(ws);
    console.error(`CLI client connected (total active clients: ${this.clientSockets.size})`);

    ws.on("message", async (data) => {
      try {
        const messageStr = data.toString();
        const parsed = JSON.parse(messageStr);
        const correlationId = parsed.payload?.correlationId || parsed.correlationId;

        if (!correlationId) {
          console.error("Client message missing correlationId");
          return;
        }

        // Check if extension is connected
        if (!this.extensionWs || this.extensionWs.readyState !== WebSocket.OPEN) {
          // Wait briefly in case the extension is reconnecting
          const connected = await this.waitForExtension(EXTENSION_RECONNECT_WAIT_MS);
          if (!connected) {
            const errorMsg: ExtensionError = {
              correlationId,
              errorMessage:
                "Browser extension is not connected to the daemon. Ensure Firefox is open with the Browser Control extension enabled.",
            };
            ws.send(JSON.stringify(errorMsg));
            return;
          }
        }

        // Register pending request with a timeout
        const timer = setTimeout(() => {
          this.pendingRequests.delete(correlationId);
          if (ws.readyState === WebSocket.OPEN) {
            const timeoutError: ExtensionError = {
              correlationId,
              errorMessage: "Timed out waiting for browser extension response",
            };
            ws.send(JSON.stringify(timeoutError));
          }
        }, REQUEST_TIMEOUT_MS);

        this.pendingRequests.set(correlationId, { clientWs: ws, timer });

        // Forward to the extension
        this.extensionWs!.send(messageStr);
      } catch (err) {
        console.error("Error handling client message:", err);
      }
    });

    ws.on("close", () => {
      this.clientSockets.delete(ws);
      console.error(`CLI client disconnected (remaining: ${this.clientSockets.size})`);
      // Clean up any pending requests from this client
      for (const [id, req] of this.pendingRequests.entries()) {
        if (req.clientWs === ws) {
          clearTimeout(req.timer);
          this.pendingRequests.delete(id);
        }
      }
    });

    ws.on("error", (err) => {
      console.error("Client WebSocket error:", err);
    });
  }

  private async waitForExtension(timeoutMs: number): Promise<boolean> {
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      if (this.extensionWs && this.extensionWs.readyState === WebSocket.OPEN) {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  }

  public async start(): Promise<void> {
    const hosts = process.env.CONTAINERIZED ? ["0.0.0.0"] : ["127.0.0.1", "::1"];

    for (const host of hosts) {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

        if (url.pathname === "/health") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
          });
          res.end(
            JSON.stringify({
              status: "ok",
              port: this.port,
              extensionConnected:
                this.extensionWs !== null && this.extensionWs.readyState === WebSocket.OPEN,
              clientsCount: this.clientSockets.size,
            })
          );
          return;
        }

        res.writeHead(404);
        res.end("Not Found");
      });

      server.on("upgrade", (request, socket, head) => {
        const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);

        // If connecting to /client, authenticate with secret
        if (url.pathname === "/client") {
          const clientSecret = url.searchParams.get("secret");
          if (!clientSecret || clientSecret !== this.secret) {
            socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
            socket.destroy();
            return;
          }
        }

        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.wss.emit("connection", ws, request);
        });
      });

      await new Promise<void>((resolve, reject) => {
        server.once("error", (err: NodeJS.ErrnoException) => {
          // If IPv6 is not available on host, ignore EADDRNOTAVAIL / EAFNOSUPPORT
          if (host === "::1" && (err.code === "EADDRNOTAVAIL" || err.code === "EAFNOSUPPORT")) {
            console.error("IPv6 (::1) not available on host, skipping");
            resolve();
          } else {
            reject(err);
          }
        });

        server.listen(this.port, host, () => {
          console.error(`Hub daemon listening on ${host}:${this.port}`);
          this.servers.push(server);
          resolve();
        });
      });
    }
  }

  public close(): void {
    for (const server of this.servers) {
      server.close();
    }
    this.servers = [];
    this.wss.close();
  }
}

// Standalone execution entrypoint
if (require.main === module) {
  const secret = process.env.EXTENSION_SECRET;
  const port = process.env.EXTENSION_PORT
    ? parseInt(process.env.EXTENSION_PORT, 10)
    : DEFAULT_PORT;

  if (!secret) {
    console.error("Error: EXTENSION_SECRET environment variable is required to start the daemon.");
    process.exit(1);
  }

  const daemon = new HubDaemon(port, secret);
  daemon
    .start()
    .then(() => {
      console.error(`Browser Control Hub Daemon running on port ${port}`);
    })
    .catch((err) => {
      console.error("Failed to start Hub Daemon:", err);
      process.exit(1);
    });

  const shutdown = () => {
    daemon.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
