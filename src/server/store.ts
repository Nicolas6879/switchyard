export interface RedisLike {
  get(key: string): Promise<string | undefined | null>;
  set(key: string, value: string): Promise<unknown>;
  incrBy(key: string, value: number): Promise<number>;
  hIncrBy(key: string, field: string, value: number): Promise<number>;
  hSet(key: string, fieldValues: Record<string, string>): Promise<unknown>;
  hGetAll(key: string): Promise<Record<string, string>>;
  zAdd(key: string, ...members: Array<{ member: string; score: number }>): Promise<unknown>;
  zRange(
    key: string,
    start: number,
    stop: number,
    options?: { by?: 'rank' | 'score'; reverse?: boolean }
  ): Promise<Array<{ member: string; score: number }>>;
  zScore(key: string, member: string): Promise<number | undefined | null>;
  zCard(key: string): Promise<number>;
}

export interface RedditLike {
  getCurrentUsername(): Promise<string | undefined | null>;
  getSnoovatarUrl?(username: string): Promise<string | undefined | null>;
  submitComment(params: { id: string; text: string }): Promise<{ id: string }>;
  submitCustomPost(params: { subredditName: string; title: string }): Promise<{ id: string }>;
}

export interface RequestContext {
  postId: string;
  subredditName: string;
}

export interface ServerDeps {
  redis: RedisLike;
  reddit: RedditLike;
  getContext: () => RequestContext;
  now?: () => Date;
}

/**
 * Fully compliant in-memory Redis implementation for local dev preview & deterministic tests.
 */
export class MemoryRedis implements RedisLike {
  private kv = new Map<string, string>();
  private hashes = new Map<string, Map<string, string>>();
  private zsets = new Map<string, Map<string, number>>();

  async get(key: string): Promise<string | undefined> {
    return this.kv.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    this.kv.set(key, String(value));
  }

  async incrBy(key: string, value: number): Promise<number> {
    const next = Number(this.kv.get(key) ?? '0') + value;
    this.kv.set(key, String(next));
    return next;
  }

  async hIncrBy(key: string, field: string, value: number): Promise<number> {
    let h = this.hashes.get(key);
    if (!h) {
      h = new Map();
      this.hashes.set(key, h);
    }
    const next = Number(h.get(field) ?? '0') + value;
    h.set(field, String(next));
    return next;
  }

  async hSet(key: string, fieldValues: Record<string, string>): Promise<void> {
    let h = this.hashes.get(key);
    if (!h) {
      h = new Map();
      this.hashes.set(key, h);
    }
    for (const [f, v] of Object.entries(fieldValues)) {
      h.set(f, String(v));
    }
  }

  async hGetAll(key: string): Promise<Record<string, string>> {
    const h = this.hashes.get(key);
    if (!h) return {};
    return Object.fromEntries(h.entries());
  }

  async zAdd(key: string, ...members: Array<{ member: string; score: number }>): Promise<void> {
    let z = this.zsets.get(key);
    if (!z) {
      z = new Map();
      this.zsets.set(key, z);
    }
    for (const m of members) {
      z.set(m.member, m.score);
    }
  }

  async zRange(
    key: string,
    start: number,
    stop: number,
    options?: { by?: 'rank' | 'score'; reverse?: boolean }
  ): Promise<Array<{ member: string; score: number }>> {
    const z = this.zsets.get(key);
    if (!z) return [];
    const arr = Array.from(z.entries()).map(([member, score]) => ({ member, score }));
    arr.sort((a, b) => (options?.reverse ? b.score - a.score : a.score - b.score));
    const end = stop < 0 ? arr.length + stop + 1 : stop + 1;
    return arr.slice(start, end);
  }

  async zScore(key: string, member: string): Promise<number | undefined> {
    return this.zsets.get(key)?.get(member);
  }

  async zCard(key: string): Promise<number> {
    return this.zsets.get(key)?.size ?? 0;
  }
}
