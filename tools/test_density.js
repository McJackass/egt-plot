// run: node tools/test_density.js
const assert = require('assert');
const path = require('path');
const { FAMILIES, GROUPS } = require(path.join(__dirname, '..', 'data', 'groups.js'));
const density = require(path.join(__dirname, '..', 'density.js'));
const { groupsPerDecade, groupsBelow, familyOrder, OWN_MAX, parseOwn, ownName, checkOwn, toCsv } = density;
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
// ---- own data from a CSV file
const group = (text, unit = 'eV') => parseOwn(text, { kind: 'group', unit });
const spectrum = (text, quantity = 'bin', unit = 'eV') => parseOwn(text, { kind: 'spectrum', unit, quantity });
const near = (a, b, what, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${what}: ${a}, want ${b}`);
const nearAll = (a, b, what, tol) => {
  assert.strictEqual(a.length, b.length, what);
  a.forEach((v, i) => near(v, b[i], `${what} [${i}]`, tol));
};

// the examples and every other built-in entry come back
for (const g of GROUPS) {
  const p = group(toCsv(g, 'group'));
  assert.deepStrictEqual(p, { edges: g.edges, n: g.n }, g.name);
  assert.ok(checkOwn({ name: 'a', ...p }, 'group'), g.name);
}
for (const g of SPECTRA) {
  const p = spectrum(toCsv(g, 'spectrum'));
  assert.deepStrictEqual(p.edges, g.edges, g.name);
  near(p.flux, g.flux, g.name + ': flux', 1e-4); // the stored area is 1 only to 1e-4
  nearAll(
    p.phi.map((v) => v * p.flux),
    g.phi.map((v) => v * g.flux),
    g.name,
  );
  assert.ok(checkOwn(JSON.parse(JSON.stringify({ name: 'a', ...p })), 'spectrum'), g.name);
}

// one spectrum written in the three quantities and the three units
const E = [0.01, 0.1, 5, 1e5, 2e7],
  BIN = [1, 0, 3, 4];
for (const [unit, scale] of [
  ['eV', 1],
  ['keV', 1e3],
  ['MeV', 1e6],
])
  for (const quantity of ['bin', 'lethargy', 'energy']) {
    const rows = BIN.map((b, i) => {
      const width = { bin: 1, lethargy: Math.log(E[i + 1] / E[i]), energy: (E[i + 1] - E[i]) / scale }[quantity];
      return `${E[i] / scale},${b / width}`;
    });
    const p = spectrum([...rows, `${E[4] / scale},0`].join('\n'), quantity, unit);
    nearAll(p.edges, E, unit + ' edges');
    near(p.flux, 8, `${quantity}, ${unit}: flux`);
    nearAll(
      p.phi,
      BIN.map((b, i) => b / 8 / Math.log(E[i + 1] / E[i])),
      `${quantity}, ${unit}: phi`,
    );
  }
assert.deepStrictEqual(group('0.1\n1.1\n20', 'MeV').edges, [1e5, 1.1e6, 2e7]);
assert.deepStrictEqual(group('0.0253\n1.1', 'keV').edges, [25.3, 1100]);

// accepted ways of writing the same file
const want = spectrum('1,2\n10.5,3\n1000,');
for (const text of [
  '\uFEFFenergy (eV),flux\r\n1,2\r\n10.5,3\r\n1000,0\r\n',
  '# made by hand, 2026\n\nE;phi\n 1 ; 2 \n# more; text\n10,5;3\n1000;\n',
  '1\t2\r10,5\t3,0\r1000\t',
  '"1.0","2"\n"10.5","3"\n"1000",""\n,\n',
  '1.0D+00,2.d0\n1.05E1,+3\n1D3,0.0',
  'E,phi,\n1,2,\n10.5,3,\n1000,,\n',
])
  assert.deepStrictEqual(spectrum(text), want, JSON.stringify(text));
for (const text of [
  '0\n1.5\n20',
  '20\n1.5\n0',
  'edge\n0,\n1.5,\n20,',
  '0;\n1,5;\n20;',
  '"0"\n"1.5"\n"20"',
  '-0\n1.5\n20',
])
  assert.deepStrictEqual(group(text), { edges: [0, 1.5, 20], n: 2 }, JSON.stringify(text));
assert.deepStrictEqual(spectrum('0,1\n1,').edges, [1e-5, 1]);

// rejected, with the line number and without any text of the file
const bad = (parse, text, message) =>
  assert.throws(
    () => parse(text),
    (e) => e instanceof Error && message.test(e.message) && !/evil/.test(e.message),
    JSON.stringify(text.slice(0, 60)),
  );
for (const [text, message] of [
  ['', /no rows/],
  ['# only\n\nenergy,flux\n', /no rows/],
  ['1,2\n<b>evil</b>,3\n4,', /^Line 2: the energy is not/],
  ['E,phi\n\n1,2\n2,evil\n3,', /^Line 4: the value is not/],
  ['E,phi\neV,1/cm2\n1,2\n2,', /^Line 2: the energy/], // second header row
  ['1.2.3,2\n2,1\n3,', /^Line 1: the energy/],
  ['-x,2\n2,1\n3,', /^Line 1: the energy/],
  ['NaN,2\n2,1\n3,', /^Line 1: the energy/],
  ['evil,2\n2,1\n3,', /^Line 1: this is neither/],
  ['1,0x10\n2,', /^Line 1: the value/],
  ['1,Infinity\n2,', /^Line 1: the value/],
  ['1,1e999\n2,', /^Line 1: the value/],
  ['1,"2\n2,', /^Line 1: the value/],
  ['1 2\n2 3\n3 0', /^Line 1: only one column/],
  ['1,2\n2,1\n3', /^Line 3: only one column/],
  ['1,2,3\n2,1,3\n3,', /^Line 1: more than two/],
  ['1,5,2,5\n2,5,1,5\n3,5,', /^Line 1: more than two.*semicolon/],
  ['1;2\n2,1\n3;', /^Line 2: only one column/], // two separators
  ['1,5;2.5\n2;1\n3;', /^Line 1: the file has both/],
  ['1;2\n1,234.5;1\n3000;', /^Line 2: the file has both/],
  ['1,2\n1,1\n3,', /^Line 2: the edges must increase/],
  ['3,2\n2,1\n1,', /^Line 2: the edges must increase/],
  ['1,2\n2,-1\n3,', /^Line 2: the value is negative/],
  ['-1,2\n2,1\n3,', /^Line 1: .*energy unit/],
  ['1,2\n2e9,', /^Line 2: .*energy unit/],
  ['1,2\n2,\n3,', /^Line 2: the value is missing/],
  ['1,2\n2,1\n3,4', /^Line 3: the last row must be the top edge/],
  ['1,0\n2,0\n3,0', /All values are 0/],
  ['1,', /at least 2 rows/],
  ['0,1\n0.00001,1\n1,', /above 1e-5 eV/],
  ['1,1e308\n2,1e308\n3,', /too large/],
  ['1e-320,1\n1,', /^Line 1: the edge is below 1e-5 eV/],
  ['1e-7,1\n1e-5,1\n1,', /^Line 1: the edge is below 1e-5 eV/],
  ['0,1\n1e-7,1\n1,', /^Line 2: the edge is below 1e-5 eV/],
  ['1\0,\0', /plain text/],
])
  bad(spectrum, text, message);
for (const [text, message] of [
  ['1,5\n2,5', /^Line 1: more than one column.*decimal point/],
  ['edge\n1\n2,5', /^Line 3: more than one column/],
  ['1;2\n3;4', /^Line 1: more than one column/],
  ['1\n2\n2', /^Line 3: the edges must all/],
  ['1\n1', /^Line 2: the edges must all/],
  ['1\n3\n2', /^Line 3: the edges must all/],
  ['3\n1\n2', /^Line 3: the edges must all/],
  ['5', /at least 2 edges/],
  ['1\n2\nevil', /^Line 3: the energy is not/],
  ['1\n2e10', /^Line 2: .*energy unit/],
  ['0.00001\n0', /above 1e-5 eV/],
  ['1e-7\n1e-6', /^Line 1: the edge is below 1e-5 eV/],
  ['1\n9.99e-6', /^Line 2: the edge is below 1e-5 eV/],
  ['0\n1e-7\n1', /^Line 2: the edge is below 1e-5 eV/],
])
  bad(group, text, message);
bad((t) => group(t, 'MeV'), '1e-12\n1', /below 1e-5 eV/);
assert.deepStrictEqual(group('1e-11\n1e3', 'MeV').edges, [1e-5, 1e9]); // both limits are allowed
bad((t) => group(t, 'MeV'), '1\n1001', /^Line 2: .*energy unit/);
bad((t) => group(t, 'GeV'), '1\n2', /energy unit/);
bad((t) => spectrum(t, 'other'), '1,2\n2,', /what the values are/);

// limits: the largest allowed size passes, one more does not
const count = (k, end = '') => Array.from({ length: k }, (_, i) => i + 1 + end).join('\n');
assert.strictEqual(group(count(OWN_MAX.edges)).n, OWN_MAX.edges - 1);
bad(group, count(OWN_MAX.edges + 1), /Too many edges/);
const big = spectrum(`${count(OWN_MAX.rows, ',1')}\n${OWN_MAX.rows + 1},`);
assert.strictEqual(big.phi.length, OWN_MAX.rows);
assert.ok(checkOwn({ name: 'big', ...big }, 'spectrum'));
bad(spectrum, `${count(OWN_MAX.rows + 1, ',1')}\n${OWN_MAX.rows + 2},`, /Too many rows/);
bad(group, '#'.repeat(OWN_MAX.bytes + 1), /too large/);

// names
const taken = ['CASMO4-70', 'Own data'];
for (const [file, name] of [
  ['my run_1.csv', 'my run_1'],
  ['CASMO4-70.csv', 'CASMO4-70 (2)'],
  ['<a href="javascript:evil()">x</a>.csv', 'a hrefjavascriptevil()xa'],
  ['', 'Own data (2)'],
  ['.csv', 'Own data (2)'],
  ['\u4e2d\u6587.csv', 'Own data (2)'],
  ['...csv', 'Own data (2)'],
  [undefined, 'Own data (2)'],
  ['__proto__', '__proto__'],
  ['x'.repeat(500) + '.csv', 'x'.repeat(24)],
])
  assert.strictEqual(ownName(file, taken), name);
const names = [];
for (let i = 0; i < 12; i++) names.push(ownName('a long file name that is cut.csv', names));
assert.strictEqual(new Set(names).size, 12);
for (const n of names) assert.match(n, /^[A-Za-z0-9 ._+()-]{1,24}$/);

// entries from the browser storage
const okG = { name: 'g', edges: [0, 1, 2], n: 2 },
  okS = { name: 's', ...want };
assert.strictEqual(checkOwn(okG, 'group'), true);
assert.strictEqual(checkOwn(okS, 'spectrum'), true);
for (const x of [
  undefined,
  null,
  1,
  'x',
  [],
  {},
  okS,
  { ...okG, name: '<b>' },
  { ...okG, name: ['g'] },
  { ...okG, n: 3 },
])
  assert.strictEqual(checkOwn(x, 'group'), false, JSON.stringify(x));
for (const edges of [
  null,
  'abc',
  [1],
  [1, 1, 2],
  [2, 1, 0],
  [-1, 1, 2],
  [0, '1', 2],
  [0, null, 2],
  [0, 1, 2e9],
  [0, 1e-6, 2],
  [1e-7, 1e-6],
])
  assert.strictEqual(checkOwn({ ...okG, edges }, 'group'), false, JSON.stringify(edges));
assert.strictEqual(checkOwn({ name: 'g', edges: count(5001).split('\n').map(Number), n: 5000 }, 'group'), false);
for (const x of [
  okG,
  { ...okS, name: '' },
  { ...okS, name: 'x'.repeat(25) },
  { ...okS, flux: 0 },
  { ...okS, flux: '5' },
  { ...okS, flux: Infinity },
  { ...okS, phi: null },
  { ...okS, phi: okS.phi.slice(1) },
  { ...okS, phi: okS.phi.map((v) => 2 * v) },
  { ...okS, phi: okS.phi.map(String) },
  { ...okS, phi: [-1, 1] },
  { ...okS, phi: [NaN, 1] },
  { ...okS, edges: [0, 10.5, 1000] },
])
  assert.strictEqual(checkOwn(x, 'spectrum'), false, JSON.stringify(x));
assert.strictEqual(checkOwn(okG, 'other'), false);
const lowS = { name: 's', edges: [1e-7, 1e-6], phi: [1 / Math.log(10)], flux: 1 }; // valid but for its low edge
assert.strictEqual(checkOwn(lowS, 'spectrum'), false);
assert.strictEqual(checkOwn({ ...lowS, edges: [1e-5, 1e-4] }, 'spectrum'), true);
const trap = {
  get name() {
    throw new Error('no');
  },
};
assert.strictEqual(checkOwn(trap, 'group'), false);

// lines that must never be dropped silently, and comments and headers that may be
{
  const spec = { kind: 'spectrum', unit: 'eV', quantity: 'bin' },
    grp = { kind: 'group', unit: 'eV' };
  for (const e of ['#N/A', '#NV', '#REF!', '#DIV/0!', '#NAME?', '"#N/A"']) {
    assert.throws(() => parseOwn(`1,10\n10,20\n${e},30\n1000,40\n10000,`, spec), /^Error: Line 3/, e);
    assert.throws(() => parseOwn(`${e}\n1\n10`, grp), /^Error: Line 1/, e);
  }
  for (const e of ['O.625', '<1e-5', 'x1e-5']) assert.throws(() => parseOwn(`${e}\n1\n10`, grp), /^Error: Line 1/, e);
  for (const e of ['# note', '#note', '"# note"', 'E', 'Energie [eV]', 'Größe 1', 'edge_1'])
    assert.strictEqual(parseOwn(`${e}\n1\n10`, grp).n, 1, e);
  const t0 = Date.now(); // one long line of blanks must not freeze the tab
  assert.throws(() => parseOwn(' '.repeat(1.9e6) + 'x', grp));
  assert.ok(Date.now() - t0 < 2000, 'slow on a long line of blanks');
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
