// Kinship between group structures: A is a condensation of B when every edge of A is also an edge of B,
// so results in B can be summed exactly into the groups of A.
const KIN_TOL = 1e-4; // relative difference below which two edges count as the same edge
const KIN_LOW = 1e-4; // lowest edges at or below this [eV] (0, 1e-5 eV ...) all count as the same lower limit
const KIN_TOP = 2; // highest edges within this factor (10 and 20 MeV) count as the same upper limit, flagged
const KIN_MAX_MISS = 4; // "condensation except k edges" is shown up to this k ...
const KIN_MISS_FRAC = 0.05; // ... and only if k is at most this share of the edges of A
const KIN_ROUNDED = ['LANL-618', 'LANL-30']; // NJOY (groupr.f90) gives these edges to 3 figures: 9120 eV for 9118.82 eV ...
const KIN_TOL_ROUNDED = 5e-3; // ... so edges match within 0.5 % (largest 3-figure rounding) when one of the pair is in KIN_ROUNDED
const KIN_SKIP = ['SERPENT-2', 'SERPENT-168']; // left out of the tree on request; still on the EGT-Plot page
// structures in the tree: not reconstructed (invented edges would give false kinship) and not in KIN_SKIP
const kinGroups = (groups) => groups.filter((g) => g.status !== 'reconstructed' && !KIN_SKIP.includes(g.name));

// Structures of Di Filippo et al. (Fig. 3) without real edges in this tool: drawn as grey boxes, their links taken from
// the figure (not computed). missing = edges of the child not in the parent, as given in the figure [eV].
const KIN_GHOSTS = [
  {
    name: 'CASMO5-586 (reconstructed)',
    n: 586,
    family: 'lattice',
    why: 'only a reconstruction in this tool; the Studsvik table is not public',
  },
  { name: 'CASMO5-95', n: 95, family: 'lattice', why: 'omitted from this tool: no public data gives its edges' },
  { name: 'CASMO5-50', n: 50, family: 'lattice', why: 'omitted from this tool: no public data gives its edges' },
  { name: 'CASMO5-31', n: 31, family: 'lattice', why: 'omitted from this tool: no public data gives its edges' },
];
const KIN_GHOST_LINKS = [
  ['CASMO5-586 (reconstructed)', 'CASMO5-95', []],
  ['CASMO5-95', 'CASMO5-50', []],
  ['CASMO5-50', 'CASMO5-31', []],
  ['CASMO5-586 (reconstructed)', 'CASMO4-70', [907, 367, 0.91], true],
]; // true: red box with the missing edges, as in the figure
// add the grey boxes and their links to the result of kinship(); call before kinLayout()
function kinGhosts(nodes, links) {
  KIN_GHOSTS.forEach((g) =>
    nodes.push({
      id: nodes.length,
      n: g.n,
      edges: null,
      name: g.name,
      ghost: g.why,
      members: [{ name: g.name, family: g.family }],
    }),
  );
  const by = (n) => nodes.find((o) => o.name === n);
  KIN_GHOST_LINKS.forEach(([p, c, m, note]) => {
    assert_(by(p) && by(c), `ghost link ${p} ${c}`);
    links.push({ parent: by(p), child: by(c), inner: m, top: null, fromFigure: true, note: !!note });
  });
}
function assert_(ok, msg) {
  if (!ok) throw new Error(msg);
}

