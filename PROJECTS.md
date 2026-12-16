# The four projects (set up 27 Nov 2026)

Since 3 Dec 2026 there is also one combined Claude project option: `claude-projects/all-in-one.md` (see the jobs register at the bottom).

| # | Project | What it is | Where it lives now | Status |
|---|---------|-----------|--------------------|--------|
| 1 | **Trade with BK engine** ("4% Swing Trades") | The screener, research scripts, paper trading, the public site | `index.html`, `app.js`, `style.css`, `scanner/`, `research-trigger/`, workflows `scan`, `paper`, `peek`, `open-bars`, `*-research`, `alert-test` | Running |
| 2 | **Studio** | Daily "4% Swing Trades" video builder | `studio/`, workflow `studio.yaml` | PAUSED (UK FCA review) |
| 3 | **Oh, I Get It!!** channel | Explainer editor, engine, episodes, Shorts, YouTube and Instagram posting | `explainer/`, workflow `explainer.yaml` | Active |
| 4 | **Service product** | Selling finished explainer videos (and later the tool) to others | `service/` (notes) and its own repo `OneTake-studio` (the studio) | Idea stage, stage 1 built |

## Why the code is not physically split into four repositories yet
This was checked before deciding. Splitting tonight would break working things:
- The public site deploy (`scan.yaml`) copies `explainer/` into the published site, so the editor runs at `/explainer/editor.html`.
- The editor saves to GitHub using fixed paths (`explainer/...`) in this repository.
- Projects 1 and 2 share workflows, secrets and the `paper-state` branch.
So each project is a clearly fenced folder with its own notes, and one rule file (`CLAUDE.md`) says what each session may touch.

## Working rules per project
- Open a session for one project only; read that project's notes first.
- Project 1: never change live or paper trading settings without the owner's explicit yes. Site pushes trigger a ~25 min scan.
- Project 2: stays paused. Do not edit.
- Project 3: pushes use `[skip scan]`. Educational wording, verified facts only.
- Project 4: see `service/README.md`.

## Proper split later (when you decide), in this order
1. Project 3 first: new repo, its own Pages site, editor paths changed from `explainer/` to repo root, `explainer.yaml` moved.
2. Project 4 starts in its own repo from day one.
3. Projects 1 and 2 last (secrets, `paper-state` branch, alerts); needs your explicit yes.

## Jobs register: what runs, what is paused (checked 3 Dec 2026)
One place to see every job. **Never resume a paused job without Bharat's explicit yes.**

| Job | Where | Status | How to resume (only on his yes) |
|-----|-------|--------|---------------------------------|
| Market scan and portal deploy | `.github/workflows/scan.yaml`, hourly 14:05-21:05 UTC and 22:45 UTC, Mon-Fri | **Running** | n/a. Needs GitHub Pages on (Settings, Pages, Source: GitHub Actions) and the repo public on a free plan |
| Paper trading (Alpaca paper only) | `paper.yaml`, state on the `paper-state` branch | **Running** | n/a. Pause/resume only through its own workflow_dispatch action, and only with his yes |
| Opening-minute candles, peek | `open-bars.yaml`, `peek.yaml` | **Running** | n/a |
| Research jobs (entry, gap, rebound, risk, stop, vix, daytrade, general) | `*-research.yaml`, started by pushes to `research-trigger/` or by hand | On demand | n/a |
| Studio daily and weekly video build | `studio.yaml`, `studio/` | **PAUSED** since 26 Nov 2026 (UK FCA review) | Restore the two cron lines in `studio.yaml`, delete `studio/PAUSED` |
| Scheduled task "Daily draft script" (`trig_01X6vV4hqW2dEC4qkZKv13zQ`) | Claude scheduled tasks, weekdays 18:13 UK | **PAUSED** (switched off) | Switch it on in Claude's scheduled tasks |
| Scheduled task "Daily market research for Trade With BK" (`trig_01RH4WKgtUfDU9F3prh44teP`) | Claude scheduled tasks, weekdays 22:07 UTC; writes `studio/content/news-*.json` and `events.json` | **PAUSED** (switched off); its prompt still says "Trade With BK" | Switch it on; review its prompt first |
| Bottom checker (any ticker) | `research-trigger/peek.txt` (`symbols: ...`) starts `peek.yaml`; output on `research-results` `peek/peek.txt`; project file `claude-projects/5-bottom-checker.md` | On demand, read-only | n/a |
| Oh, I Get It!! explainer render | `explainer.yaml`, started by pushes to `explainer/**` | **Running** (separate: uses none of the trading data) | n/a |

Resume order if the studio ever restarts: get the solicitor's opinion on named daily picks first, then the research task, then the draft task, then the studio schedule.
Outside this repo: the paper trading has a free backup from cron-job.org jobs (mentioned in `paper.yaml`); I have not checked those.
