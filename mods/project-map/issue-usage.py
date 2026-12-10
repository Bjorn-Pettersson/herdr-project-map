#!/usr/bin/env python3
"""Tokens, list-price cost and code mode per GitHub issue of one repo, from Claude Code transcripts.

  issue-usage.py <repo root>     prints JSON and writes ~/.claude/state/issue-usage/<repo>.json

Each API call made while the session's working directory was inside the repo counts toward the issue
of the branch checked out then (branches are named <issue>-<slug>); anything else is "other".
The branch comes from the transcript's gitBranch, or, for sessions started outside the repo (which
record no branch), from the last `git checkout`/`git switch`/`gh pr merge` command run before the call.
Subagents count toward the issue and mode their parent session had when they started.
The mode is the last /codereg, /codeclr, /codeasc or /codeorc command in the session, else codereg.
Results per transcript are cached by size and mtime, so a rerun only reads files that changed."""
import bisect, json, re, subprocess, sys
from pathlib import Path

PRICE = {"claude-opus-5-5": (4, 20, .20), "claude-sonnet-5-5": (2, 10, .10), "claude-haiku-5-5": (.10, .50, .01),
         "claude-opus-5": (5, 25, .50), "claude-sonnet-5": (2, 10, .20)}  # $/M: input, output, cache read
MODE_CMD = re.compile(r"<command-name>/(codereg|codeclr|codeasc|codeorc)</command-name>")
SWITCH = re.compile(r"git\s+(?:checkout|switch)(?:\s+-\w+)*\s+(\w[\w./-]*)")
ISSUE = re.compile(r"^(\d+)-")
STATE = Path.home() / ".claude/state/issue-usage"


def text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(c.get("text", "") for c in content if isinstance(c, dict))
    return ""


def tokens(u):
    """input, output, cache read, 5 min cache write, 1 h cache write"""
    w1 = (u.get("cache_creation") or {}).get("ephemeral_1h_input_tokens", 0) or 0
    w = u.get("cache_creation_input_tokens", 0) or 0
    return [u.get("input_tokens", 0) or 0, u.get("output_tokens", 0) or 0,
            u.get("cache_read_input_tokens", 0) or 0, max(w - w1, 0), w1]


def add(acc, key, model, t):
    slot = acc.setdefault(key[0], {}).setdefault(key[1], {}).setdefault(model, [0] * 6)
    for i, v in enumerate(t):
        slot[i] += v
    slot[5] += 1  # calls


def parse_main(path, repo):
    """Returns (usage {issue: {mode: {model: [in,out,rd,w5,w1,calls]}}}, timeline [(ts, issue, mode)])."""
    mode, hbranch, calls, timeline = "codereg", None, {}, []
    for line in path.open(errors="replace"):
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        m = e.get("message") or {}
        if e.get("type") == "user":
            found = MODE_CMD.findall(text_of(m.get("content")))
            if found:
                mode = found[-1]
        branch = e.get("gitBranch")
        if branch and branch != "HEAD":
            hbranch = branch
        if e.get("type") != "assistant":
            continue
        for c in m.get("content") or []:
            if isinstance(c, dict) and c.get("type") == "tool_use" and c.get("name") == "Bash":
                cmd = str((c.get("input") or {}).get("command", ""))
                if "gh pr merge" in cmd:
                    hbranch = "main"
                sw = SWITCH.findall(cmd)
                if sw:
                    hbranch = sw[-1]
        issue = ISSUE.match(hbranch or "")
        key = (issue.group(1) if issue else "other", mode)
        if e.get("timestamp"):
            timeline.append((e["timestamp"], key[0], mode))
        if m.get("usage") and m.get("model") not in (None, "<synthetic>") and str(e.get("cwd", "")).startswith(repo):
            calls[m["id"]] = (key, m["model"], tokens(m["usage"]))  # one call spans lines: keep the last
    usage = {}
    for key, model, t in calls.values():
        add(usage, key, model, t)
    return usage, timeline


def parse_sub(path, repo, timeline):
    calls, first = {}, None
    for line in path.open(errors="replace"):
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        first = first or e.get("timestamp")
        m = e.get("message") or {}
        if e.get("type") == "assistant" and m.get("usage") and m.get("model") not in (None, "<synthetic>") \
                and str(e.get("cwd", "")).startswith(repo):
            calls[m["id"]] = (m["model"], tokens(m["usage"]))
    key = ("other", "codereg")
    if first and timeline:
        i = bisect.bisect_right([t[0] for t in timeline], first) - 1
        if i >= 0:
            key = (timeline[i][1], timeline[i][2])
    usage = {}
    for model, t in calls.values():
        add(usage, key, model, t)
    return usage


def merge(into, usage):
    for issue, modes in usage.items():
        for mode, models in modes.items():
            for model, t in models.items():
                add(into, (issue, mode), model, t[:5])
                into[issue][mode][model][5] += t[5] - 1


def main():
    repo = str(Path(sys.argv[1]).resolve())
    STATE.mkdir(parents=True, exist_ok=True)
    cache_file = STATE / f"cache-{Path(repo).name}.json"
    cache = json.loads(cache_file.read_text()) if cache_file.exists() else {}
    projects = Path.home() / ".claude/projects"
    found = subprocess.run(["grep", "-rlF", "--include=*.jsonl", repo, str(projects)],
                           capture_output=True, text=True).stdout.split()
    mains = sorted({p for p in found if "/subagents/" not in p})
    new_cache, total, sessions = {}, {}, {}
    for p in mains:
        path = Path(p)
        subs = sorted(path.with_suffix("").glob("subagents/**/*.jsonl"))
        sig = [[str(f), f.stat().st_size, f.stat().st_mtime] for f in [path, *subs]]
        hit = cache.get(p)
        if hit and hit["sig"] == sig:
            usage = hit["usage"]
        else:
            usage, timeline = parse_main(path, repo)
            for s in subs:
                merge(usage, parse_sub(s, repo, timeline))
        new_cache[p] = {"sig": sig, "usage": usage}
        merge(total, usage)
        for issue in usage:
            sessions.setdefault(issue, set()).add(path.stem)
    cache_file.write_text(json.dumps(new_cache))

    out = {"repo": repo, "issues": {}}
    for issue, modes in total.items():
        r = {"tokens": 0, "output": 0, "cost": 0.0, "calls": 0, "unpriced": 0, "modes": {}, "models": {},
             "sessions": len(sessions.get(issue, ()))}
        for mode, models in modes.items():
            for model, (i, o, rd, w5, w1, n) in models.items():
                tok = i + o + rd + w5 + w1
                price = PRICE.get(model)
                cost = (i * price[0] + o * price[1] + rd * price[2] + w5 * price[0] * 1.25 + w1 * price[0] * 2) / 1e6 if price else 0
                r["unpriced"] += 0 if price else tok
                r["tokens"] += tok; r["output"] += o; r["cost"] += cost; r["calls"] += n
                mm = r["modes"].setdefault(mode, {"tokens": 0, "cost": 0.0})
                mm["tokens"] += tok; mm["cost"] += cost
                md = r["models"].setdefault(model.replace("claude-", ""), {"tokens": 0, "cost": 0.0})
                md["tokens"] += tok; md["cost"] += cost
        out["issues"][issue] = r
    text = json.dumps(out, indent=1)
    (STATE / f"{Path(repo).name}.json").write_text(text)
    print(text)


if __name__ == "__main__":
    main()
