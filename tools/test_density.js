// run: node tools/test_density.js
const assert = require('assert');
const path = require('path');
const { FAMILIES, GROUPS } = require(path.join(__dirname, '..', 'data', 'groups.js'));
const { groupsPerDecade, groupsBelow, familyOrder } = require(path.join(__dirname, '..', 'density.js'));
const by = (n) => GROUPS.find((g) => g.name === n);

for (const g of GROUPS) {
  const c = groupsPerDecade(g.edges);
  assert.strictEqual(c.length, 14, g.name);
  assert.strictEqual(
    c.reduce((a, b) => a + b, 0),
    g.n,
    g.name + ': sum',
  );
  assert.strictEqual(g.edges.length - 1, g.n, g.name + ': edges vs n');
}
assert.strictEqual(
  new Set(familyOrder(FAMILIES, GROUPS).map((o) => o.gi)).size,
  GROUPS.length,
  'a structure has a family that is not in FAMILIES',
);
const eq = (name, got, want) => {
  console.log(name, got);
  assert.strictEqual(got, want, `${name}: got ${got}, want ${want}`);
};
eq('SHEM-361 below 0.625', groupsBelow(by('SHEM-361').edges), 34);
eq('XMAS-172 below 0.625', groupsBelow(by('XMAS-172 (ECCO-172)').edges), 37);
eq('CCFE-709 below 0.625', groupsBelow(by('CCFE-709').edges), 239);
const m = (n) => {
  const c = groupsPerDecade(by(n).edges);
  return Math.max(c[5], c[6]);
}; // 1-10, 10-100 eV
eq('XMAS-172 max/decade 1-100 eV', m('XMAS-172 (ECCO-172)'), 40);
const s = m('SHEM-361');
console.log('SHEM-361 max/decade 1-100 eV', s);
assert.ok(s >= 90 && s <= 100, 'SHEM-361: got ' + s);
eq('CCFE-709 max/decade 1-100 eV', m('CCFE-709'), 50);
const { SPECTRA } = require(path.join(__dirname, '..', 'data', 'spectra.js'));
for (const g of SPECTRA) {
  // total flux is 1; the part below the first drawn edge may be missing
  assert.strictEqual(g.edges.length, g.phi.length + 1, g.name);
  assert.strictEqual(g.err.length, g.phi.length, g.name);
  assert.ok(g.edges[0] > 0 && g.edges.every((e, i) => !i || e > g.edges[i - 1]), g.name + ': edges');
  assert.ok(g.flux > 0 && g.basis, g.name + ': flux');
  const area = g.phi.reduce((a, v, i) => a + v * Math.log(g.edges[i + 1] / g.edges[i]), 0);
  assert.ok(Math.abs(area - 1) < 1e-4, `${g.name}: area ${area}`);
}
// citations: every reference key used by a page or a structure exists in REFS
const fs = require('fs');
const { REFS } = require(path.join(__dirname, '..', 'data', 'groups.js'));
let cites = 0;
for (const f of ['index.html', 'theory.html', 'kinship.html']) {
  const page = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  for (const [, target, key] of page.matchAll(/href="([^"]*)#ref-([^"]*)"/g)) {
    assert.strictEqual(target, 'sources.html', `${f}: link to #ref-${key} must go to sources.html`);
    assert.ok(REFS[key], `${f}: no reference "${key}" in REFS`);
    cites++;
  }
  for (const [, key] of page.matchAll(/\bREFS\.(\w+)/g)) assert.ok(REFS[key], `${f}: no reference "${key}" in REFS`);
}
assert.ok(cites > 0, 'no citation links found');
for (const g of GROUPS)
  for (const key of [g.src, ...g.refs]) assert.ok(REFS[key], `${g.name}: no reference "${key}" in REFS`);
console.log('OK, structures:', GROUPS.length, 'spectra:', SPECTRA.length, 'citation links:', cites);
