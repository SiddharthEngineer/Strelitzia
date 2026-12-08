# AGENTS.md (auto-loaded every session; keep it short)

Strelitzia (formerly ApplyPilot): a Python 3.11+ job-discovery pipeline (discover → enrich → extract → score → tailor → cover),
with a multi-user FastAPI + React dashboard where each signed-in user tracks applications by hand (`strelitzia serve`, `dashboard/`, built bundle
committed in `src/strelitzia/web/static`). There is no auto-apply. Data lives in Postgres (`STRELITZIA_DATABASE_URL`) or SQLite
under `~/.strelitzia`. The old `applypilot` CLI, `APPLYPILOT_*` env vars and `~/.applypilot` still work as deprecated fallbacks
(`config.env()`, `config.resolve_app_dir()`). LLM calls use the Claude API (`llm.py`, `llm_batch.py`; spend in `llm_usage`).

## Map
- `src/strelitzia/`: `cli.py` (Typer entry, admin-only: serve, init, doctor, db, users), `pipeline.py`, stage packages
  (`discovery/`, `enrichment/`, `scoring/`), `database.py`/`db_pg.py`, `web/` (API), `wizard/` (init).
- Accounts: `users.py` (owner + invited emails, caps; every per-user row has `user_id`), `web/auth.py` (Google sign-in,
  off until `STRELITZIA_GOOGLE_CLIENT_ID` is set; then every request has a signed-in user), `web/admin.py` (old Users API;
  behind engineerfamily, access and caps come from its `/users/` page via nginx headers, `auth.site_grant`).
- The dashboard is `web/` + `dashboard/`: the React app at `/strelitzia/dashboard/` (Sunrise theme tokens in `dashboard/src/styles.css`). Per-user work happens only there.
- `tests/`: hermetic by default (`conftest.py` blocks network). Opt-in tiers: `-m live --run-live`, `-m llm --run-llm`, `pg`.
- `agents/ROADMAP.md`: the only status tracker. `agents/plans/<slug>.md`: one spec per change (`done/` holds the archive).
- `agents/DEPLOY.md`: the prod/preprod layout, how deploys work, and the Google Cloud (OAuth) setup the user did by hand.
- The shared runner (SiddharthEngineer/agent-runner) builds this repo from `agents/runner.toml` (with `agents/settings/`, `agents/mcp.json`).

## Validate (run before claiming anything works)
`scripts/validate.sh` (ruff + pytest, ~45s) · `--full` (+ dashboard tests/build + docker build) · `--setup` in a new worktree.

## PIV loop (commands in `.claude/commands/`)
`/plan` (always with the user; sets risk) → `/implement <plan>` or `/schedule-build <slug>` (unattended on the VPS)
→ `/validate` → `/ship` (risk gate: auto-merge low, else PR on preprod). Bugs start with `/rca`.

## Rules
- Public repo (`origin` = SiddharthEngineer/Strelitzia, AGPL-3.0, keep the upstream credit in `NOTICE`). PRs go to `origin` only (`--repo SiddharthEngineer/Strelitzia`), never `upstream`.
- Never commit personal data (`personal/`, `~/.strelitzia` or `~/.applypilot`, `.env`, resume or profile content, DB rows). Never print secrets; hand secret steps to the user.
- Work on a branch, never directly on `trunk`, except for plan/ROADMAP commits made in `/plan`.
- Never weaken tests to get to green. Never add code that submits applications: Strelitzia only discovers, tailors and tracks.
- Browser testing signs in only as the dev test account (preprod owner, invited non-owner on prod), never as the user's own
  Google account. The user signs it in once in a dedicated browser profile; agents never handle its password or 2FA (`agents/DEPLOY.md`).
- Prod deploys are the user's call (`agents/DEPLOY.md`). Never `chown`, force-push, drop volumes or databases, or run as root.
- When a plan task finishes: set its Status in the plan and the ROADMAP row. Git history and PRs are the changelog.

## Landing changes

Use the configured base branch. Push narrowly scoped docs, plans, and roadmap edits directly after validation with a normal fast-forward push. Use two substantive files and 25 changed lines as the ceiling, excluding plan bookkeeping. Changes to auth, permissions, data, CI, deploys, release controls, or runner behavior require a PR regardless of size. Once the installed release tooling supports direct code commits, small reversible runtime fixes can also go direct if they pass the same limits and risk gate. Merge reviewed PRs after independent review and green CI. Run any browser acceptance checks against the tagged release batch.
