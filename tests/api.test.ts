import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Epitech, scrub } from "../src/api.ts";
import { ApiError, EpitechClient, queryString } from "../src/client.ts";
import { TokenStore } from "../src/tokens.ts";
import { TOOLS } from "../src/tools.ts";
import { local, parseLocal } from "../src/time.ts";
import { ME, access, fakeApi, tmpFile } from "./helpers.ts";

const NOW = Date.parse("2026-11-27T12:00:00Z");

function make(routes: Record<string, unknown>) {
  const file = tmpFile();
  const api = fakeApi(routes);
  const tokens = new TokenStore({ file, fetch: api.fetch });
  tokens.write({ access_token: access(6 * 3600), refresh_token: "refresh-token-000000000000000" });
  const client = new EpitechClient({ tokens, fetch: api.fetch, minGapMs: 0 });
  return { ep: new Epitech(client, { now: () => NOW }), client, api, tokens };
}

const run = (o: Record<string, unknown> = {}) => ({
  id: 1,
  context: { unitCode: "G-MAT-100", projectCode: "103cipher", title: "103cipher", year: 2026, instance: "MLH-1-1" },
  properties: { type: "git", date: "2026-11-26T19:05:00Z", commit: "abcdef0123456789", group: { members: [ME, "someone.else@epitech.eu"] } },
  failureFlags: [],
  prerequisitesMark: 2,
  codingStyle: { penalty: { Penalty: { value: -3 } }, value: { fatal: 0, major: 1, minor: 0, info: 0 } },
  coverage: { Default: { branchPercentage: 22.7, linePercentage: 21 } },
  skillBreakdowns: { a: { count: 3, passed: 2, crashed: 1, mandatoryFailed: 0 }, b: { count: 1, passed: 1, crashed: 0, mandatoryFailed: 0 } },
  projectInstanceId: 4242,
  repoLink: "https://github.com/EpitechPGE1-2026/x",
  ...o,
});

describe("client", () => {
  it("builds query strings with arrays and skips undefined", () => {
    assert.equal(queryString({ a: 1, b: undefined, c: ["x", "y"], d: true }), "?a=1&c=x&c=y&d=true");
  });

  it("refreshes once on 401 and retries with the new token", async () => {
    let first = true;
    const fresh = access(6 * 3600 + 5);
    const { client, api } = make({
      "GET /students/profile": ({ auth }: { auth: string }) => {
        if (first) {
          first = false;
          return { status: 401, body: { message: "Unauthorized" } };
        }
        assert.equal(auth, `Bearer ${fresh}`);
        return { body: { ok: 1 } };
      },
      "POST /auth/refresh": () => ({ status: 201, body: { access_token: fresh, refresh_token: "rotated-0000000000000000000" } }),
    });
    assert.deepEqual(await client.get("/students/profile"), { ok: 1 });
    assert.deepEqual(api.calls.map((c) => `${c.method} ${c.path}`), ["GET /students/profile", "POST /auth/refresh", "GET /students/profile"]);
  });

  it("maps Nest errors to ApiError without the token", async () => {
    const { client } = make({ "GET /x": () => ({ status: 403, body: { statusCode: 403, error: "Forbidden", message: "You are a student" } }) });
    await assert.rejects(client.get("/x"), (e: ApiError) => e instanceof ApiError && e.status === 403 && e.detail === "You are a student" && !e.message.includes("Bearer"));
  });
});

