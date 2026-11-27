# my.epitech.eu API notes

What epiplan's notes (auth, planning, registrations) do not cover. Observed live with a first-year student account, 2026-11-27. The public OpenAPI spec is at `/api/docs-json` (663 paths).

## Auth

- `localStorage["@account"]` holds `{token, refresh_token}`. `token` is the internal access JWT (6 h).
- `POST /api/auth/refresh {refresh_token}` without `Authorization` → 201 `{access_token, refresh_token}`. The refresh token rotates. A pasted browser refresh token works from another machine and IP.

## Moulinette (Hermes)

| Need | Endpoint |
|---|---|
| Latest run per project | `GET /students/test-results?year=2026` |
| One run in detail | `GET /students/test-results/{projectInstanceId}/{runId}` |
| History of a project | `GET /students/test-results/history/{year}/{unitCode}/{projectSlug}` |
| Quota, launches, last push | `GET /units/{year}/{unitCode}/{instanceCode}/projects/{projectId}/registrations/{registrationId}/ta` |
| Launch a run | `POST` same path, no body (201, 403, 409) |

- Summary run: `properties.type` is `delivery`, `git` or `bttf`. `failureFlags` include `delivery-error`, `make-error`, `no-test-passed`, `coding-style-fail`, `crash`. `prerequisitesMark` 2 when OK, 0.5 or 1 otherwise. `skillBreakdowns` gives `{count, passed, crashed, mandatoryFailed}` per skill. `codingStyle.penalty` is `{Penalty: {value}}` or `{TooManyErrors: {}}`.
- Detail: `skills[].FullSkillReport.tests[]` with `{name, passed, crashed, skipped, mandatory, comment}` (e.g. `Expected exit status 84, got 2.`), `codingStyle.Counts.major` by rule (`C-O3`), `deliveryError` (`No delivery.`), `poolTrace`, `staticTrace`, coverage in lines and branches.
- `group.members` lists every member's login: strip it.
- `instanceCode` accepts the unit instance code (`XXX-1`) as well as the full form (`XXX-1-1`). `registrationId` is `registrations[0].id` of the project listed with `registeredOnly`.
- Quota is per project template (`metadata.taQuota`), from 1 or 2 up to 5 seen.

## Projects

- `GET /units/instances/projects?registeredOnly=true&schoolYear=2026&limit=100&page=N`: `limit` must be under or equal to 100. Each item has `registrations` with only my group, `unitInstance` (`unitCode`, `code`), `groupSizeMin/Max`, `repoEnabled`, `forceRegistration`.
- `GET /units/instances/projects/{id}`: description, `projectTemplate.metadata.slug`, every group of the project (other students: strip).
- `GET /units/instances/projects/{id}/my-activities`: my kick-offs, follow-ups and defenses with `status` (`present`, `registered`…).
- `GET /units/{year}/{unit}/{instance}/projects/{id}/registrations/me`: my group with `repoLink`.
- Subject: `GET /units/instances/projects/{id}/related-resources/files` (tree, `childrens`), then `.../related-resources/text?path=<folder>/<file>`. For a PDF, `text` is null and `url` is a presigned S3 link.
- `GET /students/{login}/projects` → 403 for a student.

## Progress and marks

| Need | Endpoint |
|---|---|
| Alerts, secure/reachable/lost credits, blocking exams | `GET /evaluations/validations/alerts/me` |
| Credits | `GET /evaluations/validations/credits/me` |
| Blocks and learning outcomes | `GET /evaluations/validations/me` |
| Exam scores (TEPitech) | `GET /students/exams` |
| Evaluation grids (paginated) | `GET /students/evaluations` |
| Event marks | `GET /students/evaluations/marks` |
| Peer evaluations | `GET /peer-evaluations/assignments/me`, `/peer-evaluations/results/me` |
| XP, streak | `GET /gamification/xp/me`, `/gamification/streak/me` |

`secureCredits` and `reachableCredits` are projections, not acquired credits (`totalAcquiredCredits`). From the site's own strings: secure = obtainable with the current registrations, reachable = the most still obtainable even by registering to the modules still open. `creditsLost` lists units that can no longer be validated. The site only shows these in alert tooltips (`/me/academic`, dashboard).

Grids carry `assessments[].achievement.markValues` (the max is the scale top), `finalMark`, `individualComment`, `groupComment`, and `userLogin` of the evaluator (may be a student: strip). In peer results, `unitLabel` is the evaluated person's name.

## Other

- `GET /notifications/feed?limit&cursor`: types `event_registered`, `event_unregistered`, `event_cancelled`, `event_schedule_changed` (`changed`, `roomNames`), `evaluation_results_published`. `data.actor*` names staff.
- `GET /students/github-stats?from&to` → `{c, a, d}` (commits, additions, deletions).
- `GET /cursus/me/attendance-plan`: SCHOOL / company weeks.
- `GET /students/collaborators`: classmates I worked with (names: not exposed).
- `GET /calendar_token`: token for the ICS feed `/events/calendar/{token}`.
- 403 for a student: `/repo-docs/*` search, `/ai/quota/me`, `/dashboard/activities/upcoming`.