// Tree drawn by hand, as in Figure 3 of Di Filippo et al.: child: [parents]. The first parent places the child, the
// others join it (merge). Each link must still pass the rules below; the computed parents stay as "other parents".
// Children of one parent are drawn left to right in the order of this list.
const KIN_TREE = {
  'CASMO4-40': ['CASMO4-70'],
  'WIMS-69': ['CASMO4-70'],
  'CASMO4-14': ['CASMO4-40'],
  'CASMO4-25': ['CASMO4-40'],
  'CASMO4-16': ['CASMO4-40'],
  'CASMO4-12': ['CASMO4-14'],
  'CASMO4-23': ['CASMO4-25'],
  'CASMO4-18': ['CASMO4-25'],
  'CASMO4-9': ['CASMO4-16'],
  'CASMO4-8': ['CASMO4-12', 'CASMO4-23', 'CASMO4-18'],
  'CASMO4-7': ['CASMO4-8', 'CASMO4-9'],
  'CASMO4-4': ['CASMO4-7'],
  'CASMO4-3': ['CASMO4-4'],
  'CASMO4-2': ['CASMO4-3'],
  'CSEWG-240': ['ECCO-1968'],
  'VIT-J-175': ['ECCO-1968'],
  'RRD-50': ['VIT-J-175', 'CSEWG-240'],
  'VIT-E-174': ['VIT-J-175'],
  'GAM-II-100': ['VIT-E-174'], // not in the figure: computed parent, listed only to draw it left of EURLIB-100
  'EURLIB-100': ['VIT-E-174', 'CSEWG-240'],
  'NJOY-ANL-27': ['EURLIB-100', 'RRD-50'],
  // LANL branch, not in the figure: the LANL sets under LANL-618 (edges within rounding, KIN_ROUNDED), LANL-70 also in LANL-187
  // LANL-70 first: leftmost, next to LANL-187 and the lane of the ECCO-1968 line
  'LANL-70': ['LANL-618', 'LANL-187', 'ECCO-1968'],
  'LANL-30': ['LANL-618'],
  'LANL-80': ['LANL-618'],
};
// ECCO-1968 to LANL-70 is the link of the figure; it crosses from the ECCO tree to the LANL tree drawn just above it
// links with a red box listing the edges the coarser structure adds to the finer one (red boxes of Figure 3);
// 'extra': a box found here that the figure does not show (drawn beside the child);
// 'onroute': the same, drawn on the middle of the merge line (a column is kept free between the two structures)
const KIN_NOTES = [
  ['ECCO-1968', 'VIT-J-175'],
  ['ECCO-1968', 'CSEWG-240'],
  ['ECCO-1968', 'LANL-70'],
  ['VIT-E-174', 'EURLIB-100', 'extra'],
  ['LANL-618', 'LANL-80'],
  ['LANL-187', 'LANL-70', 'onroute'],
];
// apply KIN_TREE to the result of kinship(); call before kinLayout(). Sets l.forced = 'main' or 'merge'.
function kinTree(nodes, links) {
  const by = (n) => nodes.find((o) => o.name === n);
  Object.entries(KIN_TREE).forEach(([c, ps]) =>
    ps.forEach((p, i) => {
      const child = by(c),
        parent = by(p);
      assert_(child && parent, `KIN_TREE: ${p} or ${c} not in the tree`);
      let l = links.find((l) => l.child === child && l.parent === parent);
      if (!l) {
        const m = kinMissing(child, parent);
        assert_(
          m.inner.length <= Math.min(KIN_MAX_MISS, Math.floor(KIN_MISS_FRAC * child.edges.length)),
          `KIN_TREE: ${c} is not a condensation of ${p}`,
        );
        links.push((l = { parent, child, ...m }));
      }
      l.forced = i ? 'merge' : 'main';
    }),
  );
  KIN_NOTES.forEach(([p, c, kind]) => {
    const l = links.find((l) => l.parent === by(p) && l.child === by(c));
    assert_(l, `KIN_NOTES: no link from ${p} to ${c}`);
    l.note = kind || true;
  });
}

// compare a with b (both ascending, in eV): inner = edges of a that are not edges of b,
// top = [top of a, top of b] when only the upper limits differ (within KIN_TOP), else null
function missingEdges(a, b, tol = KIN_TOL) {
  const inner = [];
  let j = 0,
    top = null;
  a.forEach((v, i) => {
    if (i === 0 && v <= KIN_LOW && b[0] <= KIN_LOW) return;
    while (j < b.length && b[j] < v * (1 - tol)) j++;
    if (j < b.length && Math.abs(b[j] - v) <= tol * Math.max(v, b[j])) return;
    const bt = b[b.length - 1];
    if (i === a.length - 1 && v / bt <= KIN_TOP && bt / v <= KIN_TOP) top = [v, bt];
    else inner.push(v);
  });
  return { inner, top };
}
// exact: 0, upper limit only: 0.5, k inner edges: k (plus 0.5 if the limit differs too)
// a match found only within rounding (KIN_ROUNDED) adds 0.75: below exact and "exact except the upper limit", above one missing edge
const kinCost = (m) => m.inner.length + (m.top ? 0.5 : 0) + (m.rounded ? 0.75 : 0);
// missingEdges for two nodes; with KIN_TOL_ROUNDED when one is in KIN_ROUNDED, flagged rounded if that changes the result
function kinMissing(a, b) {
  const m = missingEdges(a.edges, b.edges);
  if (![a, b].some((o) => o.members.some((g) => KIN_ROUNDED.includes(g.name)))) return m;
  const r = missingEdges(a.edges, b.edges, KIN_TOL_ROUNDED);
  const rr = { ...r, rounded: true };
  return kinCost(rr) < kinCost(m) ? rr : m;
}

