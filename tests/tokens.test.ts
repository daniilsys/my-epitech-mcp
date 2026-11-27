import assert from "node:assert/strict";
import { chmodSync, statSync } from "node:fs";
import { describe, it } from "node:test";
import { AuthExpiredError, TokenStore, decodeClaims, parseAccount } from "../src/tokens.ts";
import { ME, access, fakeApi, tmpFile } from "./helpers.ts";

describe("parseAccount", () => {
  it("reads the SPA's @account value", () => {
    const p = parseAccount(JSON.stringify({ token: "a.b.c", refresh_token: "r".repeat(128) }));
    assert.equal(p.access_token, "a.b.c");
    assert.equal(p.refresh_token.length, 128);
  });
  it("accepts a double-encoded string and an access_token pair", () => {
    const inner = JSON.stringify({ access_token: "x", refresh_token: "r".repeat(40) });
    assert.equal(parseAccount(JSON.stringify(inner)).access_token, "x");
  });
  it("refuses junk without echoing it", () => {
    assert.throws(() => parseAccount("secret-value"), (e: Error) => !e.message.includes("secret-value"));
    assert.throws(() => parseAccount("{}"), /refresh_token/);
  });
});

describe("TokenStore", () => {
  const setup = (expIn: number, routes: Record<string, unknown>) => {
    const file = tmpFile();
    const api = fakeApi(routes);
    const store = new TokenStore({ file, fetch: api.fetch });
    store.write({ access_token: access(expIn), refresh_token: "old-refresh-token-0000000000" });
    return { file, api, store };
  };

  it("writes the file 0600 and refuses a readable one", () => {
    const { file, store } = setup(3600, {});
    assert.equal(statSync(file).mode & 0o777, 0o600);
    chmodSync(file, 0o644);
    assert.throws(() => store.read(), /chmod 600/);
  });

  it("returns a valid access token without refreshing", async () => {
    const { store, api } = setup(3600, {});
    assert.equal(decodeClaims(await store.access())?.login, ME);
    assert.equal(api.calls.length, 0);
  });

  it("refreshes an access token about to expire, rotates and persists the pair", async () => {
    const fresh = access(6 * 3600);
    const { store, api } = setup(60, {
      "POST /auth/refresh": ({ body, auth }: { body: { refresh_token: string }; auth: string | null }) => {
        assert.equal(body.refresh_token, "old-refresh-token-0000000000");
        assert.equal(auth, null, "refresh is sent without Authorization");
        return { status: 201, body: { access_token: fresh, refresh_token: "new-refresh-token-1111111111" } };
      },
    });
    assert.equal(await store.access(), fresh);
    assert.equal(store.read().refresh_token, "new-refresh-token-1111111111");
    assert.equal(api.calls.length, 1);
  });

  it("does one refresh for concurrent callers", async () => {
    let n = 0;
    const { store } = setup(10, { "POST /auth/refresh": () => ({ status: 201, body: { access_token: access(6 * 3600 + n++), refresh_token: `r-${n}-000000000000000000` } }) });
    await Promise.all([store.access(), store.access(), store.access()]);
    assert.equal(n, 1);
  });

  it("skips the refresh when another process already rotated the file", async () => {
    const { store, api } = setup(6 * 3600, {});
    const pair = await store.refresh("a-stale-token-seen-earlier-00000");
    assert.equal(pair.refresh_token, "old-refresh-token-0000000000");
    assert.equal(api.calls.length, 0);
  });

  it("turns a refused refresh into AuthExpiredError", async () => {
    const { store } = setup(10, { "POST /auth/refresh": { statusCode: 401, message: "Invalid or expired refresh token" } });
    const { fetch: f } = fakeApi({ "POST /auth/refresh": () => ({ status: 401, body: { message: "Invalid or expired refresh token" } }) });
    const s2 = new TokenStore({ file: store.file, fetch: f });
    await assert.rejects(s2.access(), AuthExpiredError);
  });

  it("keepAlive refreshes only below the threshold", async () => {
    let n = 0;
    const routes = { "POST /auth/refresh": () => ({ status: 201, body: { access_token: access(6 * 3600), refresh_token: `k-${++n}-0000000000000000000` } }) };
    const a = setup(5 * 3600, routes);
    assert.equal(await a.store.keepAlive(), false);
    const b = setup(2 * 3600, routes);
    assert.equal(await b.store.keepAlive(), true);
    assert.equal(n, 1);
  });

  it("missing file means login needed", async () => {
    const store = new TokenStore({ file: tmpFile() });
    await assert.rejects(store.access(), AuthExpiredError);
  });

  it("falls back to the Microsoft SSO when the refresh token is dead", async () => {
    const file = tmpFile();
    const { fetch: f } = fakeApi({ "POST /auth/refresh": () => ({ status: 401, body: { message: "Invalid or expired refresh token" } }) });
    const fresh = access(6 * 3600);
    let ssoCalls = 0;
    const store = new TokenStore({ file, fetch: f, sso: async () => (ssoCalls++, { access_token: fresh, refresh_token: "from-sso-00000000000000000" }) });
    store.write({ access_token: access(10), refresh_token: "dead-000000000000000000000" });
    assert.equal(await store.access(), fresh);
    assert.equal(store.read().refresh_token, "from-sso-00000000000000000");
    assert.equal(ssoCalls, 1);
  });

  it("uses the SSO when there is no token file yet", async () => {
    const store = new TokenStore({ file: tmpFile(), sso: async () => ({ access_token: access(6 * 3600), refresh_token: "first-0000000000000000000" }) });
    assert.equal(decodeClaims(await store.access())?.login, ME);
    assert.equal(store.read().refresh_token, "first-0000000000000000000");
  });

  it("reports a failed SSO as login needed", async () => {
    const { fetch: f } = fakeApi({ "POST /auth/refresh": () => ({ status: 401, body: {} }) });
    const store = new TokenStore({ file: tmpFile(), fetch: f, sso: async () => { throw new Error("Microsoft session expired"); } });
    store.write({ access_token: access(10), refresh_token: "dead-000000000000000000000" });
    await assert.rejects(store.access(), (e: Error) => e instanceof AuthExpiredError && /SSO failed: Microsoft session expired/.test(e.message));
  });

  it("does not hide a network error behind the SSO", async () => {
    let ssoCalls = 0;
    const f = (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch;
    const store = new TokenStore({ file: tmpFile(), fetch: f, sso: async () => (ssoCalls++, { access_token: "", refresh_token: "" }) });
    store.write({ access_token: access(10), refresh_token: "alive-00000000000000000000" });
    await assert.rejects(store.access(), /unreachable/);
    assert.equal(ssoCalls, 0);
  });
});
