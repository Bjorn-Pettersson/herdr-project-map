// Reads a repo's plan and review state. Everything comes from GitHub (milestones,
// issues, open PRs) and a few repo folders, so the panel works in any repo that
// follows these conventions:
//   label review-gate            an issue that ends in something to look at
//   labels approved / changes-requested   the verdict on a gate
//   "Blocked by #N" in a body    an issue that waits for another
//   review/<issue>/              the gate's images and NOTES.md
//   docs/diagrams/*.mmd          one tab per Mermaid flowchart
//   docs/adr/*.md                the Decisions tab
import * as fs from "fs/promises";
import { exec, appHome, home } from "herdr";

// Tokens, list-price cost and code mode per issue, from Claude Code transcripts
// (issue-usage.py in this mod's folder, which caches per transcript, so reruns are cheap).
// Branches must be named <issue number>-<slug> for a call to count toward an issue.
export async function loadUsage(root) {
  const r = await exec("python3", ["-I", `${appHome()}/mods/project-map/issue-usage.py`, root], { timeout: 180000 });
  return JSON.parse(r.stdout).issues;
}

export const GATE = "review-gate", APPROVED = "approved", CHANGES = "changes-requested";
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const NOTES = ["NOTES.md", "README.md", "notes.md", "review.md"];

