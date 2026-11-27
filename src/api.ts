/**
 * Outputs are built from explicit field lists: other students never appear by name or login.
 * Planning (events, slots, modules) is epiplan's job and is not here.
 */
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { EpitechClient } from "./client.ts";
import type { AccessClaims } from "./tokens.ts";
import { daysUntil, local, parseLocal, timeLeft } from "./time.ts";

type Raw = any;

export interface EpitechOptions {
  timezone?: string;
  auditFile?: string;
  now?: () => number;
  fetch?: typeof fetch;
}

export type CheckResult<P> = { ok: true; plan: P } | { ok: false; error: string; conflicts?: unknown[] };

const clip = (s: unknown, n: number): string | null => {
  if (typeof s !== "string" || !s.trim()) return null;
  const t = s.trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

const PEOPLE_KEYS = new Set(["firstname", "lastname", "email", "civility", "avatar", "picture"]);

export function scrub(v: unknown, me: string): unknown {
  if (Array.isArray(v)) return v.map((x) => scrub(x, me));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (PEOPLE_KEYS.has(k)) continue;
      if (/login$/i.test(k) && typeof x === "string") out[k] = x === me ? "me" : "student";
      else out[k] = scrub(x, me);
    }
    return out;
  }
  return v;
}

export class Epitech {
  readonly client: EpitechClient;
  readonly tz: string;
  private readonly auditFile?: string;
  private readonly now: () => number;
  private readonly fetch: typeof fetch;
  private claimsCache?: AccessClaims;

  constructor(client: EpitechClient, o: EpitechOptions = {}) {
    this.client = client;
    this.tz = o.timezone ?? "Europe/Paris";
    this.auditFile = o.auditFile;
    this.now = o.now ?? Date.now;
    this.fetch = o.fetch ?? fetch;
  }

  private l(d: string | null | undefined) {
    return local(d, this.tz);
  }

  private dateOrTime(v: unknown): string | null {
    if (typeof v !== "string" || !v) return null;
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : this.l(v);
  }

  async me(): Promise<AccessClaims> {
    this.claimsCache ??= await this.client.claims();
    return this.claimsCache;
  }

  private async year(y?: number): Promise<number> {
    return y ?? (await this.me()).cursusSchoolYear;
  }


  async profile() {
    const p: Raw = await this.client.get("/students/profile");
    return {
      cursus: p.cursus?.code,
      cursus_year: p.cursusYear,
      semester: p.semester,
      promotion: p.promotion,
      campus: p.campus?.name,
      school_year: p.cursus?.schoolYear,
      session_start: p.sessionStartDate,
      repeating: p.isRepeating,
      gap_year: p.isOnGapYear,
      specialty: p.specialty?.name ?? p.specialty ?? null,
      gpa: p.gpa,
    };
  }


  private slimRun(r: Raw) {
    const sk = Object.values((r.skillBreakdowns ?? {}) as Record<string, Raw>);
    const total = sk.reduce((a, s) => a + (s.count ?? 0), 0);
    const passed = sk.reduce((a, s) => a + (s.passed ?? 0), 0);
    const cs = r.codingStyle;
    const cov = r.coverage?.Default;
    return {
      run_id: r.id,
      project_instance_id: r.projectInstanceId ?? null,
      project: r.context?.title,
      slug: r.context?.projectCode,
      unit: r.context?.unitCode,
      year: r.context?.year,
      date: this.l(r.properties?.date),
      kind: r.properties?.type,
      commit: typeof r.properties?.commit === "string" ? r.properties.commit.slice(0, 8) : null,
      group_size: r.properties?.group?.members?.length ?? null,
      tests: { passed, total, percent: total ? Math.round((passed / total) * 1000) / 10 : null, crashed: sk.reduce((a, s) => a + (s.crashed ?? 0), 0), mandatory_failed: sk.reduce((a, s) => a + (s.mandatoryFailed ?? 0), 0) },
      prerequisites_mark: r.prerequisitesMark ?? null,
      failure_flags: r.failureFlags ?? [],
      coding_style: cs?.value ? { ...cs.value, penalty: cs.penalty?.Penalty?.value ?? (cs.penalty?.TooManyErrors ? "too many errors" : null) } : null,
      coverage: cov ? { lines_pct: cov.linePercentage ?? null, branches_pct: cov.branchPercentage ?? null } : null,
      repo: r.repoLink ?? null,
    };
  }

