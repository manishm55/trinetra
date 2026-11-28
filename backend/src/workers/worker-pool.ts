import { Worker } from 'worker_threads';
import * as path from 'path';

export class TriangulationWorkerPool {
  private worker: Worker | null = null;
  private requestId = 0;
  private pending = new Map<number, { resolve: (val: any) => void; reject: (err: any) => void }>();

  constructor() {
    this.initWorker();
  }

  private initWorker() {
    try {
      // In development ts-node runtime vs compiled JS runtime path handling
      const workerPath = path.extname(__filename) === '.ts'
        ? path.join(__dirname, 'triangulation-worker.ts')
        : path.join(__dirname, 'triangulation-worker.js');

      // Use ts-node loader if running TS file directly
      const execArgv = path.extname(__filename) === '.ts' ? ['-r', 'ts-node/register'] : [];

      this.worker = new Worker(workerPath, { execArgv });

      this.worker.on('message', (msg: { id: number; success: boolean; result?: any; error?: string }) => {
        const handler = this.pending.get(msg.id);
        if (handler) {
          this.pending.delete(msg.id);
          if (msg.success) {
            handler.resolve(msg.result);
          } else {
            handler.reject(new Error(msg.error || 'Worker computation error'));
          }
        }
      });

      this.worker.on('error', (err) => {
        console.error('[WORKER POOL ERROR]', err);
      });
    } catch (err) {
      console.warn('[WORKER POOL INIT WARNING] Falling back to synchronous processing:', err);
    }
  }

  public async computeTriangulation(payload: any): Promise<any> {
    if (!this.worker) {
      return null;
    }

    return new Promise((resolve, reject) => {
      const id = ++this.requestId;
      this.pending.set(id, { resolve, reject });
      this.worker?.postMessage({ type: 'triangulate', payload, id });
      
      // Fallback timeout after 5s
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('Triangulation worker timeout'));
        }
      }, 5000);
    });
  }
}

export const globalWorkerPool = new TriangulationWorkerPool();
