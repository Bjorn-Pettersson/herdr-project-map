# Herdr project map

A Herdr panel that shows where a GitHub repo's plan stands: a roadmap of milestones and issues, review gates with Approve and Request changes buttons, Mermaid diagrams and ADRs.

`mods/project-map/RECIPE.md` describes it in full and is the brief to rebuild it from scratch.

## Install

1. Copy `mods/project-map/` into `~/.config/herdr-app/mods/`. Herdr never overwrites an existing mod, so rename on a clash.
2. Needs `gh` logged in, `git` and `python3`.
3. Add it to a layout as a block, or open it with `pane.split {mod: "project-map"}`. It follows the repo of the focused terminal. Props:
   - `folder`: pin one repo.
   - `reposDir`: folder whose git repos the picker lists. Default `~/code`.
4. The panel needs your Claude agent to follow the same conventions: stop at review gates, build `review/<issue>/`, and act on the verdict the panel types into its prompt.
   - Append `agent/CLAUDE-snippet.md` to the `CLAUDE.md` of each repo (or to `~/.claude/CLAUDE.md`).
   - Copy `agent/skills/review-artifacts/` to `~/.claude/skills/` (or `.claude/skills/` in the repo).

For the full process behind these conventions (one fresh Claude session per issue with `/codeclr`, and a loop that runs them), see [claude-codeclr](https://github.com/Bjorn-Pettersson/claude-codeclr).

## What it touches

It runs `gh`, `git` and `python3 issue-usage.py` (reads your Claude transcripts for per-issue token counts). A verdict button adds labels and a comment to the issue and sends a line to an agent through `hc send`. It makes no network calls of its own, but `gh` does.

## Licence

MIT.