  async moulinetteResults(o: { year?: number; project?: string; unit?: string; failingOnly?: boolean; limit?: number } = {}) {
    const rows: Raw[] = await this.client.get("/students/test-results", { year: await this.year(o.year) });
    const q = o.project?.toLowerCase();
    let out = rows.map((r) => this.slimRun(r));
    if (q) out = out.filter((r) => `${r.project} ${r.slug}`.toLowerCase().includes(q));
    if (o.unit) out = out.filter((r) => r.unit === o.unit);
    if (o.failingOnly) out = out.filter((r) => r.failure_flags.length || (r.tests.total && r.tests.passed < r.tests.total));
    out.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    return out.slice(0, o.limit ?? 50);
  }

  async moulinetteHistory(unit: string, slug: string, year?: number) {
    const y = await this.year(year);
    const rows: Raw[] = await this.client.get(`/students/test-results/history/${y}/${encodeURIComponent(unit)}/${encodeURIComponent(slug)}`);
    return rows.map((r) => this.slimRun(r)).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  }

  async moulinetteRun(projectInstanceId: number, runId: number) {
    const r: Raw = await this.client.get(`/students/test-results/${projectInstanceId}/${runId}`);
    const skills = ((r.skills ?? []) as Raw[]).map((s) => {
      const rep = s.FullSkillReport ?? s.BreakdownSkillReport ?? s;
      const tests = ((rep.tests ?? []) as Raw[]).map((t) => ({
        name: t.name,
        passed: !!t.passed,
        crashed: !!t.crashed,
        skipped: !!t.skipped,
        mandatory: !!t.mandatory,
        ...(t.passed ? {} : { comment: clip(t.comment, 400) }),
      }));
      return { skill: rep.name, passed: tests.filter((t) => t.passed).length, total: tests.length, tests };
    });
    const cov = r.coverage?.Default;
    return {
      project: r.context?.title,
      unit: r.context?.unitCode,
      date: this.l(r.properties?.date),
      kind: r.properties?.type,
      commit: r.properties?.commit ?? null,
      failure_flags: r.failureFlags ?? [],
      delivery_error: clip(typeof r.deliveryError === "string" ? r.deliveryError : r.deliveryError ? JSON.stringify(r.deliveryError) : null, 1500),
      banned_functions: r.bannedFunctions ?? null,
      coding_style_by_rule: r.codingStyle?.Counts ?? null,
      coverage: cov ? { lines: `${cov.coveredLines}/${cov.totalLines}`, branches: `${cov.coveredBranches}/${cov.totalBranches}` } : null,
      skills,
      build_trace: clip(typeof r.poolTrace === "string" ? r.poolTrace : r.poolTrace ? JSON.stringify(r.poolTrace) : null, 2500),
      static_trace: clip(typeof r.staticTrace === "string" ? r.staticTrace : r.staticTrace ? JSON.stringify(r.staticTrace) : null, 2500),
      repo: r.repoLink ?? null,
    };
  }


  private async paged(path: string, query: Record<string, string | number | boolean | undefined>): Promise<Raw[]> {
    const out: Raw[] = [];
    for (let page = 1; page <= 20; page++) {
      const res: Raw = await this.client.get(path, { ...query, limit: 100, page });
      if (Array.isArray(res)) return res;
      out.push(...(res?.data ?? []));
      if (!res?.meta || page >= (res.meta.pages ?? 1)) break;
    }
    return out;
  }

  private async myProjectsRaw(year?: number): Promise<Raw[]> {
    return this.paged("/units/instances/projects", { registeredOnly: true, schoolYear: await this.year(year) });
  }

