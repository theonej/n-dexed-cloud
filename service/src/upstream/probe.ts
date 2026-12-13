import type { Machine } from '../db/machines.js';
import { type UpstreamClient, UpstreamError, isNoConnection, readBody } from './client.js';

/** noConnection: no connection could be made at all (see isNoConnection), or nothing answered in time. */
export type ProbeResult =
  | { ok: true; models: string[]; latencyMs: number }
  | { ok: false; error: string; noConnection?: boolean };

/**
 * Checks that a machine answers, accepts our credentials, and which model it
 * serves: GET /v1/models, which n-dexed answers without waiting for the
 * model to be free, so probing a busy machine is fine.
 */
export async function probeMachine(client: UpstreamClient, machine: Machine, timeoutMs: number): Promise<ProbeResult> {
  // Failing to decrypt credentials is our problem, not the machine's: it
  // throws, rather than count against the machine.
  const target = await client.target(machine);
  const started = Date.now();
  try {
    const res = await client.request(target, {
      method: 'GET',
      path: '/v1/models',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await readBody(res, 1 << 20);
    if (res.statusCode === 401 || res.statusCode === 403) {
      return { ok: false, error: `the machine rejected the credentials (HTTP ${res.statusCode})` };
    }
    if (res.statusCode !== 200) return { ok: false, error: `GET /v1/models answered HTTP ${res.statusCode}` };
    let models: string[];
    try {
      const parsed = JSON.parse(body.toString('utf8')) as { data?: { id?: unknown }[] };
      models = (parsed.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string');
    } catch {
      return { ok: false, error: 'GET /v1/models did not return JSON; is this an n-dexed server?' };
    }
    if (models.length === 0) return { ok: false, error: 'the machine reported no models' };
    return { ok: true, models, latencyMs: Date.now() - started };
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      return { ok: false, error: `no answer within ${timeoutMs} ms`, noConnection: true };
    }
    if (err instanceof UpstreamError) return { ok: false, error: err.message, noConnection: isNoConnection(err) };
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