// groups: [{name, n, edges, ...}]. Returns nodes (identical structures merged) and links parent -> child,
// where the child has fewer groups and is a condensation of the parent, exactly or except a few edges.
function kinship(groups) {
  const nodes = [];
  groups.forEach((g) => {
    const same = nodes.find(
      (o) => o.n === g.n && !kinCost(missingEdges(g.edges, o.edges)) && !kinCost(missingEdges(o.edges, g.edges)),
    );
    if (same) same.members.push(g);
    else nodes.push({ n: g.n, edges: g.edges, members: [g] });
  });
  nodes.forEach((o, i) => {
    o.id = i;
    o.name = o.members.map((g) => g.name).join(' = ');
  });
  const miss = nodes.map((a) => nodes.map((b) => (b.n > a.n ? kinMissing(a, b) : null)));
  const ok = (a, b) => {
    const m = miss[a.id][b.id];
    return m && m.inner.length <= Math.min(KIN_MAX_MISS, Math.floor(KIN_MISS_FRAC * a.edges.length));
  };
  const exact = (c, b) => miss[c.id][b.id] && !kinCost(miss[c.id][b.id]);
  const links = [];
  nodes.forEach((a) => {
    let cand = nodes.filter((b) => ok(a, b));
    if (!cand.length) return;
    const best = Math.min(...cand.map((b) => kinCost(miss[a.id][b.id])));
    cand = cand.filter((b) => kinCost(miss[a.id][b.id]) === best);
    // keep only the closest parents: drop B when another candidate C is an exact condensation of B (path A, C, B)
    cand = cand.filter((b) => !cand.some((c) => c !== b && exact(c, b)));
    cand.forEach((b) => links.push({ parent: b, child: a, ...miss[a.id][b.id] }));
  });
  return { nodes, links, missing: kinMissing };
}

