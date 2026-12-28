// Check of kinship.js: node tools/test_kinship.js
const assert = require('assert');
const { GROUPS } = require('../data/groups.js');
const { kinGroups, missingEdges, kinship, kinLayout } = require('../kinship.js');

// rules on small cases
assert.deepStrictEqual(missingEdges([0, 0.625, 2e7], [1e-5, 0.625, 1, 2e7]), { inner: [], top: null });
assert.deepStrictEqual(missingEdges([1e-5, 0.625, 1e7], [0, 0.625, 2e7]), { inner: [], top: [1e7, 2e7] });
assert.deepStrictEqual(missingEdges([1e-5, 0.5, 2e7], [1e-5, 0.625, 2e7]), { inner: [0.5], top: null });
assert.deepStrictEqual(missingEdges([1e-5, 0.62500001, 2e7], [1e-5, 0.625, 2e7]).inner, []); // within 0.01 %

const { nodes, links, missing } = kinship(kinGroups(GROUPS));
kinLayout(nodes, links);
const by = (n) => nodes.find((o) => o.name === n);
assert.strictEqual(nodes.length, GROUPS.length - 3); // CASMO5-586 (reconstructed), SERPENT-2 and SERPENT-168 left out // no two structures identical at present
links.forEach((l) => assert(l.child.n < l.parent.n, l.child.name));
// layout: no two boxes closer than one column in a row, each child one row above its closest parent, within 11 columns
nodes.forEach((a) =>
  nodes.forEach((b) => assert(a === b || a.y !== b.y || Math.abs(a.x - b.x) >= 1, `${a.name} overlaps ${b.name}`)),
);
links.filter((l) => l.main).forEach((l) => assert.strictEqual(l.child.y, l.parent.y - 1, l.child.name));
assert(nodes.every((o) => o.x >= 0 && o.x <= 10 && Number.isInteger(o.y)));
// known results: CASMO4-40 is an exact condensation of CASMO4-70, the closest parent
assert(
  links.some((l) => l.child === by('CASMO4-40') && l.parent === by('CASMO4-70') && l.main && !l.inner.length && !l.top),
);
// CSEWG in ECCO-1968: four edges differ, as in Di Filippo et al. Fig. 3 (three inner edges and the upper limit)
const m = missing(by('CSEWG-240'), by('ECCO-1968'));
assert.strictEqual(m.inner.length, 3);
assert(m.top);
// grey boxes from Di Filippo et al.: CASMO5-586 becomes the root above CASMO4-70, layout rules still hold
const { kinGhosts, kinTree, kinCost } = require('../kinship.js');
const k2 = kinship(kinGroups(GROUPS));
kinGhosts(k2.nodes, k2.links);
kinTree(k2.nodes, k2.links); // hand-drawn CASMO tree of Di Filippo et al.
kinLayout(k2.nodes, k2.links);
const by2 = (n) => k2.nodes.find((o) => o.name === n);
assert.strictEqual(k2.nodes.filter((o) => o.ghost).length, 4);
assert(k2.links.some((l) => l.child === by2('CASMO4-70') && l.parent === by2('CASMO5-586 (reconstructed)') && l.main));
assert(k2.links.some((l) => l.child === by2('CASMO4-14') && l.parent === by2('CASMO4-40') && l.main));
assert.strictEqual(k2.links.filter((l) => l.forced === 'merge').length, 8);
// LANL branch: LANL-70 and LANL-30 in LANL-618 within rounding, LANL-80 except 26.058 keV, LANL-70 in LANL-187 except 12.84, 16.487 MeV
const lk = (p, c) => k2.links.find((l) => l.parent === by2(p) && l.child === by2(c));
assert(
  lk('LANL-618', 'LANL-70').main &&
    lk('LANL-618', 'LANL-70').rounded &&
    !lk('LANL-618', 'LANL-70').inner.length &&
    !lk('LANL-618', 'LANL-70').top,
);
assert(lk('LANL-618', 'LANL-30').main && !kinCost(lk('LANL-618', 'LANL-30')));
assert.deepStrictEqual(lk('LANL-618', 'LANL-80').inner, [26058.41]);
assert.deepStrictEqual(lk('LANL-187', 'LANL-70').inner, [12840300, 16487200]);
assert.strictEqual(lk('LANL-187', 'LANL-70').forced, 'merge');
assert.strictEqual(by2('LANL-187').y, by2('LANL-618').y); // placed left of the LANL-618 tree
assert(['LANL-30', 'LANL-80'].every((n) => by2('LANL-187').x < by2('LANL-70').x && by2('LANL-70').x < by2(n).x)); // LANL-70 far left, next to LANL-187
assert.strictEqual(by2('LANL-70').x - by2('LANL-187').x, 2); // 'onroute' note: one free column for the red box on the merge line
// ECCO-1968 to LANL-70 (figure): computed best parent (exact except the top beats exact within rounding), drawn across the trees
assert(
  lk('ECCO-1968', 'LANL-70').cross &&
    lk('ECCO-1968', 'LANL-70').note &&
    kinCost(lk('ECCO-1968', 'LANL-70')) < kinCost(lk('LANL-618', 'LANL-70')),
);
assert(
  by2('LANL-618').y < by2('NJOY-ANL-27').y &&
    !k2.nodes.some((o) => o.y > by2('LANL-618').y && o.y < by2('NJOY-ANL-27').y),
); // LANL band just above the ECCO band
// the 0.5 % tolerance stays local: XMAS-172 and XMAS-LWPC-172 (1.12535 / 1.123 eV) stay apart
assert(!by2('XMAS-LWPC-172').members.some((g) => g.name.startsWith('XMAS-172')));
k2.nodes.forEach((a) =>
  k2.nodes.forEach((b) => assert(a === b || a.y !== b.y || Math.abs(a.x - b.x) >= 1, `${a.name} overlaps ${b.name}`)),
);
k2.links.filter((l) => l.main).forEach((l) => assert.strictEqual(l.child.y, l.parent.y - 1, l.child.name));
assert(k2.nodes.every((o) => o.x >= 0 && o.x <= 10));
console.log('OK, structures:', nodes.length, 'links:', links.length, 'tree links:', links.filter((l) => l.main).length);