  private async findProject(id: number): Promise<Raw> {
    const p = (await this.myProjectsRaw()).find((x) => x.id === id);
    if (!p) throw new Error(`project ${id} is not one of my projects this year`);
    return p;
  }

  async projects(o: { status?: "current" | "upcoming" | "past" | "all"; year?: number } = {}) {
    const now = this.now();
    const [rows, runs] = await Promise.all([this.myProjectsRaw(o.year), this.moulinetteResults({ year: o.year, limit: 500 }).catch(() => [])]);
    const lastRun = new Map(runs.map((r) => [r.project_instance_id, r]));
    const status = o.status ?? "current";
    const out = rows
      .map((p) => {
        const start = new Date(p.startDate).getTime();
        const end = new Date(p.endDate).getTime();
        const state = now < start ? "upcoming" : now > end ? "past" : "current";
        const mine = p.registrations?.[0];
        const run = lastRun.get(p.id);
        return {
          id: p.id,
          name: p.name,
          unit: p.unitInstance?.unitCode,
          unit_name: p.unitInstance?.name || null,
          state,
          start: this.l(p.startDate),
          end: this.l(p.endDate),
          days_left: state === "past" ? null : daysUntil(p.endDate, now),
          time_left: state === "past" ? null : timeLeft(p.endDate, now),
          registration_closes: this.l(p.endRegistrationDate),
          group: { size: mine?.members?.length ?? null, min: p.groupSizeMin, max: p.groupSizeMax },
          repo_enabled: !!p.repoEnabled,
          forced: !!p.forceRegistration,
          last_moulinette: run ? { date: run.date, tests: `${run.tests.passed}/${run.tests.total}`, flags: run.failure_flags } : null,
        };
      })
      .filter((p) => status === "all" || p.state === status);
    out.sort((a, b) => (status === "past" ? (b.end ?? "").localeCompare(a.end ?? "") : (a.end ?? "").localeCompare(b.end ?? "")));
    return out;
  }

  async project(id: number) {
    const p = await this.findProject(id);
    const me = (await this.me()).login;
    const [detail, activities, files, quota] = await Promise.all([
      this.client.get<Raw>(`/units/instances/projects/${id}`).catch(() => null),
      this.client.get<Raw[]>(`/units/instances/projects/${id}/my-activities`).catch(() => []),
      this.projectResources(id).catch(() => []),
      this.moulinetteQuota(id).catch((e) => ({ error: (e as Error).message })),
    ]);
    const mine = p.registrations?.[0];
    return {
      id,
      name: p.name,
      unit: p.unitInstance?.unitCode,
      slug: detail?.projectTemplate?.metadata?.slug ?? null,
      description: clip(detail?.description ?? p.description, 1500),
      start: this.l(p.startDate),
      end: this.l(p.endDate),
      days_left: daysUntil(p.endDate, this.now()),
      time_left: timeLeft(p.endDate, this.now()),
      registration_closes: this.l(p.endRegistrationDate),
      group: { size: mine?.members?.length ?? null, min: p.groupSizeMin, max: p.groupSizeMax, i_am_leader: mine?.leaderLogin ? mine.leaderLogin === me : null, name: mine?.groupName || null },
      module_responsibles: (detail?.unitInstance?.responsibles ?? []).map((r: Raw) => `${r.firstname ?? ""} ${r.lastname ?? ""}`.trim()).filter(Boolean),
      my_activities: (activities ?? []).map((a: Raw) => ({ name: a.name, start: this.l(a.startDate), end: this.l(a.endDate), mandatory: !!a.mandatory, status: a.status, event_id: a.eventId })),
      resources: files,
      moulinette_quota: quota,
    };
  }

  async projectResources(id: number) {
    const tree: Raw[] = await this.client.get(`/units/instances/projects/${id}/related-resources/files`);
    const out: { path: string; mime: string | null; size: number | null }[] = [];
    const walk = (nodes: Raw[], prefix: string) => {
      for (const n of nodes ?? []) {
        const path = prefix ? `${prefix}/${n.name}` : n.name;
        if (n.kind === "file") out.push({ path, mime: n.blob?.mimeType ?? null, size: n.blob?.size ?? null });
        walk(n.childrens ?? n.children ?? [], path);
      }
    };
    walk(tree, "");
    return out;
  }

