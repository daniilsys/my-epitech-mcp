import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Epitech } from "./api.ts";
import { EpitechClient } from "./client.ts";
import { ssoLogin } from "./sso.ts";
import { TokenStore, type TokenPair } from "./tokens.ts";

const env = process.env;
const expand = (p: string) => resolve(p.replace(/^~(?=$|\/)/, homedir()));
const dir = expand(env.MY_EPITECH_HOME ?? "~/.config/my-epitech");

export const settings = {
  dir,
  tokens: expand(env.MY_EPITECH_TOKENS ?? join(dir, "tokens.json")),
  session: expand(env.MY_EPITECH_SESSION ?? join(dir, "session.json")),
  audit: expand(env.MY_EPITECH_AUDIT ?? join(dir, "audit.jsonl")),
  timezone: env.TZ || "Europe/Paris",
  writes: env.MY_EPITECH_WRITES === "1",
  maxWrites: Number(env.MY_EPITECH_MAX_WRITES ?? 5),
};

export function open(): { tokens: TokenStore; client: EpitechClient; ep: Epitech } {
  const tokens = new TokenStore({ file: settings.tokens, sso: existsSync(settings.session) ? () => sso() : undefined });
  const client = new EpitechClient({ tokens });
  return { tokens, client, ep: new Epitech(client, { timezone: settings.timezone, auditFile: settings.audit }) };
}

export async function sso(headless = true): Promise<TokenPair> {
  const { chromium } = await import("playwright-core");
  return ssoLogin({ chromium, sessionFile: settings.session, headless });
}