describe("moulinette", () => {
  it("summarises the latest runs, newest first, with filters", async () => {
    const { ep } = make({ "GET /students/test-results": [run(), run({ id: 2, context: { ...run().context, projectCode: "myls", title: "my_ls" }, properties: { ...run().properties, date: "2026-11-27T08:00:00Z" }, skillBreakdowns: { a: { count: 2, passed: 2 } } })] });
    const all = await ep.moulinetteResults();
    assert.deepEqual(all.map((r) => r.slug), ["myls", "103cipher"]);
    const r = all[1]!;
    assert.deepEqual(r.tests, { passed: 3, total: 4, percent: 75, crashed: 1, mandatory_failed: 0 });
    assert.equal(r.date, "2026-11-26 20:05");
    assert.equal(r.commit, "abcdef01");
    assert.equal(r.group_size, 2);
    assert.deepEqual(r.coding_style, { fatal: 0, major: 1, minor: 0, info: 0, penalty: -3 });
    assert.equal(JSON.stringify(all).includes("someone.else"), false, "no other student login");
    assert.deepEqual((await ep.moulinetteResults({ failingOnly: true })).map((x) => x.slug), ["103cipher"]);
    assert.deepEqual((await ep.moulinetteResults({ project: "LS" })).map((x) => x.slug), ["myls"]);
  });

  it("details a run with failure messages only on failed tests", async () => {
    const { ep } = make({
      "GET /students/test-results/4242/1": {
        context: run().context,
        properties: run().properties,
        failureFlags: ["no-test-passed"],
        deliveryError: "No delivery.",
        skills: [{ FullSkillReport: { name: "rigor", tests: [{ name: "t1", passed: false, comment: "Expected exit status 84, got 2." }, { name: "t2", passed: true, comment: "PASSED" }] } }],
      },
    });
    const d = await ep.moulinetteRun(4242, 1);
    assert.equal(d.delivery_error, "No delivery.");
    assert.deepEqual(d.skills[0], { skill: "rigor", passed: 1, total: 2, tests: [{ name: "t1", passed: false, crashed: false, skipped: false, mandatory: false, comment: "Expected exit status 84, got 2." }, { name: "t2", passed: true, crashed: false, skipped: false, mandatory: false }] });
  });
});

const project = {
  id: 4242,
  name: "103cipher",
  startDate: "2026-11-21T07:42:00Z",
  endDate: "2026-12-04T18:42:00Z",
  endRegistrationDate: "2026-12-04T18:42:00Z",
  groupSizeMin: 1,
  groupSizeMax: 2,
  repoEnabled: true,
  schoolYear: 2026,
  registrations: [{ id: 1111, groupName: "g", leaderLogin: ME, members: [{ id: 1, login: ME, status: "accepted" }, { id: 2, login: "mate@epitech.eu", status: "accepted" }] }],
  unitInstance: { unitCode: "G-MAT-100", code: "MLH-1", schoolYear: 2026, name: "Maths" },
};
const TA = "/units/2026/G-MAT-100/MLH-1/projects/4242/registrations/1111/ta";

describe("projects", () => {
  it("lists my current projects with deadline, group size and last run", async () => {
    const past = { ...project, id: 1, name: "old", startDate: "2026-09-01T00:00:00Z", endDate: "2026-09-02T00:00:00Z" };
    const { ep, api } = make({ "GET /units/instances/projects": { data: [project, past], meta: { page: 1, pages: 1 } }, "GET /students/test-results": [run()] });
    const out = await ep.projects();
    assert.equal(out.length, 1);
    assert.equal(out[0]!.days_left, 7);
    assert.equal(out[0]!.time_left, "7 j 6 h");
    assert.deepEqual(out[0]!.group, { size: 2, min: 1, max: 2 });
    assert.deepEqual(out[0]!.last_moulinette, { date: "2026-11-26 20:05", tests: "3/4", flags: [] });
    assert.ok(api.calls.some((c) => c.path === "/units/instances/projects" && c.query.includes("limit=100")), "limit is capped at 100");
    assert.equal(JSON.stringify(out).includes("mate@"), false);
    assert.equal((await ep.projects({ status: "past" }))[0]!.name, "old");
  });

  it("checks a moulinette launch: quota, delivery, running state", async () => {
    let ta: Record<string, unknown> = { runs: [], quota: { total: 2, consumed: 1, remaining: 1 }, lastDelivery: { commit: "abcdef123456", branch: "main", pushedAt: "2026-11-26T10:00:00Z" } };
    let launched = 0;
    const { ep } = make({
      "GET /units/instances/projects": { data: [project], meta: { pages: 1 } },
      [`GET ${TA}`]: () => ({ body: ta }),
      [`POST ${TA}`]: () => {
        launched++;
        return { status: 201, body: {} };
      },
    });
    const ok = await ep.checkLaunchMoulinette({ projectInstanceId: 4242 });
    assert.equal(ok.ok, true);
    assert.equal(launched, 0, "check never writes");
    assert.equal((await ep.applyLaunchMoulinette({ projectInstanceId: 4242, reason: "test" })).ok, true);
    assert.equal(launched, 1);
    ta = { ...ta, quota: { total: 2, consumed: 2, remaining: 0 } };
    assert.match(((await ep.checkLaunchMoulinette({ projectInstanceId: 4242 })) as { error: string }).error, /no moulinette run left/);
    ta = { ...ta, quota: { remaining: 1 }, runs: [{ state: "running" }] };
    assert.match(((await ep.checkLaunchMoulinette({ projectInstanceId: 4242 })) as { error: string }).error, /in progress/);
    ta = { runs: [], quota: { remaining: 1 }, lastDelivery: null };
    assert.match(((await ep.checkLaunchMoulinette({ projectInstanceId: 4242 })) as { error: string }).error, /nothing pushed/);
    await assert.rejects(ep.checkLaunchMoulinette({ projectInstanceId: 999 }), /not one of my projects/);
  });
});