  async projectResourceText(id: number, path: string) {
    const t: Raw = await this.client.get(`/units/instances/projects/${id}/related-resources/text`, { path });
    if (typeof t === "string") return { path, text: clip(t, 30_000) };
    if (t?.text) return { path, text: clip(t.text, 30_000), truncated: !!t.truncated };
    if (t?.mimeType === "application/pdf" && typeof t.url === "string" && t.url.startsWith("https://")) {
      const res = await this.fetch(t.url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`subject download failed: HTTP ${res.status}`);
      const pdf = Buffer.from(await res.arrayBuffer());
      if (pdf.length > 25_000_000) throw new Error("PDF too large");
      return { path, text: clip(await pdfToText(pdf), 30_000) };
    }
    return { path, text: null, reason: t?.unreadableReason ?? "not a text file" };
  }

  private async taPath(projectInstanceId: number) {
    const p = await this.findProject(projectInstanceId);
    const reg = p.registrations?.[0];
    if (!reg) throw new Error("no registration (group) on this project");
    const ui = p.unitInstance;
    return { path: `/units/${ui.schoolYear ?? p.schoolYear}/${encodeURIComponent(ui.unitCode)}/${encodeURIComponent(ui.code)}/projects/${p.id}/registrations/${reg.id}/ta`, project: p };
  }

  async moulinetteQuota(projectInstanceId: number) {
    const { path } = await this.taPath(projectInstanceId);
    const t: Raw = await this.client.get(path);
    return {
      remaining: t.quota?.remaining ?? null,
      total: t.quota?.total ?? null,
      consumed: t.quota?.consumed ?? null,
      launches: (t.runs ?? []).map((r: Raw) => ({ state: r.state, requested: this.l(r.requestedAt), finished: this.l(r.finishedAt), test_run_id: r.testRunId ?? null })),
      last_delivery: t.lastDelivery ? { commit: String(t.lastDelivery.commit ?? "").slice(0, 8), branch: t.lastDelivery.branch, pushed: this.l(t.lastDelivery.pushedAt) } : null,
    };
  }


  async progress() {
    const [alerts, credits, validations, exams, xp, streak] = await Promise.all([
      this.client.get<Raw>("/evaluations/validations/alerts/me"),
      this.client.get<Raw>("/evaluations/validations/credits/me"),
      this.client.get<Raw>("/evaluations/validations/me"),
      this.client.get<Raw>("/students/exams").catch(() => null),
      this.client.get<Raw>("/gamification/xp/me").catch(() => null),
      this.client.get<Raw>("/gamification/streak/me").catch(() => null),
    ]);
    return {
      alert: alerts?.globalAlert,
      credits: {
        acquired: credits?.totalAcquiredCredits ?? alerts?.totalAcquiredCredits,
        prior: credits?.priorCredits,
        projected_with_current_registrations: alerts?.secureCredits,
        max_still_obtainable: alerts?.reachableCredits,
        threshold: alerts?.creditsThreshold,
        alert: alerts?.creditsAlert,
        at_risk: (alerts?.creditsAtRisk ?? []).map((c: Raw) => ({ block: c.titleFr || c.title, credits: c.credits })),
        lost: (alerts?.creditsLost ?? []).map((c: Raw) => ({ block: c.titleFr || c.title, credits: c.credits })),
      },
      blocks: (validations?.blocks ?? []).map((b: Raw) => ({
        id: b.id,
        title: b.titleFr || b.title,
        grade: b.grade,
        credits: b.credits,
        validated: `${b.validatedCount}/${b.totalCount}`,
        average_score: b.averageScore,
        alert: b.alertLevel,
        outcomes: (b.learningOutcomes ?? []).map((lo: Raw) => ({ title: lo.titleFr || lo.title, points: `${lo.acquiredPoints}/${lo.totalPoints}`, validated: !!lo.isValidated, mandatory: !!lo.isMandatory })),
      })),
      competency_blocks: (validations?.competencyBlocks ?? []).map((c: Raw) => ({ name: c.nameFr || c.name, threshold: c.threshold, available: c.availableCredits, projected_with_current_registrations: c.secureCredits, max_still_obtainable: c.reachableCredits, alert: c.alertLevel })),
      exams: (exams?.exams ?? []).map((e: Raw) => ({ label: e.label, best: e.best?.score ?? null, required: e.requiredScore, max: e.maxMark, results: (e.results ?? []).map((r: Raw) => ({ date: this.l(r.date), score: r.score })) })),
      blocking_exams: (alerts?.exams ?? []).map((e: Raw) => ({ label: e.label, validated: !!e.validated, best: e.bestScore, required: e.requiredScore, upcoming_session: !!e.hasUpcomingSession, alert: e.alertLevel })),
      xp: xp ? { total: xp.totalXp, level: xp.level, to_next: xp.xpToNext } : null,
      streak: streak ? { current: streak.currentCount, longest: streak.longestCount, saves: streak.savesAvailable } : null,
    };
  }

