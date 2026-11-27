#!/usr/bin/env node
/**
 * my-epitech login            paste localStorage['@account'] from a logged-in my.epitech.eu tab (stdin)
 * my-epitech login --browser  log in with Microsoft in a visible browser (MFA ok, tick "stay signed in"):
 *                             saves the Microsoft session for silent re-logins, and the tokens
 * my-epitech import-session <file>   reuse a saved session (epiplan's session.json), then log in silently
 * my-epitech sso              silent Microsoft re-login now
 * my-epitech status           token state (never the tokens)
 * my-epitech keepalive        refresh if the access token has less than 3 h left (cron)
 * my-epitech serve            MCP server on stdio
 * my-epitech <tool> [json]    run a read tool, or the dry run of a write tool, e.g.
 *                             my-epitech epitech_moulinette_results '{"failing_only":true}'
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { open, settings, sso } from "./config.ts";
import { readSession } from "./sso.ts";
import { TOOLS } from "./tools.ts";
import { decodeClaims, parseAccount } from "./tokens.ts";

const [cmd, arg] = process.argv.slice(2);

async function main() {
  const { tokens, ep } = open();
  switch (cmd) {
    case "login": {
      if (arg === "--browser") {
        mkdirSync(dirname(settings.session), { recursive: true, mode: 0o700 });
        process.stderr.write("Log in in the browser window (tick \"Stay signed in\")...\n");
        tokens.write(await sso(false));
        return console.log(`OK: session in ${settings.session}, tokens in ${settings.tokens}`);
      }
      if (process.stdin.isTTY) process.stderr.write("On my.epitech.eu (logged in), DevTools console:\n  copy(localStorage['@account']); localStorage.removeItem('@account')\nthen paste here and press Ctrl-D.\n");
      const pair = parseAccount(readFileSync(0, "utf8"));
      tokens.write({ access_token: pair.access_token || "x.e30.x", refresh_token: pair.refresh_token });
      const fresh = await tokens.refresh();
      const c = decodeClaims(fresh.access_token);
      console.log(`OK: ${c?.cursus} semester ${c?.semester}, tokens in ${settings.tokens}`);
      return;
    }
    case "import-session": {
      if (!arg) throw new Error("usage: my-epitech import-session <session.json>");
      readSession(arg);
      mkdirSync(dirname(settings.session), { recursive: true, mode: 0o700 });
      copyFileSync(arg, settings.session);
      chmodSync(settings.session, 0o600);
      tokens.write(await sso());
      return console.log(`OK: session in ${settings.session}, silent login works, tokens in ${settings.tokens}`);
    }
    case "sso": {
      tokens.write(await sso());
      return console.log("tokens renewed through Microsoft SSO");
    }
    case "status": {
      if (!tokens.exists()) return console.log(`no token file (${settings.tokens}): run \`my-epitech login\``);
      const ttl = tokens.accessTtlSeconds();
      const t = tokens.read();
      console.log(JSON.stringify({ file: settings.tokens, access_ttl_min: ttl === null ? null : Math.round(ttl / 60), updated_at: t.updated_at ?? null, microsoft_session: existsSync(settings.session) }));
      return;
    }
    case "keepalive": {
      const did = await tokens.keepAlive();
      console.log(did ? "refreshed" : "still valid");
      return;
    }
    case "serve":
      await import("./server.ts").then(async (m) => {
        const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
        await m.buildServer().connect(new StdioServerTransport());
      });
      return;
    default: {
      const t = TOOLS.find((x) => x.name === cmd || x.name === `epitech_${cmd}`);
      if (!t) {
        console.log(readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]!.replace(/^#!.*\n\/\*\*\n/, "").replace(/^ \* ?/gm, ""));
        console.log(`tools: ${TOOLS.map((x) => x.name).join(", ")}`);
        process.exitCode = cmd ? 1 : 0;
        return;
      }
      const input = arg ? JSON.parse(arg) : {};
      const out = t.kind === "read" ? await t.run(ep, input) : { dry_run: true, ...((await t.check(ep, input)) as object) };
      console.log(JSON.stringify(out, null, 1));
    }
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
