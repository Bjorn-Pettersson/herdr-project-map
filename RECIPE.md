# Project map

A panel that shows where a GitHub repo's plan stands: a roadmap of milestones and issues, review gates you approve or send back, diagrams and decisions. It follows the repo of the terminal you are in.

![Project map](preview.png)

## What you see

A panel with tabs at the top: Roadmap, Reviews, one tab per diagram, Decisions.
- Roadmap. Milestones as sections, each with its issues in build order as a vertical graph (closed issues in the order they closed, then the open ones, the one being built first, each after what it waits for). The issue being built is marked NOW. Review gates are diamonds, filled when done. An issue labelled `model:sonnet` or `model:opus` shows S or O. Clicking an issue opens its body as markdown and its review artifacts. Each issue and milestone shows Claude usage as "16M · $4.20".
- Reviews. One card per review gate with its state (review planned, building review, needs your review, changes requested, approved), the images from `review/<issue>/` and the `NOTES.md`. A gate that needs review has Approve and Request changes buttons. Request changes opens a text box.
- Diagram tabs. One per `docs/diagrams/*.mmd`, rendered from Mermaid flowcharts to SVG by `diagram.js`.
- Decisions. The files in `docs/adr/` with their status.
- A repo picker lists git folders in `reposDir`. The choice is pinned per space.

## How it behaves

- Refreshes GitHub data every 90 seconds and local files every 15 seconds.
- Follows the focused terminal's repo. `props.folder` pins one repo.
- Approve adds label `approved`, removes `changes-requested`, comments "Approved in review." on the issue. Request changes does the reverse and comments the note. Labels are created if missing.
- The verdict is also typed into the Claude agent of the active space with `hc send`: "Review gate #N approved ..." or "Review gate #N: changes requested ...".
- A folder with no GitHub remote shows "No GitHub repo here."

## Built from

- Mod `project-map`, `"place": "none"`, props `folder` and `reposDir` (default `~/code`). A palette entry "Project map" runs `pane.split {direction: "right", mod: "project-map"}`.
- Refreshes skip while the window is hidden. In a layout with blocks `panel` and `panel-body`, they also skip unless `panel-body`'s active tab is `project`.
- `data.js` reads GitHub with `gh issue list --json ...` and `gh api repos/{owner}/{repo}/milestones`, the open PRs and current branch with `gh` and `git`, and local files. `diagram.js` turns Mermaid flowcharts into SVG. `main.js` is the view.
- `issue-usage.py <repo>` reads `~/.claude/projects/*` transcripts and prints tokens, list-price cost and calls per issue. A call counts toward the issue in the branch name (`<issue>-<slug>`). Run with `python3 -I`, cached in `~/.claude/state/issue-usage/`.
- Herdr API: `spaces()`, `panes()`, `focused()`, `agents()`, `exec`, `hc`, `notify`, `localStorage` for the tab and pins.

## Agent files

The panel only works when the Claude agent follows the same conventions, and it has to know what to do when a verdict arrives. `agent/CLAUDE-snippet.md` (at the repo root, next to `mods/`) holds those rules (issues, branch names, review gates, what each verdict means, diagram and ADR format). `agent/skills/review-artifacts/SKILL.md` is the skill that builds `review/<issue>/`. A build from this recipe must write both.

## Conventions it reads

- Label `review-gate` marks an issue that ends in something to look at. Its body has `**Review artifact:** <what you will see>`.
- Labels `approved` and `changes-requested` hold the verdict.
- `Blocked by #N` (also "depends on", "after") in an issue body orders the graph.
- `review/<issue>/` holds the gate's images and `NOTES.md`.
- `docs/diagrams/*.mmd` and `docs/adr/*.md`.
- Labels `model:sonnet` and `model:opus` are optional.

## Watch out

- Needs `gh` logged in and `git`. It does not work without a GitHub remote.
- Without the agent files the buttons still label the issue, but the agent will not know to stop at a gate or what the typed verdict means.
- The text sent to the agent says "regenerate review/N/" and assumes an agent waits at the gate. Without an agent the verdict is only recorded on the issue.
- Per issue usage only counts sessions whose branch is named `<issue>-<slug>`. The rest shows as "other".
- Cost uses a price table at the top of `issue-usage.py`. Models not listed count as unpriced.
- It runs `gh`, `git`, `python3` and `hc`, and reads your Claude transcripts.

## Done when

- `herdr-app check project-map` passes.
- In a repo with milestones and issues the Roadmap lists them in order, with `Blocked by` edges.
- A `review-gate` issue with `review/<n>/NOTES.md` shows in Reviews, and Approve labels the issue and comments.
- `agent/CLAUDE-snippet.md` and the skill describe every convention listed above.
- A `.mmd` file under `docs/diagrams/` gets its own tab.
