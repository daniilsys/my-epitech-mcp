/**
 * `input` takes the host's zod so schemas match the host's instance. Write tools split into
 * `check` (dry run) and `apply` (re-checks, then writes).
 */
import type { Epitech } from "./api.ts";

type Z = any;
export type Shape = Record<string, any>;

export interface ReadTool {
  kind: "read";
  name: string;
  title: string;
  description: string;
  input: (z: Z) => Shape;
  run: (ep: Epitech, input: Record<string, any>) => Promise<unknown>;
}

export interface WriteTool {
  kind: "write";
  name: string;
  title: string;
  description: string;
  input: (z: Z) => Shape;
  describe: (input: Record<string, any>) => string;
  check: (ep: Epitech, input: Record<string, any>) => Promise<unknown>;
  apply: (ep: Epitech, input: Record<string, any>) => Promise<unknown>;
}

export type Tool = ReadTool | WriteTool;

const DATES = "Dates are local time (Europe/Paris): 'YYYY-MM-DD' (midnight) or 'YYYY-MM-DD HH:MM'.";

export const TOOLS: Tool[] = [
  {
    kind: "read",
    name: "epitech_profile",
    title: "Profile",
    description: "My cohort: cursus, year, semester, promotion, campus. No login or name.",
    input: () => ({}),
    run: (ep) => ep.profile(),
  },
  {
    kind: "read",
    name: "epitech_moulinette_results",
    title: "Moulinette results",
    description:
      "Latest automated test run (moulinette / Hermes) of each project this year, newest first: tests passed/total, failure flags (delivery-error, make-error, crash, coding-style-fail…), coding style counts and penalty, coverage. Use project/unit to filter, failing_only for what needs work.",
    input: (z) => ({
      project: z.string().optional().describe("Part of the project name or slug, e.g. 'myhunter'"),
      unit: z.string().optional().describe("Unit code, e.g. 'G-MUL-100'"),
      failing_only: z.boolean().optional().describe("Only runs with failed tests or failure flags"),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    run: (ep, i) => ep.moulinetteResults({ project: i.project, unit: i.unit, failingOnly: i.failing_only, limit: i.limit }),
  },
  {
    kind: "read",
    name: "epitech_moulinette_run",
    title: "Moulinette run detail",
    description: "One moulinette run in detail: every test with its failure message, coding style errors by rule, coverage, delivery error and traces. Ids come from epitech_moulinette_results.",
    input: (z) => ({ project_instance_id: z.number().int(), run_id: z.number().int() }),
    run: (ep, i) => ep.moulinetteRun(i.project_instance_id, i.run_id),
  },
  {
    kind: "read",
    name: "epitech_moulinette_history",
    title: "Moulinette history",
    description: "Every moulinette run of one project, oldest first, to see the progression. unit and slug come from epitech_moulinette_results.",
    input: (z) => ({ unit: z.string(), slug: z.string(), year: z.number().int().optional() }),
    run: (ep, i) => ep.moulinetteHistory(i.unit, i.slug, i.year),
  },
  {
    kind: "read",
    name: "epitech_projects",
    title: "Projects",
    description: "My projects this year with deadlines (end, days_left), group size and the last moulinette result. status: current (default), upcoming, past, all.",
    input: (z) => ({ status: z.enum(["current", "upcoming", "past", "all"]).optional() }),
    run: (ep, i) => ep.projects({ status: i.status }),
  },
  {
    kind: "read",
    name: "epitech_project",
    title: "Project detail",
    description: "One project: description, dates, my group, my activities (kick-off, follow-ups, defenses) with attendance, subject files, and the moulinette runs I can still launch.",
    input: (z) => ({ project_instance_id: z.number().int() }),
    run: (ep, i) => ep.project(i.project_instance_id),
  },
  {
    kind: "read",
    name: "epitech_project_file",
    title: "Project file text",
    description: "Text of one project resource, e.g. the subject PDF (path from epitech_project.resources). PDFs are converted to text.",
    input: (z) => ({ project_instance_id: z.number().int(), path: z.string() }),
    run: (ep, i) => ep.projectResourceText(i.project_instance_id, i.path),
  },
  {
    kind: "read",
    name: "epitech_progress",
    title: "Progress",
    description: "Where I stand: credits actually acquired, plus the school's projections (credits obtainable with current registrations, maximum still obtainable, units at risk or lost), skill blocks and learning outcomes, blocking exams (TEPitech…), alerts, XP and streak. Projections are not acquired credits: never present them as such.",
    input: () => ({}),
    run: (ep) => ep.progress(),
  },
  {
    kind: "read",
    name: "epitech_marks",
    title: "Marks",
    description: `Published marks and evaluation grids (defenses, reviews, pitches, exams), newest first, with criteria and evaluator comments. Evaluators are not named. since filters by date. ${DATES}`,
    input: (z) => ({ since: z.string().optional(), limit: z.number().int().min(1).max(100).optional() }),
    run: (ep, i) => ep.marks({ since: i.since, limit: i.limit }),
  },
  {
    kind: "read",
    name: "epitech_peer_evaluations",
    title: "Peer evaluations",
    description: "Peer evaluations I must do (status) and the marks and comments my peers gave me.",
    input: () => ({}),
    run: (ep) => ep.peerEvaluations(),
  },
  {
    kind: "read",
    name: "epitech_notifications",
    title: "Notifications",
    description: "The intranet notification feed: registrations, cancellations, schedule changes, published results.",
    input: (z) => ({ limit: z.number().int().min(1).max(100).optional() }),
    run: (ep, i) => ep.notifications({ limit: i.limit }),
  },
  {
    kind: "read",
    name: "epitech_invitations",
    title: "Project invitations",
    description: "Pending invitations to join a project group.",
    input: () => ({}),
    run: (ep) => ep.invitations(),
  },
  {
    kind: "read",
    name: "epitech_github_stats",
    title: "GitHub activity",
    description: "My commits and lines added/deleted on the Epitech GitHub organisations, optionally between two dates (YYYY-MM-DD).",
    input: (z) => ({ from: z.string().optional(), to: z.string().optional() }),
    run: (ep, i) => ep.githubStats({ from: i.from, to: i.to }),
  },
  {
    kind: "read",
    name: "epitech_school_calendar",
    title: "School calendar",
    description: "School and company weeks of my year (training planning).",
    input: () => ({}),
    run: (ep) => ep.attendancePlan(),
  },
  {
    kind: "write",
    name: "epitech_launch_moulinette",
    title: "Launch a moulinette run",
    description: "Launch a moulinette run on the last pushed commit of a project. Consumes one run of the project quota (often 1 or 2 in total): check epitech_project first.",
    input: (z) => ({ project_instance_id: z.number().int(), reason: z.string().min(3) }),
    describe: (i) => `Lancer la moulinette sur le projet ${i.project_instance_id} (consomme un passage ; ${i.reason})`,
    check: (ep, i) => ep.checkLaunchMoulinette({ projectInstanceId: i.project_instance_id }),
    apply: (ep, i) => ep.applyLaunchMoulinette({ projectInstanceId: i.project_instance_id, reason: i.reason }),
  },
];
