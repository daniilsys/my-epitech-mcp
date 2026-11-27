import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BASE = "https://my.epitech.eu/api";

export function jwt(claims: Record<string, unknown>): string {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "none" })}.${b(claims)}.sig`;
}

export const ME = "student.me@epitech.eu";

export function access(expInSec: number, now = Date.now()): string {
  return jwt({ login: ME, cursus: "PGE", semester: 1, tekYear: 1, promotion: 2031, cursusSchoolYear: 2026, exp: Math.floor(now / 1000) + expInSec });
}

export function tmpFile(name = "tokens.json"): string {
  return join(mkdtempSync(join(tmpdir(), "my-epitech-")), name);
}

type Handler = (req: { method: string; path: string; query: URLSearchParams; body: unknown; auth: string | null }) => { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;

export function fakeApi(routes: Record<string, Handler | unknown>) {
  const calls: { method: string; path: string; query: string; auth: string | null }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname.replace(/^\/api/, "");
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? null;
    calls.push({ method, path, query: url.search, auth });
    const route = routes[`${method} ${path}`];
    if (route === undefined) return new Response(JSON.stringify({ statusCode: 404, message: "Cannot GET" }), { status: 404 });
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const out = typeof route === "function" ? (route as Handler)({ method, path, query: url.searchParams, body, auth }) : { body: route };
    const status = out?.status ?? 200;
    return new Response(out?.body === undefined ? "" : JSON.stringify(out.body), { status, headers: { "content-type": "application/json", ...(out?.headers ?? {}) } });
  }) as typeof fetch;
  return { fetch: f, calls };
}
