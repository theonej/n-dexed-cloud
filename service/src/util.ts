import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleepTimer } from 'node:timers/promises';

/** A random identifier with a type prefix, such as "mach_3f9c0a1b7d2e4c5f6a7b". */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(10).toString('hex')}`;
}

export function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export function nowIso(now = Date.now()): string {
  return new Date(now).toISOString();
}

/** UTC day bucket, "2026-12-12". */
export function dayPeriod(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** UTC hour bucket, "2026-12-12T13". */
export function hourPeriod(ms: number): string {
  return new Date(ms).toISOString().slice(0, 13);
}

/** Resolves after ms, or rejects early if signal aborts. */
export async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  await sleepTimer(ms, undefined, signal ? { signal } : undefined);
}

export function encodeCursor(key: Record<string, unknown> | undefined): string | null {
  return key ? Buffer.from(JSON.stringify(key)).toString('base64url') : null;
}

export function decodeCursor(cursor: string | undefined): Record<string, unknown> | undefined {
  if (!cursor) return undefined;
  try {
    const v: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  return undefined;
}
