/**
 * Internal my.epitech.eu tokens. The refresh token rotates on every refresh and dies after a few
 * days unused, so the holder must refresh regularly (keepAlive). The file is shared by every
 * process using it: refreshes are serialised by a lock file.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const BASE_URL = "https://my.epitech.eu/api";

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  updated_at?: string;
}

export class AuthExpiredError extends Error {
  constructor(reason: string) {
    super(`my.epitech.eu: login needed (${reason}). Run \`my-epitech login\` again.`);
    this.name = "AuthExpiredError";
  }
}

export interface AccessClaims {
  login: string;
  firstname?: string;
  lastname?: string;
  cursus: string;
  semester: number;
  semesterId?: number;
  tekYear: number;
  promotion: number;
  cursusSchoolYear: number;
  roles?: string[];
  cities?: { id: number; code: string; name: string; timezone: string }[];
  exp: number;
  iat?: number;
}

export function decodeClaims(token: string): AccessClaims | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as AccessClaims;
  } catch {
    return null;
  }
}

export function parseAccount(raw: string): TokenPair {
  let v: unknown;
  try {
    v = JSON.parse(raw.trim());
    if (typeof v === "string") v = JSON.parse(v);
  } catch {
    throw new Error("not JSON: paste the value of localStorage['@account']");
  }
  const o = v as Record<string, unknown>;
  const access = (o.access_token ?? o.token) as unknown;
  const refresh = o.refresh_token as unknown;
  if (typeof refresh !== "string" || refresh.length < 20) throw new Error("no refresh_token in the pasted value");
  return { access_token: typeof access === "string" ? access : "", refresh_token: refresh };
}

type Fetch = typeof fetch;

export interface TokenStoreOptions {
  file: string;
  fetch?: Fetch;
  now?: () => number;
  marginMs?: number;
  baseUrl?: string;
  sso?: () => Promise<TokenPair>;
}

const LOCK_STALE_MS = 150_000;

export class TokenStore {
  readonly file: string;
  private readonly fetch: Fetch;
  private readonly now: () => number;
  private readonly marginMs: number;
  private readonly baseUrl: string;
  private readonly sso?: () => Promise<TokenPair>;
  private inflight?: Promise<TokenPair>;

  constructor(o: TokenStoreOptions) {
    this.file = o.file;
    this.fetch = o.fetch ?? fetch;
    this.now = o.now ?? Date.now;
    this.marginMs = o.marginMs ?? 10 * 60_000;
    this.baseUrl = o.baseUrl ?? BASE_URL;
    this.sso = o.sso;
  }

  exists(): boolean {
    return existsSync(this.file);
  }

  read(): TokenPair {
    if (!existsSync(this.file)) throw new AuthExpiredError("no token file");
    const mode = statSync(this.file).mode;
    if (mode & 0o077) throw new Error(`${this.file} is readable by others: chmod 600 it`);
    try {
      const t = JSON.parse(readFileSync(this.file, "utf8")) as TokenPair;
      if (!t.refresh_token) throw new Error();
      return t;
    } catch {
      throw new Error(`${this.file}: invalid token file (content not shown)`);
    }
  }

  write(t: TokenPair): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ access_token: t.access_token, refresh_token: t.refresh_token, updated_at: new Date(this.now()).toISOString() }), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  accessTtlSeconds(): number | null {
    const c = decodeClaims(this.read().access_token);
    return c ? Math.round(c.exp - this.now() / 1000) : null;
  }

  async access(): Promise<string> {
    if (!this.exists() && this.sso) return (await this.refresh()).access_token;
    const t = this.read();
    const c = decodeClaims(t.access_token);
    if (c && c.exp * 1000 - this.now() > this.marginMs) return t.access_token;
    return (await this.refresh(t.refresh_token)).access_token;
  }

  refresh(stale?: string): Promise<TokenPair> {
    this.inflight ??= this.doRefresh(stale).finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async doRefresh(stale?: string): Promise<TokenPair> {
    const release = await this.lock();
    try {
      const current = this.exists() ? this.read() : null;
      if (current && stale && current.refresh_token !== stale) {
        const c = decodeClaims(current.access_token);
        if (c && c.exp * 1000 - this.now() > this.marginMs) return current;
      }
      let pair: TokenPair;
      try {
        if (!current) throw new AuthExpiredError("no token file");
        pair = await this.apiRefresh(current.refresh_token);
      } catch (e) {
        if (!(e instanceof AuthExpiredError) || !this.sso) throw e;
        try {
          pair = await this.sso();
        } catch (ssoError) {
          throw new AuthExpiredError(`refresh token dead and Microsoft SSO failed: ${(ssoError as Error).message}`);
        }
      }
      this.write(pair);
      return pair;
    } finally {
      release();
    }
  }

  private async apiRefresh(refreshToken: string): Promise<TokenPair> {
    let res: Response;
    try {
      res = await this.fetch(`${this.baseUrl}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new Error(`my.epitech.eu unreachable during refresh: ${(e as Error).message}`);
    }
    if (res.status === 401 || res.status === 403) throw new AuthExpiredError("refresh token expired or revoked");
    if (!res.ok) throw new Error(`refresh failed: HTTP ${res.status}`);
    const body = (await res.json()) as Partial<TokenPair>;
    if (!body.access_token || !body.refresh_token) throw new Error("refresh answered without tokens");
    return { access_token: body.access_token, refresh_token: body.refresh_token };
  }

  private async lock(): Promise<() => void> {
    const path = `${this.file}.lock`;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const deadline = this.now() + 180_000;
    for (;;) {
      try {
        closeSync(openSync(path, "wx", 0o600));
        return () => rmSync(path, { force: true });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        try {
          if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) rmSync(path, { force: true });
        } catch {
          /* removed meanwhile */
        }
        if (this.now() > deadline) throw new Error("token lock busy");
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }

  async keepAlive(minTtlMs = 3 * 3600_000): Promise<boolean> {
    if (!this.exists() && this.sso) {
      await this.refresh();
      return true;
    }
    const t = this.read();
    const c = decodeClaims(t.access_token);
    if (c && c.exp * 1000 - this.now() > minTtlMs) return false;
    await this.refresh(t.refresh_token);
    return true;
  }
}
