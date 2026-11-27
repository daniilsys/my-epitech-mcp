/**
 * Microsoft SSO as epiplan does it: the saved browser session (storageState; epiplan's
 * session.json works as is) is replayed headless to get fresh tokens. Treat it like a password.
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { BrowserType } from "playwright-core";
import type { TokenPair } from "./tokens.ts";

const SITE = "https://my.epitech.eu";
const AUTH_PATHS = ["/api/auth/token", "/api/auth/refresh"];

export interface SsoOptions {
  chromium: BrowserType;
  sessionFile: string;
  headless?: boolean;
  timeoutMs?: number;
}

type StorageState = { cookies: unknown[]; origins: { origin: string; localStorage: { name: string; value: string }[] }[] };

export function readSession(file: string): StorageState {
  if (statSync(file).mode & 0o077) throw new Error(`${file} is readable by others: chmod 600 it`);
  const s = JSON.parse(readFileSync(file, "utf8")) as StorageState;
  if (!Array.isArray(s.cookies) || !Array.isArray(s.origins)) throw new Error(`${file}: not a browser session (storageState)`);
  return s;
}

function writeSession(file: string, s: unknown) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
  renameSync(tmp, file);
}

export async function ssoLogin(o: SsoOptions): Promise<TokenPair> {
  const interactive = o.headless === false;
  let state: StorageState | undefined;
  if (existsSync(o.sessionFile)) {
    state = readSession(o.sessionFile);
    for (const origin of state.origins) origin.localStorage = origin.localStorage.filter((i) => i.name !== "@account");
  } else if (!interactive) {
    throw new Error(`no Microsoft session (${o.sessionFile}): log in once with \`my-epitech login --browser\``);
  }

  const browser = await o.chromium.launch({ headless: !interactive, args: ["--disable-dev-shm-usage"] });
  try {
    const ctx = await browser.newContext(state ? { storageState: state as never } : {});
    const page = await ctx.newPage();
    let found: TokenPair | undefined;
    page.on("response", async (r) => {
      const url = new URL(r.url());
      if (r.request().method() !== "POST" || url.origin !== SITE || !AUTH_PATHS.includes(url.pathname)) return;
      try {
        const body = (await r.json()) as Partial<TokenPair>;
        if (body.access_token && body.refresh_token) found = { access_token: body.access_token, refresh_token: body.refresh_token };
      } catch {}
    });
    await page.goto(SITE, { waitUntil: "domcontentloaded" });
    const deadline = Date.now() + (o.timeoutMs ?? (interactive ? 600_000 : 45_000));
    let clicked = false;
    while (!found && Date.now() < deadline) {
      if (!clicked && !interactive) {
        const btn = page.getByText("Office 365", { exact: false });
        if (await btn.count()) {
          await btn.first().click();
          clicked = true;
        }
      }
      await page.waitForTimeout(250);
    }
    if (!found) {
      const where = page.url().split("?")[0];
      throw new Error(interactive ? "no login seen before the timeout" : `silent login failed (page: ${where}): Microsoft session expired, log in again with \`my-epitech login --browser\``);
    }
    writeSession(o.sessionFile, await ctx.storageState());
    return found;
  } finally {
    await browser.close();
  }
}
