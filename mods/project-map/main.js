// Project map: where a repo's plan stands. Tabs: Roadmap (milestones and issues
// as a graph into the future, review gates as diamonds), Reviews (each gate's
// artifacts and the verdict buttons), one tab per docs/diagrams/*.mmd, and
// Decisions (docs/adr). Follows the focused pane's repo, or props.folder.
// Conventions: data.js. Props: folder (pin one repo), reposDir (where the repo picker looks, default ~/code).
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, theme, exec, hc, agents, notify, checking, window, props, layout, home } from "herdr";
import * as fs from "fs/promises";
import { repoRoot, loadGithub, loadLocal, loadArtifacts, gateState, verdict, loadUsage } from "./data.js";

const tok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : `${Math.round(n / 1000)}k`);
const usd = (n) => `$${n.toFixed(2)}`;
import * as diagram from "./diagram.js";

const GH_EVERY = 90000, LOCAL_EVERY = 15000;
const STATE = {
  planned: ["review planned", "dim"], building: ["building review", "working"], review: ["needs your review", "blocked"],
  changes: ["changes requested", "ansi1"], approved: ["approved", "ansi2"],
};

function find(node, id) {
  if (node?.id === id) return node;
  for (const c of node?.children ?? []) { const f = find(c, id); if (f) return f; }
  return null;
}

export default class ProjectMap extends View {
  init(_props, cx) {
    this.tab = localStorage.getItem("tab") ?? "roadmap";
    // A repo pinned to a space wins over the focused pane's folder: an agent started
    // in ~ works in a repo its terminal folder never shows.
    try { this.pins = JSON.parse(localStorage.getItem("pins") ?? "{}") ?? {}; } catch { this.pins = {}; }
    this.picking = false;
    this.roots = {};          // cwd -> repo root (or "" for none)
    this.data = {};           // root -> { gh, local, error, loading, ghAt }
    this.expanded = new Set();
    this.art = {};            // "root#n" -> { sig, images, notes }
    this.scales = {};
    this.cache = {};          // diagram src -> parsed layout
    this.width = 360;
    this.scroll = ScrollHandle.new();
    this.scrolledTo = null;
    this.sendBack = null;     // gate number being sent back
    this.note = InputState.new({ placeholder: "What should change? Enter sends" });
    this.note.on("submit", (_e, cx) => this.submitChanges(cx));
    if (checking()) return;
    cx.timer.every(LOCAL_EVERY, (cx) => this.tick(cx));
  }

  // Skip refreshes while nobody can see the panel. A layout that keeps it as a tab of a
  // block with ids "panel" and "panel-body" (tab id "project") counts it hidden on other tabs.
  shown() {
    if (props()?.folder) return true;
    if (window()?.visible === false) return false;
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    if (panel && body) return !panel.hidden && body.active === "project";
    return true;
  }

  cwd() {
    if (props()?.folder) return props().folder;
    const space = spaces().find((s) => s.active), f = focused();
    if (space?.machine) return null;
    if (this.pins[space?.id]) return this.pins[space.id];
    const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
    return pane?.cwd || f?.cwd || space?.folder || null;
  }

  tick(cx) {
    if (!this.shown() || !this.root) return;
    const d = this.data[this.root];
    this.load(this.root, cx, !d?.ghAt || Date.now() - d.ghAt > GH_EVERY);
  }

  load(root, cx, withGithub) {
    const d = (this.data[root] ??= {});
    if (d.loading) return;
    d.loading = true;
    cx.spawn(async (cx) => {
      try {
        d.local = await loadLocal(root);
        if (withGithub || !d.gh) {
          d.gh = await loadGithub(root); d.ghAt = Date.now(); d.error = null;
          d.usage = await loadUsage(root).catch(() => d.usage ?? null);
        }
      } catch (e) {
        const msg = String(e?.message ?? e);
        d.error = /no git remote|not a git repository|could not determine/i.test(msg) ? "No GitHub repo here. The roadmap needs milestones and issues on GitHub." : msg;
        d.ghAt = Date.now();
      }
      d.loading = false;
      cx.notify();
    });
    cx.notify();
  }

  // The repo follows the focused pane; resolving a new folder is one git call.
  follow(cx) {
    const cwd = this.cwd();
    if (cwd === this.cwdSeen) return;
    this.cwdSeen = cwd;
    if (!cwd) { this.root = null; return; }
    if (cwd in this.roots) { this.root = this.roots[cwd] || null; if (this.root && !this.data[this.root]) this.load(this.root, cx, true); return; }
    cx.spawn(async (cx) => {
      const root = checking() ? null : await repoRoot(cwd);
      this.roots[cwd] = root ?? "";
      if (this.cwdSeen === cwd) { this.root = root; if (root && !this.data[root]) this.load(root, cx, true); }
      cx.notify();
    });
  }

