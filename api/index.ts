import type { IncomingMessage, ServerResponse } from 'http';
import { createApiApp } from '../server/app';

const app = createApiApp();

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      setImmediate(() => {
        const pendingLog = (
          res as ServerResponse & { locals?: { _logPromise?: Promise<void> } }
        ).locals?._logPromise;
        if (pendingLog) {
          pendingLog.finally(() => resolve());
        } else {
          resolve();
        }
      });
    };
    res.once('finish', done);
    res.once('close', done);
    app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
  });
}
