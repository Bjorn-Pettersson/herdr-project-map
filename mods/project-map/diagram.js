// Mermaid flowcharts drawn natively: Herdr has no web view, so this parses the
// subset agents write for overview diagrams (flowchart/graph, node shapes,
// edges with labels, subgraphs) and lays it out in layers.
import { div, PathBuilder } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

const OPEN = { "((": "))", "([": "])", "[(": ")]", "[[": "]]", "{{": "}}", "[/": "/]", "[\\": "\\]", "[": "]", "(": ")", "{": "}", ">": "]" };
const SHAPE = { "((": "circle", "([": "stadium", "[(": "db", "[[": "rect", "{{": "hex", "[/": "rect", "[\\": "rect", "[": "rect", "(": "round", "{": "diamond", ">": "rect" };
const SKIP = /^(classDef|class|style|linkStyle|click|direction|accTitle|accDescr|title)\b/;
const EDGE = /^\s*(<)?(-{2,}>|-{3,}|-\.+->|-\.+-|={2,}>|={3,}|--[ox])(?:\|([^|]*)\|)?\s*|^\s*(--|==|-\.)\s+([^|>]+?)\s+(-->|==>|\.->)\s*/;

const clean = (s) => s.replace(/^["'`]|["'`]$/g, "").replace(/<br\s*\/?>/gi, "\n").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/#quot;/g, '"').trim();

export function parse(src) {
  const lines = src.replace(/^---[\s\S]*?---\n/, "").split("\n");
  const head = lines.find((l) => l.trim() && !l.trim().startsWith("%%"))?.trim() ?? "";
  const m = /^(flowchart|graph)\s*(TB|TD|BT|LR|RL)?/i.exec(head);
  if (!m) return { error: `Only flowcharts are drawn here (this is ${head.split(/\s/)[0] || "empty"}).` };
  const dir = (m[2] ?? "TD").toUpperCase(), nodes = new Map(), edges = [], groups = [], stack = [];
  const node = (id, label, shape) => {
    let n = nodes.get(id);
    if (!n) { n = { id, label: id, shape: "rect", group: stack.at(-1) ?? null }; nodes.set(id, n); }
    if (label != null) { n.label = clean(label); n.shape = shape; }
    return n;
  };
  // One node reference at the start of s, e.g. `api[Web API]`; returns it and the rest.
  const take = (s) => {
    const id = /^\s*([\w$.:-]+?)(?=[\s\[({>&]|-{2,}|-\.|={2,}|$)/.exec(s);
    if (!id) return null;
    let rest = s.slice(id[0].length), label = null, shape = "rect";
    const open = Object.keys(OPEN).find((o) => rest.startsWith(o));
    if (open) {
      const close = OPEN[open], end = rest.indexOf(close, open.length);
      if (end >= 0) { label = rest.slice(open.length, end); shape = SHAPE[open]; rest = rest.slice(end + close.length); }
    }
    rest = rest.replace(/^:::[\w-]+/, "");
    return { n: node(id[1], label, shape), rest };
  };
  const takeGroup = (s) => {
    const out = [];
    for (;;) {
      const t = take(s); if (!t) return out.length ? { list: out, rest: s } : null;
      out.push(t.n); s = t.rest;
      const amp = /^\s*&\s*/.exec(s); if (!amp) return { list: out, rest: s };
      s = s.slice(amp[0].length);
    }
  };
  for (const raw of lines.slice(lines.indexOf(lines.find((l) => l.trim() === head)) + 1)) {
    for (let line of raw.split(";")) {
      line = line.replace(/%%.*$/, "").trim();
      if (!line || SKIP.test(line)) continue;
      const sg = /^subgraph\s+(.+)$/.exec(line);
      if (sg) {
        const g = /^([\w-]+)\s*\[(.+)\]$/.exec(sg[1].trim());
        const group = { id: g ? g[1] : sg[1].trim(), label: clean(g ? g[2] : sg[1]), parent: stack.at(-1) ?? null };
        groups.push(group); stack.push(group.id); continue;
      }
      if (line === "end") { stack.pop(); continue; }
      let left = takeGroup(line);
      if (!left) continue;
      let rest = left.rest;
      for (;;) {
        const e = EDGE.exec(rest);
        if (!e) break;
        const op = e[2] ?? e[6], label = e[3] ?? e[5] ?? null;
        const right = takeGroup(rest.slice(e[0].length));
        if (!right) break;
        for (const a of left.list) for (const b of right.list)
          edges.push({ from: a.id, to: b.id, label: label ? clean(label) : null, dashed: op.includes("."), thick: op.startsWith("="),
            arrow: />|o$|x$/.test(op), both: Boolean(e[1]) });
        left = right; rest = right.rest;
      }
    }
  }
  // An edge may name a whole subgraph: it attaches to the subgraph's first node.
  const parentOf = new Map(groups.map((g) => [g.id, g.parent]));
  const inside = (n, id) => { for (let g = n.group; g; g = parentOf.get(g)) if (g === id) return true; return false; };
  const stand = new Map();
  for (const g of groups) {
    const first = [...nodes.values()].find((n) => n.id !== g.id && inside(n, g.id));
    if (first) stand.set(g.id, first.id);
  }
  for (const id of stand.keys()) nodes.delete(id);
  const real = edges.map((e) => ({ ...e, from: stand.get(e.from) ?? e.from, to: stand.get(e.to) ?? e.to }))
    .filter((e, i) => !(e.from === e.to && (stand.has(edges[i].from) || stand.has(edges[i].to))));
  return { dir, nodes: [...nodes.values()], edges: real, groups };
}

const CHAR = 6.7, LINE = 15;
function measure(n) {
  const rows = n.label.split("\n");
  const w = Math.min(220, Math.max(56, Math.max(...rows.map((r) => r.length)) * CHAR + 22));
  // Long single lines wrap: count roughly how many rows they need.
  const lines = rows.reduce((k, r) => k + Math.max(1, Math.ceil((r.length * CHAR + 22) / 220)), 0);
  n.w = n.shape === "diamond" ? w + 30 : n.shape === "circle" ? Math.max(w, lines * LINE + 24) : w;
  n.h = (n.shape === "diamond" ? 18 : 14) + lines * LINE + (n.shape === "circle" ? Math.max(0, n.w - (lines * LINE + 14)) : 0);
}

// Layered layout: break cycles, rank by longest path, add a point per layer a
// long edge crosses, order layers by barycenter, then place along each layer.
export function layout(g, maxWidth = Infinity) {
  const horizontal = g.dir === "LR" || g.dir === "RL";
  const nodes = g.nodes.map((n) => ({ ...n, dummy: false })), byId = new Map(nodes.map((n) => [n.id, n]));
  nodes.forEach(measure);
  const out = new Map(nodes.map((n) => [n.id, []]));
  for (const e of g.edges) if (e.from !== e.to) out.get(e.from).push(e);
  // Cycles: an edge back to a node on the DFS path is laid out reversed.
  const state = new Map(), reversed = new Set();
  const visit = (id) => {
    state.set(id, 1);
    for (const e of out.get(id)) {
      if (state.get(e.to) === 1) reversed.add(e);
      else if (!state.get(e.to)) visit(e.to);
    }
    state.set(id, 2);
  };
  nodes.forEach((n) => { if (!state.get(n.id)) visit(n.id); });
  const dag = g.edges.filter((e) => e.from !== e.to).map((e) => (reversed.has(e) ? { e, from: e.to, to: e.from } : { e, from: e.from, to: e.to }));
  const rank = new Map(nodes.map((n) => [n.id, 0]));
  for (let changed = true, k = 0; changed && k < nodes.length + 1; k++) {
    changed = false;
    for (const d of dag) if (rank.get(d.to) < rank.get(d.from) + 1) { rank.set(d.to, rank.get(d.from) + 1); changed = true; }
  }
  // Pull sources down next to what they feed, so a lone input doesn't sit in layer 0.
  for (const n of nodes) {
    const outs = dag.filter((d) => d.from === n.id), ins = dag.filter((d) => d.to === n.id);
    if (!ins.length && outs.length) rank.set(n.id, Math.min(...outs.map((d) => rank.get(d.to))) - 1);
  }
  const low = Math.min(...[...rank.values()]);
  if (low !== 0) for (const [k, v] of rank) rank.set(k, v - low);
  const chains = [];
  for (const d of dag) {
    const chain = [byId.get(d.from)];
    for (let r = rank.get(d.from) + 1; r < rank.get(d.to); r++) {
      const dummy = { id: `~${chains.length}-${r}`, dummy: true, w: 8, h: 8, label: "" };
      nodes.push(dummy); byId.set(dummy.id, dummy); rank.set(dummy.id, r); chain.push(dummy);
    }
    chain.push(byId.get(d.to));
    chains.push({ ...d, chain });
  }
  const layers = [];
  for (const n of nodes) (layers[rank.get(n.id)] ??= []).push(n);
  for (let i = 0; i < layers.length; i++) layers[i] ??= [];
  const up = new Map(nodes.map((n) => [n.id, []])), down = new Map(nodes.map((n) => [n.id, []]));
  for (const c of chains) for (let i = 1; i < c.chain.length; i++) { down.get(c.chain[i - 1].id).push(c.chain[i]); up.get(c.chain[i].id).push(c.chain[i - 1]); }
  const pos = new Map();
  const index = () => layers.forEach((l) => l.forEach((n, i) => pos.set(n.id, i)));
  // Keep a subgraph's nodes next to each other: its first member's place is the group's.
  const groupKey = (n) => n.group ?? n.id;
  index();
  for (let sweep = 0; sweep < 8; sweep++) {
    const downward = sweep % 2 === 0;
    const seq = downward ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const layer of seq) {
      const bary = new Map(layer.map((n) => {
        const nb = (downward ? up : down).get(n.id);
        return [n.id, nb.length ? nb.reduce((s, m) => s + pos.get(m.id), 0) / nb.length : pos.get(n.id)];
      }));
      const gb = new Map();
      for (const n of layer) { const k = groupKey(n); gb.set(k, [...(gb.get(k) ?? []), bary.get(n.id)]); }
      const gv = (n) => { const v = gb.get(groupKey(n)); return v.reduce((a, b) => a + b, 0) / v.length; };
      layer.sort((a, b) => gv(a) - gv(b) || bary.get(a.id) - bary.get(b.id));
      index();
    }
  }
  // Coordinates: along = across a layer, depth = layer to layer.
  const size = (n) => (horizontal ? n.h : n.w), thick = (n) => (horizontal ? n.w : n.h), GAP = 22, LAYER_GAP = horizontal ? 64 : 50;
  // A layer wider than the panel wraps into extra rows, in order, each row a layer from here on.
  if (!horizontal && Number.isFinite(maxWidth)) {
    const rows = [];
    for (const layer of layers) {
      const total = layer.reduce((t, n) => t + size(n) + GAP, 0), k = Math.max(1, Math.ceil(total / maxWidth));
      const per = Math.ceil(layer.length / k);
      for (let i = 0; i < layer.length; i += per) rows.push(layer.slice(i, i + per));
    }
    layers.splice(0, layers.length, ...rows);
    layers.forEach((l, i) => l.forEach((n) => rank.set(n.id, i)));
  }
  const along = new Map();
  for (const layer of layers) { let x = 0; for (const n of layer) { along.set(n.id, x + size(n) / 2); x += size(n) + GAP; } }
  const settle = (layer, nb) => {
    // Each node wants the mean of its neighbours; packing them left to right keeps
    // the gaps, and one shift puts the packed layer back on its wanted centre, so
    // the layout doesn't creep sideways sweep after sweep.
    const want = layer.map((n) => { const ns = nb.get(n.id); return ns.length ? ns.reduce((s, m) => s + along.get(m.id), 0) / ns.length : along.get(n.id); });
    const got = [];
    layer.forEach((n, i) => { got[i] = i ? Math.max(want[i], got[i - 1] + (size(layer[i - 1]) + size(n)) / 2 + GAP) : want[i]; });
    const shift = want.reduce((s, w, i) => s + w - got[i], 0) / (layer.length || 1);
    layer.forEach((n, i) => along.set(n.id, got[i] + shift));
  };
  for (let k = 0; k < 4; k++) {
    for (const l of layers.slice(1)) settle(l, up);
    for (const l of layers.slice(0, -1).reverse()) settle(l, down);
  }
  const minAlong = Math.min(...nodes.map((n) => along.get(n.id) - size(n) / 2));
  const depthOf = [];
  let d = 0;
  for (const layer of layers) { const t = Math.max(0, ...layer.map(thick)); depthOf.push(d + t / 2); d += t + LAYER_GAP; }
  const PAD = 14, flipDepth = g.dir === "BT" || g.dir === "RL", total = d - LAYER_GAP;
  for (const n of nodes) {
    const a = along.get(n.id) - minAlong + PAD, dp = PAD + (flipDepth ? total - depthOf[rank.get(n.id)] : depthOf[rank.get(n.id)]);
    n.cx = horizontal ? dp : a; n.cy = horizontal ? a : dp;
  }
  const width = Math.max(...nodes.map((n) => n.cx + n.w / 2)) + PAD, height = Math.max(...nodes.map((n) => n.cy + n.h / 2)) + PAD;
  const routes = chains.map((c) => {
    const pts = c.chain.map((n) => ({ x: n.cx, y: n.cy, n }));
    if (c.e.from !== c.from) pts.reverse();
    return { e: c.e, pts };
  });
  // Self loops have no layer to cross: drawn as a small arc on the node's side.
  const loops = g.edges.filter((e) => e.from === e.to).map((e) => ({ e, n: byId.get(e.from) }));
  return { horizontal, nodes: nodes.filter((n) => !n.dummy), routes, loops, width, height };
}

// Where a line from the node's center toward (x, y) leaves its box.
function edgePoint(n, x, y, horizontal) {
  if (horizontal) return { x: n.cx + Math.sign(x - n.cx || 1) * n.w / 2, y: n.cy };
  return { x: n.cx, y: n.cy + Math.sign(y - n.cy || 1) * n.h / 2 };
}

export function render(lay, groups, t, s, key) {
  const colors = [t.ansi4, t.ansi2, t.ansi5, t.ansi3, t.ansi6, t.ansi1];
  const groupColor = new Map(groups.map((g, i) => [g.id, colors[i % colors.length]]));
  const strokes = new Map(), fills = new Map(), labels = [];
  const stroke = (color, w, dashed) => {
    const k = `${color}|${w}|${dashed}`;
    if (!strokes.has(k)) strokes.set(k, { color, p: dashed ? PathBuilder.stroke(w * s).dash_array([4 * s, 3 * s]) : PathBuilder.stroke(w * s) });
    return strokes.get(k);
  };
  const fill = (color) => { if (!fills.has(color)) fills.set(color, { color, p: PathBuilder.fill() }); return fills.get(color); };
  const arrow = (to, from, color) => {
    const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, L = 7, W = 3.6;
    const f = fill(color);
    f.p = f.p.add_polygon([[to.x * s, to.y * s], [(to.x - ux * L - uy * W) * s, (to.y - uy * L + ux * W) * s], [(to.x - ux * L + uy * W) * s, (to.y - uy * L - ux * W) * s]], true);
  };
  const h = lay.horizontal;
  for (const { e, pts } of lay.routes) {
    const first = pts[0].n, last = pts.at(-1).n;
    const a = edgePoint(first, pts[1].x, pts[1].y, h), b = edgePoint(last, pts.at(-2).x, pts.at(-2).y, h);
    const way = [a, ...pts.slice(1, -1), b];
    const color = e.thick ? t.foreground : t.muted, st = stroke(color, e.thick ? 2.2 : 1.3, e.dashed);
    st.p = st.p.move_to(way[0].x * s, way[0].y * s);
    let prev = way[0], lastCtl = way[0];
    for (const q of way.slice(1)) {
      const c1 = h ? { x: (prev.x + q.x) / 2, y: prev.y } : { x: prev.x, y: (prev.y + q.y) / 2 };
      const c2 = h ? { x: (prev.x + q.x) / 2, y: q.y } : { x: q.x, y: (prev.y + q.y) / 2 };
      st.p = st.p.cubic_bezier_to(q.x * s, q.y * s, c1.x * s, c1.y * s, c2.x * s, c2.y * s);
      prev = q; lastCtl = c2;
    }
    if (e.arrow) arrow(b, lastCtl.x === b.x && lastCtl.y === b.y ? way.at(-2) : lastCtl, color);
    if (e.both) arrow(a, h ? { x: (a.x + way[1].x) / 2, y: a.y } : { x: a.x, y: (a.y + way[1].y) / 2 }, color);
    if (e.label) {
      const mid = way.length > 2 ? way[Math.floor(way.length / 2)] : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      labels.push({ text: e.label, x: mid.x, y: mid.y });
    }
  }
  for (const { e, n } of lay.loops) {
    const st = stroke(t.muted, 1.3, e.dashed), x = n.cx + n.w / 2, y = n.cy;
    st.p = st.p.move_to(x * s, (y - 6) * s).cubic_bezier_to(x * s, (y + 6) * s, (x + 26) * s, (y - 18) * s, (x + 26) * s, (y + 18) * s);
    if (e.label) labels.push({ text: e.label, x: x + 30, y });
  }
  // Diamonds are painted: a fill under everything, then their outline with the lines.
  let under = PathBuilder.fill(), anyDiamond = false;
  for (const n of lay.nodes) if (n.shape === "diamond") {
    const st = stroke(n.group ? groupColor.get(n.group) : t.input, 1.2, false);
    const poly = [[n.cx * s, (n.cy - n.h / 2) * s], [(n.cx + n.w / 2) * s, n.cy * s], [n.cx * s, (n.cy + n.h / 2) * s], [(n.cx - n.w / 2) * s, n.cy * s]];
    under = under.add_polygon(poly, true); st.p = st.p.add_polygon(poly, true); anyDiamond = true;
  }
  const paint = (list) => list.map(({ p, color }) => window.paint_path(p.build(), color).absolute().top(0).left(0).size_full());
  const box = (n) => {
    const edge = n.group ? groupColor.get(n.group) : t.input;
    const radius = { round: 10, stadium: n.h / 2, circle: n.w / 2, db: 9, hex: 6 }[n.shape] ?? 4;
    let el = div().flex_none().ml((n.cx - n.w / 2) * s).mt((n.cy - n.h / 2) * s).w(n.w * s).h(n.h * s)
      .flex().items_center().justify_center().px(8 * s).text_size(11.5 * s).text_color(t.foreground).text_center();
    if (n.shape !== "diamond") el = el.bg(t.surface).border(1.2).border_color(edge).rounded(radius * s).when(n.shape === "db", (x) => x.border_b(3));
    // In flow, not absolute: inside a clipping parent Herdr drops absolutely placed
    // text near the top. Each node sits in a zero-height row at the canvas top.
    const lines = n.label.split("\n").map((l, i) => div().text_color(i ? t.muted : t.foreground).text_size((i ? 10.5 : 11.5) * s).child(l));
    return div().flex_none().w_full().h(0).child(el.child(v_flex().items_center().children(lines)));
  };
  const legend = groups.length
    ? h_flex().flex_wrap().gap(10).px(4).pb(8).children(groups.map((g) => h_flex().gap(5).items_center().text_size(11).text_color(t.muted)
      .child(div().size(9).rounded(2).border(1.5).border_color(groupColor.get(g.id))).child(g.label)))
    : null;
  return v_flex().id(`${key}-wrap`).child(legend ?? div())
    .child(v_flex().id(`${key}-canvas`).relative().flex_none().w(lay.width * s).h(lay.height * s)
      .children(anyDiamond ? paint([{ p: under, color: t.surface }]) : [])
      .children(lay.nodes.map(box))
      .children(paint([...strokes.values()]))
      .children(paint([...fills.values()]))
      .children(labels.map((l) => div().flex_none().w_full().h(0).child(div().flex_none().ml((l.x - 60) * s).mt((l.y - 8) * s).w(120 * s).flex().justify_center()
        .child(div().px(4 * s).rounded(3).bg(t.canvas).text_size(10.5 * s).text_color(t.muted).child(l.text))))));
}
