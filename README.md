# Herdr project map

A Herdr panel that shows where a GitHub project stands and lets you approve the work Claude is waiting on.

![Roadmap and Reviews tabs](preview.png)

It has four kinds of tab:

- **Roadmap.** Milestones and their issues as a timeline, in the order they will be built. Review gates are diamonds. If you use Claude Code, each issue shows the tokens and list-price cost it took.
- **Reviews.** One card per review gate, with the screenshots and notes Claude left in `review/<issue>/`. A gate waiting on you has Approve and Request changes buttons.
- **One tab per diagram** in `docs/diagrams/*.mmd`.
- **Decisions.** The ADRs in `docs/adr/`.

The panel follows the repo of the terminal you have focused.

`mods/project-map/RECIPE.md` describes the panel in enough detail to rebuild it.

## What you need

- The Herdr desktop app, 0.1.20 or later.
- `gh` logged in, `git` and `python3`.
- A repo on GitHub with milestones and issues.

Tested on Linux.

## Install

1. Copy the mod into Herdr's mods folder:
   ```
   cp -r mods/project-map ~/.config/herdr-app/mods/
   ```
2. Open it from the command palette by typing "Project map", which splits it to the right of the current pane. Or add it to a layout as a block with `"content": { "mod": "project-map" }`. Two optional props:
   - `folder` always shows one repo.
   - `reposDir` is the folder the repo picker lists. The default is `~/code`.
3. Teach your Claude agent the conventions. Without this the buttons still label the issue, but the agent won't stop at a gate or know what to do with your answer.
   ```
   cat agent/CLAUDE-snippet.md >> ~/.claude/CLAUDE.md
   cp -r agent/skills/review-artifacts ~/.claude/skills/
   ```
   You can also append the snippet to a single repo's `CLAUDE.md` instead.

## How a review works

1. Claude finishes an issue labelled `review-gate`, saves screenshots and a short `NOTES.md` to `review/<issue>/`, and stops.
2. The gate shows up in Reviews as "needs your review".
3. Approve adds the label `approved` and a comment to the issue. Request changes asks for a note, then adds `changes-requested` and posts the note.
4. If a Claude agent runs in the same Herdr space, the panel also types your answer into it, so it continues or makes the changes.

`agent/CLAUDE-snippet.md` lists all the conventions the panel reads: `Blocked by #N` lines, branch names, labels and folders.

The [claude-codeclr](https://github.com/Bjorn-Pettersson/claude-codeclr) repo has the full workflow these conventions come from, with a loop that builds one issue per fresh Claude session.

## What it reads and runs

It runs `gh` and `git` in the repo, and `python3 issue-usage.py`, which reads your Claude Code transcripts in `~/.claude/projects/` to count tokens per issue. A token count only goes to an issue when the session's branch name starts with that issue's number, for example `12-login-form`.

The panel's own code makes no network calls. `gh` talks to GitHub.

## Licence

MIT.
