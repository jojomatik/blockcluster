/**
 * Limits failed attempts per key within a sliding window.
 */
export class FailureRateLimiter {
  private readonly failures = new Map<string, number[]>();

  constructor(
    private readonly maxFailures: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const recent = (this.failures.get(key) ?? []).filter(
      (time) => time > cutoff,
    );
    if (recent.length === 0) this.failures.delete(key);
    else this.failures.set(key, recent);
    return recent;
  }

  /** Whether further attempts for this key are currently blocked. */
  isLimited(key: string): boolean {
    return this.recent(key).length >= this.maxFailures;
  }

  /** Records a failed attempt. */
  fail(key: string): void {
    const recent = this.recent(key);
    recent.push(this.now());
    this.failures.set(key, recent);
  }

  /** Clears the failures of a key, e.g. after a successful login. */
  reset(key: string): void {
    this.failures.delete(key);
  }
}