async function gh(args, cwd) {
  const r = await exec("gh", args, { cwd, timeout: 45000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "gh failed");
  return JSON.parse(r.stdout || "null");
}

export async function repoRoot(cwd) {
  if (!cwd) return null;
  const r = await exec("git", ["rev-parse", "--show-toplevel"], { cwd });
  return r.code === 0 ? r.stdout.trim() : null;
}

const blockedBy = (body) => {
  const out = new Set();
  for (const m of (body ?? "").matchAll(/(?:blocked by|depends on|after)\s*:?\s*((?:#\d+[\s,]*(?:and\s*)?)+)/gi))
    for (const n of m[1].matchAll(/#(\d+)/g)) out.add(+n[1]);
  return [...out];
};

// Closed issues in the order they closed, then open ones: the one being built
// first, then each after what it waits for, else by number.
function order(list) {
  const done = list.filter((i) => !i.open).sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0) || a.n - b.n);
  const open = list.filter((i) => i.open).sort((a, b) => Number(b.active) - Number(a.active) || a.n - b.n);
  const placed = new Set(done.map((i) => i.n)), out = [], openNs = new Set(open.map((i) => i.n));
  while (open.length) {
    const k = open.findIndex((i) => i.after.every((d) => placed.has(d) || !openNs.has(d)));
    const [next] = open.splice(k < 0 ? 0 : k, 1);
    placed.add(next.n); out.push(next);
  }
  return [...done, ...out];
}

export async function loadGithub(root) {
  const [issues, milestones, prs, branch] = await Promise.all([
    gh(["issue", "list", "--state", "all", "--limit", "500", "--json", "number,title,state,milestone,labels,closedAt,body,url"], root),
    gh(["api", "repos/{owner}/{repo}/milestones?state=all&per_page=100"], root),
    gh(["pr", "list", "--state", "open", "--json", "number,headRefName,url"], root),
    exec("git", ["branch", "--show-current"], { cwd: root }).then((r) => r.stdout.trim()),
  ]);
  const active = new Set();
  for (const name of [...prs.map((p) => p.headRefName), branch]) { const m = /^(\d+)-/.exec(name ?? ""); if (m) active.add(+m[1]); }
  const items = issues.map((i) => {
    const labels = i.labels.map((l) => l.name);
    return { n: i.number, title: i.title, open: i.state === "OPEN", closedAt: i.closedAt ? Date.parse(i.closedAt) : null,
      milestone: i.milestone?.number ?? null, labels, model: labels.includes("model:opus") ? "o" : labels.includes("model:sonnet") ? "s" : null, gate: labels.includes(GATE), approved: labels.includes(APPROVED),
      changes: labels.includes(CHANGES), after: blockedBy(i.body), body: i.body ?? "", url: i.url, active: active.has(i.number) && i.state === "OPEN" };
  });
  const ms = milestones
    .sort((a, b) => (a.due_on && b.due_on ? a.due_on.localeCompare(b.due_on) : 0) || a.number - b.number)
    .map((m) => ({ n: m.number, title: m.title, description: m.description ?? "", open: m.state === "open", url: m.html_url,
      issues: order(items.filter((i) => i.milestone === m.number)) }));
  const loose = order(items.filter((i) => i.milestone === null && i.open));
  return { milestones: ms, loose, items, branch, at: Date.now() };
}

// Where a gate stands: planned, building, review (waiting for the person),
// changes (sent back) or approved.
export function gateState(i, hasArtifacts) {
  if (i.approved) return "approved";
  if (i.changes) return "changes";
  if (hasArtifacts || !i.open) return "review";
  return i.active ? "building" : "planned";
}

async function list(dir) { try { return await fs.readdir(dir); } catch { return []; } }
async function text(path) { try { return await fs.readFile(path, "utf8"); } catch { return null; } }

// Diagrams, decisions and which gates have artifacts: cheap local reads.
export async function loadLocal(root) {
  const diagrams = [];
  for (const f of (await list(`${root}/docs/diagrams`)).filter((f) => /\.(mmd|mermaid)$/.test(f)).sort()) {
    const src = await text(`${root}/docs/diagrams/${f}`);
    if (src != null) diagrams.push({ file: `docs/diagrams/${f}`, name: titleOf(src, f), src });
  }
  // Without its own file, the first Mermaid block in ARCHITECTURE.md is the Architecture tab.
  if (!diagrams.some((d) => /architecture/i.test(d.file))) {
    for (const p of ["docs/ARCHITECTURE.md", "ARCHITECTURE.md"]) {
      const m = /```mermaid\n([\s\S]*?)```/.exec((await text(`${root}/${p}`)) ?? "");
      if (m) { diagrams.unshift({ file: p, name: "Architecture", src: m[1] }); break; }
    }
  }
  const adrs = [];
  for (const f of (await list(`${root}/docs/adr`)).filter((f) => f.endsWith(".md")).sort()) {
    const src = (await text(`${root}/docs/adr/${f}`)) ?? "";
    adrs.push({ file: `docs/adr/${f}`, title: /^#\s+(.+)$/m.exec(src)?.[1] ?? f, status: /^\s*\**status\**\s*:\s*\**\s*(\w+)/im.exec(src)?.[1] ?? null, src });
  }
  const reviews = {};
  for (const d of await list(`${root}/review`)) if (/^\d+$/.test(d)) reviews[+d] = (await list(`${root}/review/${d}`)).sort();
  return { diagrams, adrs, reviews };
}

function titleOf(src, file) {
  const t = /^%%\s*(?:title:\s*)?(.+)$/m.exec(src)?.[1] ?? /^\s*title:\s*(.+)$/m.exec(src)?.[1];
  if (t) return t.trim();
  const base = file.replace(/\.(mmd|mermaid)$/, "").replace(/^\d+[-_]/, "").replace(/[-_]/g, " ");
  return base.charAt(0).toUpperCase() + base.slice(1);
}

// One gate's artifacts: images copied into the data folder for image(), and the notes.
const hash = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 2166136261).toString(16);
export async function loadArtifacts(root, n, files) {
  const dir = `${root}/review/${n}`, out = { images: [], notes: null };
  await fs.mkdir(`${appHome()}/data/project-map`, { recursive: true });
  for (const f of files) {
    if (NOTES.includes(f)) { out.notes = await text(`${dir}/${f}`); continue; }
    if (!IMAGE.test(f)) continue;
    try {
      const bytes = await fs.readFile(`${dir}/${f}`);
      const size = dimensions(bytes);
      if (!size) continue;
      const ext = f.split(".").pop().toLowerCase();
      const path = `data/project-map/${hash(`${dir}/${f}:${bytes.length}`)}.${ext}`;
      if (!(await fs.exists(`${appHome()}/${path}`))) await fs.writeFile(`${appHome()}/${path}`, bytes);
      out.images.push({ name: f, file: `${dir}/${f}`, path, ...size });
    } catch {
      // Gone mid-read, e.g. during a git checkout. Flag it so the panel reads the gate again.
      out.missed = true;
    }
  }
  return out;
}

// Width and height from the file's header. Copied from mods/issues/pictures.js
// (mods can't import across folders): keep the two the same.
function dimensions(b) {
  const u16 = (i) => (b[i] << 8) | b[i + 1], u32 = (i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const ascii = (from, to) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return { width: u32(16), height: u32(20) };
  if (ascii(0, 4) === "GIF8") return { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff || b[i + 1] === 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: u16(i + 7), height: u16(i + 5) };
      i += 2 + u16(i + 2);
    }
    return null;
  }
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
    const kind = ascii(12, 16);
    if (kind === "VP8X") return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (kind === "VP8 ") return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
    if (kind === "VP8L") {
      const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
  }
  const head = ascii(0, Math.min(b.length, 2000));
  if (/<svg\b/.test(head)) {
    const w = /<svg[^>]*\bwidth="([\d.]+)/.exec(head)?.[1], h = /<svg[^>]*\bheight="([\d.]+)/.exec(head)?.[1];
    if (w && h) return { width: Math.round(+w), height: Math.round(+h) };
    const vb = /viewBox="[\d.\s-]*?([\d.]+)\s+([\d.]+)"/.exec(head);
    if (vb) return { width: Math.round(+vb[1]), height: Math.round(+vb[2]) };
  }
  return null;
}

// Verdicts: a label and a comment on the gate issue, so the repo keeps the record.
export async function verdict(root, n, approve, note) {
  const ensure = (name, color, about) => exec("gh", ["label", "create", name, "--color", color, "--description", about, "--force"], { cwd: root });
  await ensure(APPROVED, "2da44e", "Review gate approved");
  await ensure(CHANGES, "d93f0b", "Review gate sent back with changes");
  const args = approve ? ["--add-label", APPROVED, "--remove-label", CHANGES] : ["--add-label", CHANGES, "--remove-label", APPROVED];
  const r = await exec("gh", ["issue", "edit", String(n), ...args], { cwd: root });
  if (r.code !== 0) throw new Error(r.stderr.trim());
  const body = approve ? `Approved in review.${note ? `\n\n${note}` : ""}` : `Changes requested in review:\n\n${note}`;
  await exec("gh", ["issue", "comment", String(n), "--body", body], { cwd: root });
}