  async marks(o: { limit?: number; since?: string } = {}) {
    const [evals, marks] = await Promise.all([this.paged("/students/evaluations", {}), this.client.get<Raw[]>("/students/evaluations/marks").catch(() => [])]);
    const since = o.since ? parseLocal(o.since, this.tz).getTime() : 0;
    const rows: Raw[] = [];
    for (const s of evals) {
      if (s.type === "mark") continue;
      rows.push({
        kind: s.sessionType ?? s.type,
        id: `${s.type}-${s.id}`,
        date: this.l(s.date),
        dateMs: new Date(s.date).getTime(),
        title: s.title || null,
        event_id: s.eventId ?? null,
        published: s.published !== false,
        grid: (s.assessments ?? []).map((a: Raw) => {
          const values: number[] = a.achievement?.markValues ?? [];
          return { criterion: a.achievement?.title, mark: a.finalMark ?? a.mark, max: values.length ? Math.max(...values) : null, comment: clip(a.individualComment || a.groupComment, 500) };
        }),
        comment: clip(s.comment, 800),
        flags: [s.nonCompliant && "non-compliant", s.tooManyAbsences && "too many absences"].filter(Boolean),
      });
    }
    for (const m of marks ?? []) {
      rows.push({ kind: "mark", id: `mark-${m.id}`, date: this.l(m.date), dateMs: new Date(m.date).getTime(), title: [m.activityTitle, m.eventTitle].filter(Boolean).join(" · "), event_id: m.eventId ?? null, mark: m.mark, comment: clip(m.comment, 800) });
    }
    return rows
      .filter((r) => r.dateMs >= since)
      .sort((a, b) => b.dateMs - a.dateMs)
      .slice(0, o.limit ?? 30)
      .map(({ dateMs, ...r }) => r);
  }

  async peerEvaluations() {
    const [todo, results] = await Promise.all([this.client.get<Raw[]>("/peer-evaluations/assignments/me"), this.client.get<Raw[]>("/peer-evaluations/results/me")]);
    return {
      assignments: (todo ?? []).map((a: Raw) => ({ id: a.id, activity: a.activityName, status: a.status, submitted: this.l(a.submittedAt), reopened: !!a.reopened })),
      results: (results ?? []).map((r: Raw) => ({ activity: r.activityName, criteria: (r.achievements ?? []).map((a: Raw) => ({ title: a.title, mark: a.consolidatedMark, comments: (a.comments ?? []).map((c: string) => clip(c, 400)), staff_comment: clip(a.staffComment, 400) })) })),
    };
  }


