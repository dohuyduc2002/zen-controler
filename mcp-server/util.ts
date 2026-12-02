import * as net from 'net';

export const DEFAULT_WS_PORT = 8089;

export function isPortInUseOnHost(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();

    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        resolve(true);
      } else {
        // EADDRNOTAVAIL or EAFNOSUPPORT means the host (e.g. ::1 on IPv4-only systems)
        // is not configured, so it is not in use by another process.
        resolve(false);
      }
    });

    server.once('listening', () => {
      server.close(() => {
        resolve(false);
      });
    });

    server.listen(port, host);
  });
}

export async function isPortAvailable(port: number, hosts: string[]): Promise<boolean> {
  for (const host of hosts) {
    const inUse = await isPortInUseOnHost(port, host);
    if (inUse) {
      return false;
    }
  }
  return true;
}

export async function isPortInUse(port: number, hosts?: string[]): Promise<boolean> {
  const targetHosts = hosts || (process.env.CONTAINERIZED ? ["0.0.0.0"] : ["127.0.0.1", "::1"]);
  const available = await isPortAvailable(port, targetHosts);
  return !available;
}
