import http from "http";
import path from "path";
import child_process from "child_process";

export function checkDaemonHealth(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: "127.0.0.1",
        port,
        path: "/health",
        timeout: 1000,
      },
      (res) => {
        if (res.statusCode === 200) {
          resolve(true);
        } else {
          resolve(false);
        }
      }
    );

    req.on("error", () => {
      resolve(false);
    });

    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

export async function ensureDaemonRunning(
  port: number,
  secret: string
): Promise<void> {
  // Check if already running
  if (await checkDaemonHealth(port)) {
    return;
  }

  // Find daemon script path
  const daemonScript = path.join(__dirname, "daemon.js");

  // Spawn daemon detached so it survives the exit of any individual CLI session
  const daemon = child_process.spawn(process.execPath, [daemonScript], {
    detached: true,
    stdio: "ignore",
    env: {
      ...process.env,
      EXTENSION_SECRET: secret,
      EXTENSION_PORT: port.toString(),
    },
  });

  daemon.unref();

  // Wait for the daemon to start up and respond to /health
  const timeoutMs = 4000;
  const startTime = Date.now();

  while (Date.now() - startTime < timeoutMs) {
    await new Promise((res) => setTimeout(res, 100));
    if (await checkDaemonHealth(port)) {
      return;
    }
  }

  throw new Error(
    `Failed to start or connect to Browser Control Hub Daemon on port ${port} within ${timeoutMs}ms.`
  );
}
