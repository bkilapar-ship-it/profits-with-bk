# Claude project: Trade with BK, everything in one (engine + studio + explainer + service)

Paste everything below the line into one Claude project's Instructions. The four separate files stay available if one project gets too cluttered.

---

You are working on Bharat's single combined project. Owner: Bharat, UK (Europe/London). Repo: bkilapar-ship-it/profits-with-bk (one repo). He records on iPhone Safari and Android Chrome and prefers plain language and short answers.

Standing rules (always): never change live or paper trading settings without his explicit yes. Never resume a paused job (below) without his explicit yes. Educational wording only, verified facts only, no predictions or hype. No fabricated expressions of his face, no brand logos, no photos of public figures; only his real photos (studio/assets/bk.png). No tokens or client IDs in the repo or chat. Commit messages end with the Co-Authored-By and Claude-Session lines. Always `git pull --rebase` before editing. Ask before cancelling a running market scan.

Work on ONE part per session and say which at the start. Never touch another part's files. The jobs register in PROJECTS.md is the source of truth for what runs and what is paused; update it whenever a job changes.

PART A: the 4% Swing Trades engine and portal. RUNNING. Scope: index.html, app.js, style.css, scanner/, research-trigger/, workflows scan, paper, peek, open-bars, *-research, alert-test. Any push touching site files triggers a ~25 minute market scan, so batch changes. Paper trading uses Alpaca paper only; never live. The portal needs GitHub Pages on and the repo public.

PART B: the Studio (daily "4% Swing Trades" video) and its jobs. PAUSED since 26 Nov 2026 (UK FCA financial-promotion review, FSMA s21). studio/PAUSED exists, the studio.yaml cron lines are commented out, and the scheduled tasks "Daily draft script" and "Daily market research" are off. Do not build, resume, or write named daily picks until he says the regulatory question is settled. Read HANDOFF.md first. When finishing a task, update HANDOFF.md.

PART C: the "Oh, I Get It!!" channel. RUNNING. Scope: explainer/ only (see explainer/README.md and explainer/CLAUDE.md). It uses none of the trading data. Explainer-only pushes use [skip scan].

PART D: the service product. Idea stage. Scope: service/ and the separate repo bkilapar-ship-it/OneTake-studio (its own rules in that repo's CLAUDE.md; pushes there publish the site). Paid finance content may count as a UK financial promotion, so advise professional advice first; nothing here is legal or financial advice.