  async notifications(o: { limit?: number } = {}) {
    const rows: Raw[] = await this.client.get("/notifications/feed", { limit: o.limit ?? 30 });
    return rows.map((n) => {
      const d = n.data ?? {};
      const link = (n.actions ?? []).find((a: Raw) => a.type === "link")?.payload ?? {};
      return {
        id: n.id,
        type: n.type,
        date: this.l(n.createdAt),
        title: d.eventTitle ?? d.projectName ?? d.title ?? null,
        event_id: d.eventId ?? link.eventId ?? null,
        event_date: this.dateOrTime(d.startIso ?? d.eventDateIso ?? link.eventDate),
        changed: d.changed ?? null,
        rooms: d.roomNames ?? null,
        seen: !!n.isSeenBell,
      };
    });
  }

  async invitations() {
    const me = (await this.me()).login;
    return scrub(await this.client.get("/units/projects/registrations/invitations/me"), me);
  }

  async githubStats(o: { from?: string; to?: string } = {}) {
    const s: Raw = await this.client.get("/students/github-stats", { from: o.from, to: o.to });
    return { from: o.from ?? null, to: o.to ?? null, commits: s?.c ?? null, additions: s?.a ?? null, deletions: s?.d ?? null };
  }

  async attendancePlan() {
    const rows: Raw[] = await this.client.get("/cursus/me/attendance-plan");
    return rows.map((w) => ({ from: w.from, to: w.to, type: w.type, name: w.name }));
  }


  private audit(entry: Record<string, unknown>) {
    if (!this.auditFile) return;
    mkdirSync(dirname(this.auditFile), { recursive: true, mode: 0o700 });
    appendFileSync(this.auditFile, `${JSON.stringify({ at: new Date(this.now()).toISOString(), ...entry })}\n`, { mode: 0o600 });
  }

  async checkLaunchMoulinette(o: { projectInstanceId: number }): Promise<CheckResult<{ project: string; remaining_after: number; last_delivery: unknown; path: string }>> {
    const { path, project } = await this.taPath(o.projectInstanceId);
    if (new Date(project.endDate).getTime() < this.now()) return { ok: false, error: "project is over" };
    const q = await this.moulinetteQuota(o.projectInstanceId);
    if (!q.last_delivery) return { ok: false, error: "nothing pushed to the project repository yet: the run would have nothing to test" };
    if (!q.remaining || q.remaining <= 0) return { ok: false, error: `no moulinette run left (${q.consumed ?? "?"}/${q.total ?? "?"} used)` };
    if (q.launches.some((l: { state: string }) => ["pending", "queued", "requested", "running", "started", "in_progress"].includes(String(l.state).toLowerCase()))) return { ok: false, error: "a run is already in progress" };
    return { ok: true, plan: { project: project.name, remaining_after: q.remaining - 1, last_delivery: q.last_delivery, path } };
  }

  async applyLaunchMoulinette(o: { projectInstanceId: number; reason: string }) {
    const c = await this.checkLaunchMoulinette(o);
    if (!c.ok) {
      this.audit({ action: "launch_moulinette", target: o.projectInstanceId, reason: o.reason, ok: false, error: c.error });
      return c;
    }
    return this.write("launch_moulinette", o.projectInstanceId, o.reason, c.plan, () => this.client.post(c.plan.path));
  }

  private async write<P>(action: string, target: number, reason: string, plan: P, run: () => Promise<unknown>) {
    try {
      await run();
    } catch (e) {
      this.audit({ action, target, reason, ok: false, error: (e as Error).message.slice(0, 300) });
      return { ok: false as const, error: (e as Error).message };
    }
    this.audit({ action, target, reason, ok: true });
    return { ok: true as const, done: plan };
  }
}

export function pdfToText(pdf: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("pdftotext", ["-layout", "-enc", "UTF-8", "-", "-"], { maxBuffer: 20_000_000, timeout: 30_000 }, (err, stdout) => {
      if (err) reject(new Error((err as NodeJS.ErrnoException).code === "ENOENT" ? "pdftotext not installed (poppler-utils)" : `pdftotext failed: ${err.message}`));
      else resolve(stdout.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n"));
    });
    child.stdin?.end(pdf);
  });
}
