## Project map conventions

The Herdr Project map panel reads this repo from GitHub and a few folders. Follow these so it shows the plan and the reviews.

### Issues and milestones
- Plans and progress live in GitHub issues and milestones, not in files. One milestone per build phase.
- Each issue is one vertical slice with its done criteria and the check that proves it.
- An issue that waits for another says `Blocked by #N` in its body. The roadmap orders and links issues by this line.
- Work on a branch named `<issue-number>-<slug>`. The panel marks the issue of the checked out branch as NOW, and counts Claude tokens per issue by branch name.
- Optional labels `model:sonnet` and `model:opus` show as S and O next to the issue.

### Review gates
- Label an issue `review-gate` when the build must stop for a person to look at the result. About one per milestone, on its riskiest visible slice.
- A gate issue's body has a line `**Review artifact:** <what the reviewer will see>`.
- After the gate's PR merges, produce the artifact with the `review-artifacts` skill: images and a `NOTES.md` in `review/<issue>/`. Then stop and wait. Do not start the next issue.
- The verdict arrives in your prompt, typed by the panel, and as a label on the issue:
  - `Review gate #N approved ...` (label `approved`): continue with the next issue.
  - `Review gate #N: changes requested ...` (label `changes-requested`): make small changes on a new branch for the same issue, regenerate `review/<N>/`, and stop at the gate again. After two rounds, or when the change touches the design, write the rest as new issues and re-plan the milestone.

### Diagrams and decisions
- `docs/diagrams/<name>.mmd`: Mermaid flowcharts only (`flowchart TD`, nodes, labelled edges, subgraphs). The first line is `%% <Title>`, which names the panel tab. Keep each file under 3 KB (about 25 nodes) and edit only the lines that changed. The panel draws them, so do not render or screenshot them.
- `docs/adr/*.md`: one file per decision, with a line `Status: accepted` (or proposed, superseded). The title is the first `# ` heading.
- Update the diagrams when a milestone changes what they show.