describe("privacy", () => {
  it("scrub replaces other logins and drops names", () => {
    const out = scrub({ leaderLogin: ME, members: [{ login: "x@epitech.eu", firstname: "X", lastname: "Y", status: "pending" }] }, ME);
    assert.deepEqual(out, { leaderLogin: "me", members: [{ login: "student", status: "pending" }] });
  });

  it("marks never name the evaluator and notifications never name the actor", async () => {
    const { ep } = make({
      "GET /students/evaluations": { data: [{ type: "assessment", id: 5, date: "2026-11-27T09:20:00Z", sessionType: "defense", title: "Pitch", evaluator: "Some Body", assessments: [{ userLogin: "peer@epitech.eu", login: ME, finalMark: 1, achievement: { title: "Delivery", markValues: [0, 1, 2] }, individualComment: "ok" }] }], meta: { pages: 1 } },
      "GET /students/evaluations/marks": [{ id: 9, date: "2026-11-18T09:00:00Z", activityTitle: "IT", evaluator: "staff@epitech.eu", mark: 12.5, eventTitle: "Exam" }],
      "GET /notifications/feed": [{ id: "n", type: "event_cancelled", data: { actorLogin: "staff@epitech.eu", actorFirstname: "A", actorLastname: "B", eventTitle: "Talk", startIso: "2026-12-01T09:00:00Z" }, createdAt: "2026-11-27T10:00:00Z" }],
    });
    const marks = JSON.stringify(await ep.marks());
    assert.ok(marks.includes('"max":2'));
    for (const who of ["peer@", "Some Body", "staff@"]) assert.equal(marks.includes(who), false, who);
    const notes = JSON.stringify(await ep.notifications());
    assert.ok(notes.includes('"event_date":"2026-12-01 10:00"'));
    for (const who of ["staff@", '"A"', '"B"']) assert.equal(notes.includes(who), false, who);
  });
});

describe("time", () => {
  it("parses local dates across DST", () => {
    assert.equal(parseLocal("2026-12-01", "Europe/Paris").toISOString(), "2026-11-30T23:00:00.000Z");
    assert.equal(parseLocal("2026-07-01 13:30", "Europe/Paris").toISOString(), "2026-07-01T11:30:00.000Z");
    assert.equal(parseLocal("2026-07-01T13:30:00Z", "Europe/Paris").toISOString(), "2026-07-01T13:30:00.000Z");
    assert.throws(() => parseLocal("demain", "Europe/Paris"), /invalid date/);
    assert.equal(local("2026-12-01T12:30:00.000Z", "Europe/Paris"), "2026-12-01 13:30");
  });
});

describe("tools", () => {
  it("have unique snake_case names, and planning stays with epiplan", () => {
    const names = TOOLS.map((t) => t.name);
    assert.equal(new Set(names).size, names.length);
    for (const n of names) assert.match(n, /^epitech_[a-z_]+$/);
    for (const n of ["epitech_planning", "epitech_register_event", "epitech_modules"]) assert.equal(names.includes(n), false);
    assert.deepEqual(TOOLS.filter((t) => t.kind === "write").map((t) => t.name), ["epitech_launch_moulinette"]);
  });
});