// Vertical layout, as Figure 3 of Di Filippo et al.: each tree grows upwards from its finest structure, one row per
// generation, children (coarser) above their closest parent. Sets o.x (column) and o.y (row from the top of the plot).
// Subtrees are packed side by side as tight as their rows allow; trees wrap into bands of at most `width` columns.
function kinLayout(nodes, links, width = 11) {
  const kids = new Map(nodes.map((o) => [o, []])),
    parent = new Map();
  links.forEach((l) => {
    if (l.forced === 'main') parent.set(l.child, l.parent);
  }); // drawn by hand (KIN_TREE)
  const fixed = new Set(parent.keys());
  links.forEach((l) => {
    const p = parent.get(l.child);
    if (!fixed.has(l.child) && (!p || l.parent.n < p.n)) parent.set(l.child, l.parent); // closest parent = fewest groups
  });
  parent.forEach((p, c) => kids.get(p).push(c));
  links.forEach((l) => {
    l.main = parent.get(l.child) === l.parent;
  }); // drawn as the tree; the others are extra parents
  const rank = (o) => {
    const i = Object.keys(KIN_TREE).indexOf(o.name);
    return i < 0 ? Infinity : i;
  };
  kids.forEach((v) => v.sort((a, b) => rank(a) - rank(b) || b.n - a.n)); // KIN_TREE order first, then more groups left
  // shape of a subtree: x of each node relative to the subtree, and per generation d the leftmost and rightmost x
  const pack = (shapes) => {
    // subtrees side by side, as close as their rows allow
    const pos = new Map(),
      lo = [],
      hi = [];
    shapes.forEach((s) => {
      // shift the subtree right of everything placed so far, at least one column apart in every shared generation
      // a generation also blocks the bar over its children: widen each row by the row above it
      const wide = (a, f) => a.map((v, d) => (d + 1 < a.length ? f(v, a[d + 1]) : v)),
        sLo = wide(s.lo, Math.min),
        pHi = wide(hi, Math.max);
      const dx = pos.size ? Math.max(...sLo.map((v, d) => (d < pHi.length ? pHi[d] + 1 - v : -Infinity))) : 0;
      s.pos.forEach((x, c) => pos.set(c, x + dx));
      s.lo.forEach((v, d) => {
        lo[d] = Math.min(lo[d] ?? Infinity, v + dx);
        hi[d] = Math.max(hi[d] ?? -Infinity, s.hi[d] + dx);
      });
    });
    return { pos, lo, hi, size: pos.size };
  };
  const boxed = new Set(links.filter((l) => l.note === 'extra').map((l) => l.child)); // red box right of the child: keep a column free
  const routed = new Set(links.filter((l) => l.note === 'onroute').map((l) => l.parent)); // red box on the line out of the parent: keep a column free next to it, one row up
  const shape = (o) => {
    const { pos, lo, hi } = pack(kids.get(o).map(shape));
    const ks = kids.get(o),
      x = ks.length ? (pos.get(ks[0]) + pos.get(ks[ks.length - 1])) / 2 : 0; // centred over its children
    pos.set(o, x);
    if (routed.has(o)) return { pos, lo: [x, x + 1], hi: [x, x + 1], size: pos.size }; // shortcut: assumes a childless parent (LANL-187) and a box one row up
    return { pos, lo: [x, ...lo], hi: [x + (boxed.has(o) ? 1 : 0), ...hi], size: pos.size };
  };
  const linked = new Set(links.flatMap((l) => [l.parent, l.child]));
  // a root without children that joins a child of another tree (merge in KIN_TREE) is placed left of that tree, on its bottom row
  const rootOf = (o) => (parent.has(o) ? rootOf(parent.get(o)) : o),
    beside = new Map();
  links.forEach((l) => {
    if (l.forced === 'merge' && !parent.has(l.parent) && !kids.get(l.parent).length && rootOf(l.child) !== l.parent)
      beside.set(l.parent, rootOf(l.child));
  });
  const trees = nodes
    .filter((o) => linked.has(o) && !parent.has(o) && !beside.has(o))
    .map((r) => pack([...[...beside.keys()].filter((j) => beside.get(j) === r), r].map(shape)))
    .sort((a, b) => b.size - a.size); // largest trees first
  // structures without kin: one more band, in rows of `width`
  const alone = nodes.filter((o) => !linked.has(o)).sort((a, b) => b.n - a.n);
  alone.forEach((o) => {
    o.alone = true;
  });
  for (let k = 0; k < alone.length; k += width) {
    const row = alone.slice(k, k + width);
    trees.push({ pos: new Map(row.map((o, i) => [o, i])), lo: [0], hi: [row.length - 1], alone: true });
  }
  // bands: trees side by side, each tree in the first band where it fits in `width` columns
  const bands = [];
  trees.forEach((t) => {
    t.depth = new Map();
    const setDepth = (o, d) => {
      t.depth.set(o, d);
      kids.get(o).forEach((c) => setDepth(c, d + 1));
    };
    t.pos.forEach((x, o) => {
      if (t.alone) t.depth.set(o, 0);
      else if (!parent.has(o)) setDepth(o, 0);
    });
    const x0 = Math.min(...t.lo),
      w = Math.max(...t.hi) - x0 + 1;
    let b = bands.find((b) => b.alone === !!t.alone && b.col + w <= width);
    if (!b) bands.push((b = { alone: !!t.alone, col: 0, trees: [] }));
    t.pos.forEach((x, o) => {
      o.x = b.col + x - x0;
    });
    b.col += w + 0.5;
    b.trees.push(t); // half a column between trees
  });
  // a merge from another tree (KIN_TREE): the child's band goes just above the parent's band, so the line can be traced
  const bandOf = (o) => bands.find((b) => b.trees.some((t) => t.pos.has(o)));
  links
    .filter((l) => l.forced === 'merge' && bandOf(l.parent) !== bandOf(l.child))
    .forEach((l) => {
      l.cross = true;
      const bc = bandOf(l.child);
      bands.splice(bands.indexOf(bc), 1);
      bands.splice(bands.indexOf(bandOf(l.parent)), 0, bc);
    });
  let top = 0;
  bands.forEach((b) => {
    b.top = top;
    const h = Math.max(...b.trees.map((t) => t.lo.length));
    b.trees.forEach((t) =>
      t.pos.forEach((x, o) => {
        o.y = top + h - 1 - t.depth.get(o);
      }),
    ); // finest structure at the bottom
    const noted = b.trees.some((t) =>
      [...t.pos.keys()].some((o) =>
        links.some((l) => l.note && l.note !== 'extra' && l.note !== 'onroute' && l.parent === o),
      ),
    );
    top += h + 1 + (noted ? 2 : 0); // one empty row between bands, two more for red boxes under the band
  });
  links
    .filter((l) => l.cross)
    .forEach((l) => {
      l.gapY = bandOf(l.parent).top - 1;
    }); // empty row between the two bands, for its red box
}

if (typeof module !== 'undefined')
  module.exports = { kinGroups, kinMissing, kinGhosts, kinTree, missingEdges, kinCost, kinship, kinLayout };
