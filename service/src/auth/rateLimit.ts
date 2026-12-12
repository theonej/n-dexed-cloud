// Fixed-window counters kept in memory. They limit each task separately, so
// with N tasks the effective limit is up to N times higher; put AWS WAF rate
// rules in front of the load balancer for a global limit.

import { tooManyRequests } from '../errors.js';

export class RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  private readonly sweeper: NodeJS.Timeout;

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {
    this.sweeper = setInterval(() => this.sweep(), windowMs).unref();
  }

  /** Counts one event for key; throws 429 when the window is full. */
  hit(key: string, now = Date.now()): void {
    let w = this.windows.get(key);
    if (!w || w.resetAt <= now) {
      w = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, w);
    }
    w.count++;
    if (w.count > this.max) {
      throw tooManyRequests('too many attempts; try again later', Math.ceil((w.resetAt - now) / 1000));
    }
  }

  private sweep(now = Date.now()) {
    for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
  }

  close() {
    clearInterval(this.sweeper);
  }
}
