import { AuthExpiredError, BASE_URL, decodeClaims, type AccessClaims, type TokenStore } from "./tokens.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;
  constructor(status: number, detail: string, path: string) {
    super(`HTTP ${status} on ${path}: ${detail}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export type Query = Record<string, string | number | boolean | undefined | (string | number)[]>;

export interface ClientOptions {
  tokens: TokenStore;
  fetch?: typeof fetch;
  baseUrl?: string;
  minGapMs?: number;
  timeoutMs?: number;
}

const RETRY_STATUS = new Set([429, 502, 503, 504]);

export class EpitechClient {
  readonly tokens: TokenStore;
  private readonly fetch: typeof fetch;
  private readonly baseUrl: string;
  private readonly minGapMs: number;
  private readonly timeoutMs: number;
  private last = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(o: ClientOptions) {
    this.tokens = o.tokens;
    this.fetch = o.fetch ?? fetch;
    this.baseUrl = o.baseUrl ?? BASE_URL;
    this.minGapMs = o.minGapMs ?? 120;
    this.timeoutMs = o.timeoutMs ?? 20_000;
  }

  async claims(): Promise<AccessClaims> {
    const c = decodeClaims(await this.tokens.access());
    if (!c) throw new AuthExpiredError("unreadable access token");
    return c;
  }

  get<T = unknown>(path: string, query?: Query): Promise<T> {
    return this.request<T>("GET", path, { query });
  }

  post<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>("POST", path, { body });
  }

  delete<T = unknown>(path: string): Promise<T> {
    return this.request<T>("DELETE", path, {});
  }

  async request<T>(method: string, path: string, o: { query?: Query; body?: unknown }): Promise<T> {
    let token = await this.tokens.access();
    let res = await this.send(method, path, o, token);
    if (res.status === 401) {
      token = (await this.tokens.refresh(this.tokens.read().refresh_token)).access_token;
      res = await this.send(method, path, o, token);
    }
    if (RETRY_STATUS.has(res.status)) {
      const wait = Math.min(Number(res.headers.get("retry-after")) * 1000 || 2000, 10_000);
      await new Promise((r) => setTimeout(r, wait));
      res = await this.send(method, path, o, token);
    }
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 401) throw new AuthExpiredError("access token refused after refresh");
      throw new ApiError(res.status, nestMessage(text), path);
    }
    if (!text) return null as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as T;
    }
  }

  private send(method: string, path: string, o: { query?: Query; body?: unknown }, token: string): Promise<Response> {
    const run = async () => {
      const gap = this.last + this.minGapMs - Date.now();
      if (gap > 0) await new Promise((r) => setTimeout(r, gap));
      this.last = Date.now();
      const headers: Record<string, string> = { Accept: "application/json", Authorization: `Bearer ${token}` };
      let body: string | undefined;
      if (o.body !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(o.body);
      }
      try {
        return await this.fetch(this.baseUrl + path + queryString(o.query), {
          method,
          headers,
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        throw new Error(`my.epitech.eu unreachable (${method} ${path}): ${(e as Error).message}`);
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}

export function queryString(q?: Query): string {
  if (!q) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) for (const x of v) sp.append(k, String(x));
    else sp.append(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

function nestMessage(text: string): string {
  try {
    const j = JSON.parse(text) as { message?: unknown };
    const m = Array.isArray(j.message) ? j.message.join("; ") : j.message;
    if (typeof m === "string" && m) return m.trim().slice(0, 300);
  } catch {
    /* not JSON */
  }
  return text.slice(0, 300) || "no body";
}
