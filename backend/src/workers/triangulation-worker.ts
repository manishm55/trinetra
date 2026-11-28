import { parentPort } from 'worker_threads';
import { TriangulationEngine } from '../triangulation';
import { BearingData, Station } from '../types';

if (parentPort) {
  const engine = new TriangulationEngine();

  parentPort.on('message', (msg: { type: string; payload: any; id: number }) => {
    try {
      if (msg.type === 'triangulate') {
        const { bearings, stations, targetFreq, gridRadiusKm, gridSize, useEqualWeighting } = msg.payload;
        const result = engine.compute(bearings, stations, targetFreq, { gridRadiusKm, gridSize, useEqualWeighting });
        parentPort?.postMessage({ id: msg.id, success: true, result });
      } else {
        parentPort?.postMessage({ id: msg.id, success: false, error: 'Unknown operation type' });
      }
    } catch (err: any) {
      parentPort?.postMessage({ id: msg.id, success: false, error: err?.message || String(err) });
    }
  });
}
