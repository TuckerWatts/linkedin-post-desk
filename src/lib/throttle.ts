// Sign-in throttling: a few wrong passwords from one address lock it out for a while.
//
// In memory and per server instance, which is enough for a single-admin app: it slows down guessing, it doesn't
// replace a strong ADMIN_PASSWORD. Pure apart from the clock, which callers can pass in, so it is tested directly.

export type ThrottleOptions = {
  /** Wrong tries allowed inside one window before the address is locked out. */
  maxFailures: number;
  /** How long failures are remembered, counted from the first one in the window. */
  windowMs: number;
  /** How long a locked-out address waits, counted from the failure that locked it. */
  lockoutMs: number;
  /** Most addresses remembered at once; the oldest are forgotten first, so the map can't grow without limit. */
  maxEntries: number;
};

export const LOGIN_THROTTLE: ThrottleOptions = {
  maxFailures: 5,
  windowMs: 15 * 60 * 1000,
  lockoutMs: 5 * 60 * 1000,
  maxEntries: 1000,
};

type Entry = { failures: number; firstAt: number; lockedUntil: number };

export type ThrottleCheck = { allowed: true } | { allowed: false; retryAfterMs: number };

export class LoginThrottle {
  private entries = new Map<string, Entry>();

  constructor(private readonly opts: ThrottleOptions = LOGIN_THROTTLE) {}

  /** Whether `key` may try now. A lockout that has run out, or a window that has passed, starts afresh. */
  check(key: string, now = Date.now()): ThrottleCheck {
    const e = this.current(key, now);
    if (e && e.lockedUntil > now) return { allowed: false, retryAfterMs: e.lockedUntil - now };
    return { allowed: true };
  }

  /** Records a wrong try. Returns the check that now applies, so the caller can answer 429 on the locking try. */
  fail(key: string, now = Date.now()): ThrottleCheck {
    const e = this.current(key, now) ?? { failures: 0, firstAt: now, lockedUntil: 0 };
    e.failures += 1;
    if (e.failures >= this.opts.maxFailures) e.lockedUntil = now + this.opts.lockoutMs;
    // Re-insert so the Map's order is "least recently failed first", which is what eviction removes.
    this.entries.delete(key);
    this.entries.set(key, e);
    this.evict();
    return this.check(key, now);
  }

  /** A right password clears the address's history. */
  succeed(key: string) {
    this.entries.delete(key);
  }

  get size() {
    return this.entries.size;
  }

  /** The entry for `key`, or nothing once both its window and any lockout are over. */
  private current(key: string, now: number): Entry | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    const windowOver = now - e.firstAt >= this.opts.windowMs;
    const lockOver = e.lockedUntil <= now;
    // A lockout that ran out also forgets its failures: otherwise the next single wrong try would lock again.
    if ((windowOver && lockOver) || (e.lockedUntil > 0 && lockOver)) {
      this.entries.delete(key);
      return undefined;
    }
    return e;
  }

  private evict() {
    while (this.entries.size > this.opts.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

/**
 * The address a sign-in comes from. Behind a proxy (Vercel, Fly, most hosts) the client is the first entry of
 * X-Forwarded-For; X-Real-IP is the fallback some proxies send instead. Anything unusable reads as "unknown",
 * so those requests share one bucket rather than each getting a fresh one.
 */
export function clientKey(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = headers.get("x-real-ip")?.trim();
  const ip = forwarded || real || "";
  return /^[0-9a-f.:]{2,45}$/i.test(ip) ? ip.toLowerCase() : "unknown";
}

/** "Wait 4 minutes." for a lockout message; never "0 minutes". */
export function waitMessage(retryAfterMs: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60_000));
  return `Too many tries. Wait ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`;
}