  pin(root, cx) {
    const space = spaces().find((s) => s.active);
    if (!space) return;
    if (root) this.pins[space.id] = root; else delete this.pins[space.id];
    localStorage.setItem("pins", JSON.stringify(this.pins));
    this.picking = false; this.cwdSeen = undefined; this.scrolledTo = null;
    cx.notify();
  }

  // Repos to pick from: git folders in props.reposDir (default ~/code), by name.
  picker(t, cx) {
    if (!this.repos) {
      this.repos = [];
      cx.spawn(async (cx) => {
        const base = props()?.reposDir ?? `${home()}/code`, out = [];
        let names = [];
        try { names = await fs.readdir(base); } catch {}
        for (const n of names.sort((a, b) => a.localeCompare(b))) if (await fs.exists(`${base}/${n}/.git`)) out.push(`${base}/${n}`);
        this.repos = out; cx.notify();
      });
    }
    const space = spaces().find((s) => s.active), pinned = this.pins[space?.id];
    return v_flex().id("picker").flex_1().min_h(0).p(10).gap(4).overflow_y_scrollbar()
      .child(div().pb(4).text_size(12).text_color(t.muted).child(`Show which repo in the space "${space?.name ?? ""}"?`))
      .when(Boolean(pinned), (e) => e.child(div().id("unpin").h(28).px(8).flex().items_center().rounded(6).text_size(12.3).text_color(t.foreground)
        .hover((st) => st.bg(t.hover)).on_click((_e, cx) => this.pin(null, cx)).child("Follow the focused terminal again")))
      .children(this.repos.map((r) => div().id(`repo-${r}`).h(28).px(8).flex().items_center().rounded(6).text_size(12.3)
        .bg(r === pinned ? t.selected : t.chrome).text_color(t.foreground).hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => this.pin(r, cx)).child(r.split("/").pop())));
  }

  select(tab) { this.tab = tab; localStorage.setItem("tab", tab); }

  agent() {
    const space = spaces().find((s) => s.active);
    const list = agents().filter((a) => a.space === space?.id);
    return (list.find((a) => a.program?.key === "claude") ?? list[0])?.address ?? null;
  }

  // The verdict goes on the issue (label and comment) and, when an agent works in
  // this space, into its prompt: the agent is waiting at the gate.
  decide(n, approve, note, cx) {
    const root = this.root, addr = this.agent();
    this.busy = n;
    cx.spawn(async (cx) => {
      try {
        await verdict(root, n, approve, note);
        const text = approve
          ? `Review gate #${n} approved in the project panel. Continue with the next issue.`
          : `Review gate #${n}: changes requested (also posted on the issue): ${note}\nMake the changes, regenerate review/${n}/, and stop at the gate again.`;
        if (addr) await hc(["send", addr, text]);
        notify({ title: approve ? `Approved #${n}` : `Sent #${n} back`, body: addr ? `Told agent ${addr}.` : "Recorded on the issue. No agent in this space.", level: "info", timeout: 4000 });
      } catch (e) {
        notify({ title: "Verdict failed", body: String(e?.message ?? e), level: "error" });
      }
      this.busy = null;
      this.load(root, cx, true);
    });
    cx.notify();
  }

  submitChanges(cx) {
    const note = this.note.value().trim();
    if (!note || this.sendBack == null) return;
    const n = this.sendBack;
    this.sendBack = null; this.note.set_value("");
    this.decide(n, false, note, cx);
  }

  // ---------- pieces

  chip(text, color, t) {
    return div().flex_none().px(6).h(17).flex().items_center().rounded(8).text_size(10.5).border(1).border_color(color).text_color(color).child(text);
  }

  // Assigned model (label model:sonnet / model:opus): S or O.
  modelTag(m, t) {
    if (!m) return div().flex_none().w(14);
    return div().flex_none().w(14).h(14).flex().items_center().justify_center().rounded(3).text_size(9.5).font_semibold()
      .bg(m === "o" ? t.accent : t.raised).text_color(m === "o" ? t.solid_foreground : t.muted)
      .tooltip(m === "o" ? "Opus" : "Sonnet").child(m.toUpperCase());
  }

  button(id, label, t, action, strong) {
    return div().id(id).flex_none().h(24).px(9).flex().items_center().rounded(6).text_size(11.5)
      .bg(strong ? t.solid : t.raised).text_color(strong ? t.solid_foreground : t.foreground).border(1).border_color(strong ? t.solid : t.border)
      .hover((s) => s.opacity(0.85)).on_click((_e, cx) => action(cx)).child(label);
  }

  bar(done, total, t, color, h = 5) {
    const f = total ? done / total : 0;
    return div().h(h).w_full().rounded(h).bg(t.border).overflow_hidden().child(div().h_full().w(`${Math.round(f * 1000) / 10}%`).bg(color ?? t.accent));
  }

  // ---------- header and progress

  summary(gh, t) {
    const ms = gh.milestones;
    const counted = ms.filter((m) => m.issues.length);
    const avg = counted.length ? counted.reduce((s, m) => s + m.issues.length, 0) / counted.length : 4;
    const done = ms.reduce((s, m) => s + m.issues.filter((i) => !i.open).length, 0);
    const total = ms.reduce((s, m) => s + m.issues.length, 0);
    const unsplit = ms.filter((m) => !m.issues.length && m.open).length;
    // One bar for the project: a segment per milestone, sized by its issues;
    // a milestone not split into issues yet gets an average-sized hatched slot.
    const segs = ms.map((m) => {
      const n = m.issues.length, d = m.issues.filter((i) => !i.open).length;
      return { m, w: n || avg, f: n ? d / n : 0, empty: !n };
    });
    const W = segs.reduce((s, x) => s + x.w, 0) || 1;
    const current = ms.find((m) => m.open && m.issues.some((i) => i.open)) ?? ms.find((m) => m.open);
    const order = ms.flatMap((m) => m.issues);
    const gates = order.filter((i) => i.gate);
    const local = this.data[this.root]?.local;
    const waiting = gates.find((g) => gateState(g, Boolean(local?.reviews[g.n]?.length)) === "review" || gateState(g, false) === "changes");
    const next = waiting ?? gates.find((g) => gateState(g, Boolean(local?.reviews[g.n]?.length)) !== "approved");
    let line;
    if (waiting) line = h_flex().gap(6).items_center().child(svg("mods/project-map/diamond.svg").size(11).text_color(t.blocked))
      .child(div().id("waiting").text_color(t.foreground).truncate().on_click(() => this.select("reviews")).child(`Your review: #${waiting.n} ${waiting.title}`));
    else if (next) {
      const before = order.slice(0, order.indexOf(next)).filter((i) => i.open).length;
      line = h_flex().gap(6).items_center().child(svg("mods/project-map/diamond-o.svg").size(11).text_color(t.muted))
        .child(div().truncate().child(`Next review #${next.n}, ${before ? `after ${before} issue${before === 1 ? "" : "s"}` : "next up"}`));
    } else line = div().child(gates.length ? "All review gates approved" : "No review gates planned (label review-gate)");
    return v_flex().flex_none().bg(t.chrome).gap(5).px(12).pt(2).pb(10).text_size(11.5).text_color(t.muted)
      .child(h_flex().h(9).w_full().gap(2).children(segs.map((s, i) =>
        div().id(`seg-${i}`).h_full().rounded(3).overflow_hidden().w(`${(s.w / W) * 100}%`).bg(s.empty ? t.surface : t.border)
          .border(s.empty ? 1 : 0).border_color(t.border)
          .child(div().h_full().w(`${s.f * 100}%`).bg(s.m === current ? t.accent : t.muted)))))
      .child(h_flex().justify_between().gap(8)
        .child(div().truncate().child(current ? `${current.title}: ${current.issues.filter((i) => !i.open).length} of ${current.issues.length}` : "No open milestone"))
        .child(div().flex_none().child(`${done}/${total} issues${unsplit ? `, ${unsplit} milestone${unsplit === 1 ? "" : "s"} not split` : ""}`)))
      .child(line);
  }

  tabs(local, t) {
    const list = [["roadmap", "Roadmap"], ["reviews", "Reviews"]];
    for (const d of local?.diagrams ?? []) list.push([`d:${d.file}`, d.name]);
    if (!local?.diagrams?.length) list.push(["diagrams", "Diagrams"]);
    list.push(["decisions", "Decisions"]);
    if (!list.some(([id]) => id === this.tab)) this.tab = "roadmap";
    return h_flex().id("pm-tabs").flex_none().bg(t.chrome).flex_wrap().gap(2).px(8).pb(6).border_b(1).border_color(t.border)
      .children(list.map(([id, label]) => div().id(`tab-${id}`).flex_none().h(24).px(8).flex().items_center().rounded(6).text_size(12)
        .bg(this.tab === id ? t.selected : t.chrome).text_color(this.tab === id ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.select(id); cx.notify(); }).child(label)));
  }

  // ---------- roadmap

  roadmap(gh, local, t) {
    const rows = [], lane = { past: true };
    const usage = this.data[this.root]?.usage ?? {};
    let nowAt = null;
    const laneCol = (node, above, below) => v_flex().w(26).flex_none().items_center()
      .child(div().w(2).h(9).bg(above)).child(node).child(div().w(2).flex_1().min_h(4).bg(below));
    const past = t.accent, future = t.border;
    const issueRow = (i) => {
      const hasArt = Boolean(local?.reviews[i.n]?.length), st = i.gate ? gateState(i, hasArt) : null;
      if (i.open && lane.past) { lane.past = false; nowAt = rows.length; rows.push(this.nowRow(t)); }
      const color = !i.open ? past : i.active ? t.working : t.dim;
      const node = i.gate
        ? svg(`mods/project-map/${!i.open || i.active ? "diamond" : "diamond-o"}.svg`).size(13).text_color(st === "review" ? t.blocked : st === "approved" ? t.ansi2 : color)
        : !i.open ? div().size(9).rounded(5).bg(color)
        : div().size(9).rounded(5).border(2).border_color(color).bg(i.active ? color : t.background);
      const line = i.open ? future : past;
      const open = this.expanded.has(i.n);
      rows.push(v_flex().id(`row-${i.n}`)
        .child(h_flex().id(`issue-${i.n}`).min_h(26).pr(10).items_stretch().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { open ? this.expanded.delete(i.n) : this.expanded.add(i.n); cx.notify(); })
          .child(laneCol(node, line, line))
          .child(h_flex().flex_1().min_w(0).gap(6).items_center().py(4)
            .child(div().flex_none().text_size(11).text_color(t.dim).child(`#${i.n}`))
            .child(this.modelTag(i.model, t))
            .child(div().flex_1().min_w(0).truncate().text_size(12.3).text_color(i.open ? t.foreground : t.muted).child(i.title))
            .when(i.active && !i.gate, (e) => e.child(this.chip("building", t.working, t)))
            .when(Boolean(st), (e) => e.child(this.chip(STATE[st][0], t[STATE[st][1]], t)))
            .when(i.open && i.after.length > 0, (e) => e.child(div().flex_none().text_size(10.5).text_color(t.dim).child(`after ${i.after.map((n) => `#${n}`).join(" ")}`)))
            .when(Boolean(usage[i.n]), (e) => e.child(this.usageTag(`use-${i.n}`, usage[i.n], t)))))
        .when(open, (e) => e.child(h_flex().items_stretch().child(laneCol(div(), line, line).w(26)).child(this.details(i, local, t, usage[i.n]).flex_1().min_w(0)))));
    };
    for (const m of gh.milestones) {
      const d = m.issues.filter((i) => !i.open).length, n = m.issues.length;
      const node = div().size(13).rounded(3).border(2).border_color(m.open ? (lane.past ? past : t.muted) : past).bg(!m.open ? past : t.background);
      rows.push(h_flex().id(`ms-${m.n}`).min_h(40).pr(10).items_stretch().mt(rows.length ? 4 : 0)
        .child(laneCol(node, rows.length ? (lane.past ? past : future) : t.chrome, lane.past && d > 0 ? past : future))
        .child(v_flex().flex_1().min_w(0).py(6).gap(4)
          .child(h_flex().gap(6).items_center()
            .child(div().flex_1().min_w(0).truncate().text_size(12.8).font_semibold().text_color(t.foreground).child(m.title))
            .when(m.issues.some((i) => usage[i.n]), (e) => e.child(this.usageTag(`muse-${m.n}`, this.sum(m.issues.map((i) => usage[i.n]).filter(Boolean)), t)))
            .child(div().flex_none().text_size(11).text_color(t.muted).child(n ? `${d}/${n}` : m.open ? "not split" : "closed")))
          .when(n > 0, (e) => e.child(this.bar(d, n, t, m.open ? t.accent : t.muted, 4)))
          .when(!n && Boolean(m.description), (e) => e.child(div().text_size(11.5).text_color(t.muted).child(m.description)))));
      if (!n && m.open) {
        if (lane.past) { lane.past = false; nowAt = rows.length; rows.push(this.nowRow(t)); }
        rows.push(h_flex().min_h(24).items_stretch().child(laneCol(div().size(7).rounded(4).border(1.5).border_color(t.dim), future, future))
          .child(div().py(4).text_size(11.5).text_color(t.dim).child("Issues are written when the milestone before it closes.")));
      }
      m.issues.forEach(issueRow);
    }
    if (gh.loose.length) {
      rows.push(h_flex().min_h(34).items_center().px(10).mt(6).text_size(12).font_semibold().text_color(t.muted).child("No milestone"));
      gh.loose.forEach(issueRow);
    }
    if (usage.other) rows.push(h_flex().id("use-other").min_h(30).items_center().gap(6).pl(30).pr(10).mt(8)
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child("Not tied to an issue: grilling, planning, docs, setup"))
      .child(this.usageTag("use-other-tag", usage.other, t)));
    if (!gh.milestones.length && !gh.loose.length) rows.push(div().p(14).text_size(12).text_color(t.muted).child("No milestones or open issues on GitHub yet."));
    // Open at "now" once per repo.
    if (nowAt != null && this.scrolledTo !== this.root) { this.scrolledTo = this.root; this.scroll.scroll_to_item(Math.max(0, nowAt - 3)); }
    return v_flex().id("roadmap").flex_1().min_h(0).pl(4).pt(6).pb(20).overflow_y_scrollbar().track_scroll(this.scroll).children(rows);
  }

  nowRow(t) {
    return h_flex().id("now").h(22).items_center().gap(6).pr(10)
      .child(div().w(26).flex_none().flex().justify_center().child(div().w(14).h(2).bg(t.accent)))
      .child(div().text_size(10.5).font_semibold().text_color(t.accent).child("NOW"))
      .child(div().flex_1().h(1).bg(t.accent).opacity(0.5));
  }

  // Claude usage summed over several issues (a milestone).
  sum(list) {
    const out = { tokens: 0, cost: 0, calls: 0, sessions: 0, modes: {}, models: {} };
    for (const u of list) {
      out.tokens += u.tokens; out.cost += u.cost; out.calls += u.calls; out.sessions += u.sessions;
      for (const [m, v] of Object.entries(u.modes)) { const x = (out.modes[m] ??= { tokens: 0, cost: 0 }); x.tokens += v.tokens; x.cost += v.cost; }
    }
    return out;
  }

  // "16M · $4.20": tokens Claude processed (input, cache and output) and the list-price cost.
  usageTag(id, u, t) {
    return div().id(id).flex_none().text_size(10.5).text_color(t.dim)
      .tooltip(`${tok(u.tokens)} tokens, ${usd(u.cost)} at list prices, ${u.calls} calls.`)
      .child(`${tok(u.tokens)} · ${usd(u.cost)}`);
  }

  usageDetails(u, t) {
    const line = (label, v) => h_flex().gap(8).text_size(11.5)
      .child(div().w(110).flex_none().text_color(t.muted).child(label))
      .child(div().text_color(t.foreground).child(`${tok(v.tokens)} tokens · ${usd(v.cost)}`));
    return v_flex().gap(3).p(8).rounded(6).bg(t.raised)
      .child(div().text_size(11).font_medium().text_color(t.muted).child(`Claude: ${tok(u.tokens)} tokens, ${usd(u.cost)} at list prices, ${u.calls} calls, ${u.sessions} session${u.sessions === 1 ? "" : "s"}`))
      .children(Object.keys(u.modes).length > 1 ? Object.entries(u.modes).map(([m, v]) => line(`/${m}`, v)) : [])
      .children(Object.entries(u.models).map(([m, v]) => line(m, v)))
      .when(u.unpriced > 0, (e) => e.child(div().text_size(11).text_color(t.dim).child(`${tok(u.unpriced)} tokens on models without a price.`)));
  }

  details(i, local, t, u) {
    const body = i.body.length > 1800 ? `${i.body.slice(0, 1800)}\n\n…` : i.body;
    return v_flex().gap(8).py(6).pr(10)
      .when(Boolean(body.trim()), (e) => e.child(div().text_size(12).text_color(t.foreground).child(TextView.markdown(`body-${i.n}`, body))))
      .when(i.gate, (e) => e.child(this.gateBody(i, local, t)))
      .when(Boolean(u), (e) => e.child(this.usageDetails(u, t)))
      .child(h_flex().gap(6).child(this.button(`gh-${i.n}`, "Open on GitHub", t, () => exec("xdg-open", [i.url]))));
  }

  // ---------- reviews

  gateBody(i, local, t) {
    const files = local?.reviews[i.n] ?? [], key = `${this.root}#${i.n}`, sig = files.join("|");
    const art = this.art[key];
    // Same file names can hide a failed read (files gone for a moment during a git checkout): retry those after 15 s.
    const stale = art?.sig !== sig || (art?.missed && Date.now() - art.at > 15000);
    if (files.length && stale && !art?.loading) {
      this.art[key] = { ...(art ?? {}), loading: true };
      const root = this.root;
      (this.later ??= []).push((cx) => cx.spawn(async (cx) => { this.art[key] = { sig, at: Date.now(), ...(await loadArtifacts(root, i.n, files)) }; cx.notify(); }));
    }
    const st = gateState(i, files.length > 0), w = Math.max(120, this.width - 70);
    const out = v_flex().gap(8);
    if (!files.length) return out.child(div().text_size(11.5).text_color(t.dim).child(`No artifacts yet. The agent puts them in review/${i.n}/ when the gate's work is done.`));
    for (const img of art?.images ?? []) {
      const h = Math.min(w * (img.height / img.width), 520);
      out.child(v_flex().id(`img-${i.n}-${img.name}`).gap(3).on_click(() => exec("xdg-open", [img.file]))
        .child(image(img.path).w(h < w * (img.height / img.width) ? h * (img.width / img.height) : w).h(h).rounded(4).border(1).border_color(t.border))
        .child(div().text_size(10.5).text_color(t.dim).child(img.name)));
    }
    if (art?.notes) out.child(div().text_size(12).text_color(t.foreground).child(TextView.markdown(`notes-${i.n}`, art.notes)));
    if (st === "approved") return out;
    if (this.sendBack === i.n) {
      return out.child(v_flex().gap(6)
        .child(div().id(`note-${i.n}`).h(28).px(8).rounded(6).border(1).border_color(t.input).bg(t.background).flex().items_center()
          .child(Input.new(this.note).w_full().text_size(12).text_color(t.foreground)))
        .child(h_flex().gap(6)
          .child(this.button(`send-${i.n}`, "Send back", t, (cx) => this.submitChanges(cx), true))
          .child(this.button(`cancel-${i.n}`, "Cancel", t, (cx) => { this.sendBack = null; cx.notify(); }))));
    }
    return out.child(h_flex().gap(6)
      .child(this.button(`approve-${i.n}`, this.busy === i.n ? "Saving…" : "Approve", t, (cx) => this.decide(i.n, true, "", cx), true))
      .child(this.button(`changes-${i.n}`, "Request changes", t, (cx) => { this.sendBack = i.n; this.note.focus(); cx.notify(); })));
  }

  reviews(gh, local, t) {
    const gates = gh.milestones.flatMap((m) => m.issues.map((i) => ({ i, m }))).concat(gh.loose.map((i) => ({ i, m: null }))).filter(({ i }) => i.gate);
    if (!gates.length) return div().p(14).text_size(12).text_color(t.muted)
      .child("No review gates yet. A review gate is an issue labelled review-gate. Its work ends in something to look at: screenshots, an asset sheet, a plot. The agent saves it in review/<issue>/ and waits for your verdict here.");
    // Newest decisions first: what needs you, then what's coming, then what's done.
    const rank = { review: 0, changes: 1, building: 2, planned: 3, approved: 4 };
    gates.sort((a, b) => rank[gateState(a.i, Boolean(local?.reviews[a.i.n]?.length))] - rank[gateState(b.i, Boolean(local?.reviews[b.i.n]?.length))]);
    return v_flex().id("reviews").flex_1().min_h(0).p(10).gap(10).overflow_y_scrollbar().children(gates.map(({ i, m }) => {
      const st = gateState(i, Boolean(local?.reviews[i.n]?.length));
      return v_flex().id(`gate-${i.n}`).gap(8).p(10).rounded(8).border(1).border_color(st === "review" ? t.blocked : t.border).bg(t.surface)
        .child(h_flex().gap(6).items_center()
          .child(svg(`mods/project-map/${st === "planned" ? "diamond-o" : "diamond"}.svg`).size(12).text_color(t[STATE[st][1]]))
          .child(this.modelTag(i.model, t))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(`#${i.n} ${i.title}`))
          .child(this.chip(STATE[st][0], t[STATE[st][1]], t)))
        .child(div().text_size(11).text_color(t.dim).child(m ? m.title : "No milestone"))
        .child(st === "planned" || st === "building" ? div().id(`pb-${i.n}`).on_click((_e, cx) => { this.select("roadmap"); this.expanded.add(i.n); cx.notify(); })
          .text_size(11.5).text_color(t.muted).child(firstLines(i.body)) : this.gateBody(i, local, t));
    }));
  }

  // ---------- diagrams and decisions

  diagramTab(d, t) {
    const cacheKey = `${Math.round(this.width / 40)}|${d.src}`;
    let c = this.cache[cacheKey];
    if (!c) {
      const g = diagram.parse(d.src);
      const wrap = Math.max(320, (this.width - 28) / 0.8);
      try { c = g.error ? { error: g.error } : { g, lay: diagram.layout(g, wrap) }; } catch (e) { c = { error: `Couldn't lay this out: ${e?.message ?? e}` }; }
      // The panel is narrow: a left-to-right chart that would shrink a lot is drawn top-down.
      if (c.lay?.horizontal) {
        const down = diagram.layout({ ...g, dir: "TD" }, wrap), room = this.width - 28;
        if (Math.min(1, room / down.width) > Math.min(1, room / c.lay.width) + 0.15) c = { ...c, lay: down, rotated: true };
      }
      this.cache = { [cacheKey]: c, ...Object.fromEntries(Object.entries(this.cache).slice(0, 12)) };
    }
    // Default zoom keeps text readable (at least 0.8) and pans for the rest; Fit shows it all.
    const key = d.file, fit = c.lay ? Math.max(0.3, Math.min(1, (this.width - 28) / c.lay.width)) : 1;
    const s = this.scales[key] ?? Math.max(0.8, fit), source = this.source === key || c.error;
    const zoom = (k) => (_e, cx) => { this.scales[key] = Math.max(0.3, Math.min(2.5, s * k)); cx.notify(); };
    return v_flex().flex_1().min_h(0).flex_col_reverse()
      .child(this.panArea(key, c, source, s, t, d))
      .child(h_flex().flex_none().bg(t.chrome).gap(4).px(10).py(6).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(c.rotated ? `${d.file}, drawn top-down to fit` : d.file))
        .when(!c.error, (e) => e.child(this.button("zo", "−", t, (cx) => zoom(1 / 1.2)(null, cx))).child(this.button("zi", "+", t, (cx) => zoom(1.2)(null, cx)))
          .child(this.button("zf", "Fit", t, (cx) => { this.scales[key] = fit; (this.offset ??= {})[key] = { x: 0, y: 0 }; cx.notify(); })))
        .child(this.button("src", source ? "Diagram" : "Source", t, (cx) => { this.source = this.source === key ? null : key; cx.notify(); }))
        .child(this.button("edit", "Edit", t, () => exec("code", [`${this.root}/${d.file}`]))))
      ;
  }

  panArea(key, c, source, s, t, d) {
    return source
      ? this.pan(key, null, v_flex().gap(8).when(Boolean(c.error), (e) => e.child(div().text_size(12).text_color(t.ansi1).child(c.error)))
        .child(div().font_family("monospace").text_size(11.5).text_color(t.foreground).whitespace_normal().child(d.src)))
      : this.pan(key, { w: c.lay.width * s + 12, h: c.lay.height * s + (c.g.groups.length ? 34 : 12) }, diagram.render(c.lay, c.g.groups, t, s, key));
  }

  // Inside a clipping parent (a scroll area or overflow_hidden), Herdr 0.1.18 drops
  // the text of the diagram's top nodes. So the diagram isn't clipped: the wheel
  // pans it with margins, and the toolbar and header paint over it (reversed columns).
  pan(key, size, content) {
    if (!size) return div().id(`dg-${key}`).flex_1().min_h(0).p(6).overflow_y_scrollbar().child(content);
    const view = this.view?.[key] ?? { width: this.width, height: 400 }, at = (this.offset ??= {})[key] ?? { x: 0, y: 0 };
    const maxX = Math.max(0, size.w - view.width), maxY = Math.max(0, size.h - view.height);
    const x = Math.min(at.x, maxX), y = Math.min(at.y, maxY);
    return div().id(`dg-${key}`).flex_1().min_h(0).p(6)
      .on_size_change((sz, cx) => { (this.view ??= {})[key] = sz; cx.notify(); })
      .on_scroll_wheel((e, cx) => {
        const k = e.delta_lines ? 40 : 1, d = e.delta_lines ?? e.delta;
        let dx = -(d.x ?? 0) * k, dy = -(d.y ?? 0) * k;
        if (e.modifiers?.shift && !dx) { dx = dy; dy = 0; }
        this.offset[key] = { x: Math.max(0, Math.min(maxX, x + dx)), y: Math.max(0, Math.min(maxY, y + dy)) };
        cx.notify();
      })
      .child(div().flex_none().ml(-x).mt(-y).w(size.w).h(size.h).child(content));
  }

  decisions(local, t) {
    const adrs = local?.adrs ?? [];
    if (!adrs.length) return div().p(14).text_size(12).text_color(t.muted).child("No decision records. They go in docs/adr/, one file per decision.");
    return v_flex().id("adrs").flex_1().min_h(0).p(8).gap(2).overflow_y_scrollbar().children(adrs.map((a, k) => {
      const open = this.expanded.has(a.file);
      return v_flex().id(`adr-${k}`)
        .child(h_flex().id(`adrh-${k}`).min_h(28).px(6).gap(8).items_center().rounded(6).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { open ? this.expanded.delete(a.file) : this.expanded.add(a.file); cx.notify(); })
          .child(div().flex_none().w(26).text_size(11).text_color(t.dim).child(/^(\d+)/.exec(a.file.split("/").pop())?.[1] ?? ""))
          .child(div().flex_1().min_w(0).truncate().text_size(12.3).text_color(t.foreground).child(a.title.replace(/^\d+[.:]?\s*/, "")))
          .when(Boolean(a.status), (e) => e.child(this.chip(a.status.toLowerCase(), /superseded|deprecated|rejected/i.test(a.status) ? t.dim : t.muted, t))))
        .when(open, (e) => e.child(div().px(10).pb(10).text_size(12).text_color(t.foreground).child(TextView.markdown(`adr-${k}`, a.src))));
    }));
  }

  diagramsHint(t) {
    return div().p(14).text_size(12).text_color(t.muted).child(TextView.markdown("dhint",
      "No diagrams yet. Each `docs/diagrams/<name>.mmd` file becomes a tab here: a Mermaid flowchart (`flowchart TD` or `LR`, nodes, edges with labels, subgraphs). A first line `%% Title` names the tab.\n\nTypical set: `architecture.mmd` (modules and what depends on what), plus one that fits the project: game systems, UX flow, API map or data pipeline. The agent updates them when a milestone closes."));
  }

  // ---------- view

  render(cx) {
    const t = theme();
    this.follow(cx);
    const root = this.root, d = root ? this.data[root] : null;
    const name = root ? root.split("/").pop() : null;
    const head = h_flex().flex_none().h(38).bg(t.chrome).px(12).gap(8).items_center()
      .child(svg("mods/project-map/map.svg").size(14).text_color(t.muted))
      .child(h_flex().id("repo-name").flex_1().min_w(0).gap(5).items_center().on_click((_e, cx) => { this.picking = !this.picking; cx.notify(); })
        .child(div().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(name ?? "Project"))
        .child(div().flex_none().text_size(10).text_color(t.dim).child(this.pins[spaces().find((x) => x.active)?.id] ? "pinned ▾" : "▾")))
      .when(Boolean(d?.gh?.branch), (e) => e.child(div().flex_none().max_w(140).truncate().text_size(11).text_color(t.dim).child(d.gh.branch)))
      .when(Boolean(root), (e) => e.child(div().id("refresh").flex_none().size(24).flex().items_center().justify_center().rounded(6).text_color(t.muted)
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.load(root, cx, true))
        .child(d?.loading ? svg("mods/workspace-chrome/spinner.svg").size(12).spin(900) : div().text_size(14).child("↻"))));
    const wrap = (...kids) => v_flex().id("pm-root").size_full().min_h(0).bg(t.chrome).on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 4) { this.width = size.width; cx.notify(); } })
      // Reversed: the parts on top paint last, so a panned diagram slides under them.
      .flex_col_reverse().justify_end().children(kids.reverse());
    if (!root || this.picking) return wrap(head, this.picker(t, cx));
    if (!d?.gh && !d?.error) return wrap(head, div().p(14).text_size(12).text_color(t.muted).child("Reading the plan from GitHub…"));
    const gh = d.gh ?? { milestones: [], loose: [] }, local = d.local;
    let body;
    if (this.tab === "reviews") body = this.reviews(gh, local, t);
    else if (this.tab === "decisions") body = this.decisions(local, t);
    else if (this.tab === "diagrams") body = this.diagramsHint(t);
    else if (this.tab.startsWith("d:")) { const dg = local?.diagrams.find((x) => `d:${x.file}` === this.tab); body = dg ? this.diagramTab(dg, t) : this.diagramsHint(t); }
    else body = d.error && !d.gh ? div().p(14).text_size(12).text_color(t.muted).child(d.error) : this.roadmap(gh, local, t);
    for (const f of this.later?.splice(0) ?? []) f(cx);
    return wrap(head,
      d.gh ? this.summary(gh, t) : div(),
      this.tabs(local, t),
      d.error && d.gh ? div().flex_none().bg(t.chrome).px(12).py(4).text_size(11).text_color(t.ansi1).child(`GitHub: ${d.error}`) : div(),
      v_flex().flex_1().min_h(0).child(body));
  }
}

function firstLines(body) {
  const m = /(?:review|artifact)[^\n]*\n?([^\n]+)/i.exec(body ?? "");
  const text = (m ? m[0] : (body ?? "").split("\n").filter((l) => l.trim()).slice(0, 2).join(" ")).replace(/[*_#`>]/g, "").trim();
  return text.length > 240 ? `${text.slice(0, 240)}…` : text || "No description.";
}
