// Groups per decade: decade of each group = floor(log10 of its geometric midpoint).
const DEC_MIN = -5,
  DEC_N = 14; // decades 1e-5 .. 1e9

function groupsPerDecade(edges) {
  const c = new Array(DEC_N).fill(0);
  for (let i = 1; i < edges.length; i++) {
    const lo = edges[i - 1] > 0 ? edges[i - 1] : 1e-5,
      hi = edges[i];
    const d = Math.floor(Math.log10(Math.sqrt(lo * hi)) + 1e-9) - DEC_MIN;
    c[Math.min(Math.max(d, 0), DEC_N - 1)]++; // clamp: no group may be lost
  }
  return c;
}

// number of groups whose upper edge is <= cut (default: thermal cut 0.625 eV)
function groupsBelow(edges, cut = 0.625) {
  return edges.slice(1).filter((e) => e <= cut * (1 + 1e-6)).length;
}

// order of the tick boxes and of the sources table: families in FAMILIES order, structures in GROUPS order
function familyOrder(families, groups) {
  return Object.keys(families).flatMap((f) => groups.map((g, gi) => ({ g, gi })).filter((o) => o.g.family === f));
}

// ---- the user's own data: a CSV file read in the browser. Only numbers are kept from it, no text.
const OWN_MAX = { bytes: 2e6, rows: 20000, edges: 5000, items: 10 }; // rows: spectrum bins, edges: structure edges
const OWN_LOW = 1e-5, // eV, used in place of a lowest edge of 0
  OWN_TOP = 1e9, // eV
  OWN_FLUX = 1e200; // keeps every later product finite
const OWN_NAME = /^[A-Za-z0-9 ._+()-]{1,24}$/;
// edges start at 1e-5 eV, the first decade of the plot; the tolerance is for 9.999999999999999e-6 in built-in sets
const ownTooLow = (e) => e > 0 && e < OWN_LOW * (1 - 1e-9);
const lnWidth = (edges, i) => Math.log(edges[i + 1] / edges[i]);

// strict number, or NaN. The unit goes into the exponent, so 0.1 MeV is exactly 1e5 eV.
function ownNumber(cell, shift = 0) {
  const m = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))(?:[eEdD]([+-]?\d+))?$/.exec(cell);
  if (!m || m[1].endsWith(',')) return NaN;
  const v = Number(`${m[1].replace(',', '.')}e${Number(m[2] || 0) + shift}`);
  return Number.isFinite(v) ? v + 0 : NaN; // + 0: no negative zero
}

function parseOwn(text, { kind, unit, quantity }) {
  const shift = { eV: 0, keV: 3, MeV: 6 }[unit];
  const group = kind === 'group';
  if (!group && kind !== 'spectrum') throw new Error('Choose a group structure or a spectrum.');
  if (shift === undefined) throw new Error('Choose the energy unit: eV, keV or MeV.');
  if (!group && !['bin', 'lethargy', 'energy'].includes(quantity)) throw new Error('Choose what the values are.');
  if (text.length > OWN_MAX.bytes) throw new Error(`The file is too large. The limit is ${OWN_MAX.bytes / 1e6} MB.`);
  if (text.includes('\0')) throw new Error('This is not a plain text CSV file. Save it as CSV (UTF-8).');
  const fail = (no, why) => {
    throw new Error(`Line ${no}: ${why}`);
  };
  const unquote = (c) =>
    c
      .trim()
      .replace(/^"([^"]*)"$/, '$1')
      .trim();

  // lines with content; no: line number in the file. # starts a comment, but not an Excel error such as #N/A or #REF!
  const comment = /^\s*("\s*)?#(?!N\/A|NV\b|[^\s,;"]+[!?])/;
  const lines = [];
  text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .forEach((s, i) => {
      if (/[^\s,;"]/.test(s) && !comment.test(s)) lines.push({ s, no: i + 1 });
    });
  // one header row: the first line, unless it looks like data or like a mistyped number (O.625, <1e-5)
  if (lines.length && !/^[\s"]*([+\-\u2212.\d]|,\d|(nan|inf|infinity)\b)/i.test(lines[0].s)) {
    if (lines[0].s.split(/[,;\t]/).some((c) => !Number.isNaN(ownNumber(unquote(c)))))
      fail(lines[0].no, 'this is neither a header nor a row of numbers.');
    const first = unquote(lines[0].s.split(/[,;\t]/)[0]);
    if (first.startsWith('#') || (/\d/.test(first) && !/\p{L}{2}/u.test(first)))
      fail(lines[0].no, 'the energy is not a number.');
    lines.shift();
  }
  if (!lines.length) throw new Error('The file has no rows with numbers.');
  const max = group ? OWN_MAX.edges : OWN_MAX.rows + 1;
  if (lines.length > max)
    throw new Error(
      group ? `Too many edges. The limit is ${OWN_MAX.edges}.` : `Too many rows. The limit is ${OWN_MAX.rows} bins.`,
    );

  // one separator for the whole file, so that a decimal comma is never taken for one
  const sep = [';', '\t'].find((c) => lines.some((l) => l.s.includes(c))) || ',';
  const edges = [],
    vals = [];
  let dot = false,
    comma = false,
    down = false; // group edges in descending order
  lines.forEach(({ s, no }, i) => {
    const cells = s.split(sep).map(unquote);
    while (cells.length > (group ? 1 : 2) && cells[cells.length - 1] === '') cells.pop();
    if (group && cells.length > 1)
      fail(no, 'more than one column. A group file has one edge per row, with a decimal point and not a comma.');
    if (!group && cells.length < 2)
      fail(
        no,
        'only one column. Each row needs an edge and a value, separated by a comma, semicolon or tab. ' +
          'The last row is the top edge with an empty value or 0.',
      );
    if (cells.length > 2)
      fail(no, 'more than two columns. If the numbers have a decimal comma, separate the columns with a semicolon.');
    for (const c of cells) {
      dot = dot || c.includes('.');
      comma = comma || c.includes(',');
    }
    if (dot && comma) fail(no, 'the file has both decimal points and commas inside numbers. Use only one of them.');

    const e = ownNumber(cells[0], shift);
    if (Number.isNaN(e)) fail(no, 'the energy is not a number.');
    if (e < 0 || e > OWN_TOP) fail(no, 'the energy is outside 0 to 1e9 eV. Check the energy unit.');
    if (ownTooLow(e)) fail(no, 'the edge is below 1e-5 eV. Only 0 is allowed there. Check the energy unit.');
    if (i) {
      const last = edges[i - 1];
      if (group && i === 1) down = e < last;
      if (e === last || e < last !== down)
        fail(no, group ? 'the edges must all increase or all decrease.' : 'the edges must increase from row to row.');
    }
    edges.push(e);
    if (group) return;

    if (i && vals[i - 1] === null) fail(lines[i - 1].no, 'the value is missing. Only the last row may have none.');
    const v = cells[1] === '' ? null : ownNumber(cells[1]);
    if (Number.isNaN(v)) fail(no, 'the value is not a number.');
    if (v < 0) fail(no, 'the value is negative.');
    vals.push(v);
  });
  const n = edges.length - 1;
  if (n < 1) throw new Error(group ? 'A group structure needs at least 2 edges.' : 'A spectrum needs at least 2 rows.');
  if (down) edges.reverse();
  if (edges[0] === 0 && edges[1] <= OWN_LOW)
    throw new Error('The lowest edge is 0, so the next edge must be above 1e-5 eV.');
  if (group) return { edges, n };

  if (vals[n])
    fail(lines[n].no, 'the last row must be the top edge, with an empty value or 0. The top edge seems to be missing.');
  if (edges[0] === 0) edges[0] = OWN_LOW;
  let flux = 0;
  const bins = [];
  for (let i = 0; i < n; i++) {
    const u = lnWidth(edges, i);
    const width = { bin: 1, lethargy: u, energy: (edges[i + 1] - edges[i]) / 10 ** shift }[quantity];
    bins.push(vals[i] * width);
    flux += bins[i];
  }
  if (flux === 0) throw new Error('All values are 0.');
  if (!(flux < OWN_FLUX)) throw new Error('The values are too large.');
  return { edges, phi: bins.map((b, i) => b / flux / lnWidth(edges, i)), flux };
}

// plain name from a file name, not yet in taken
function ownName(fileName, taken) {
  const clean = String(fileName ?? '')
    .replace(/\.[^.]*$/, '')
    .replace(/[^A-Za-z0-9 ._+()-]/g, '')
    .trim();
  const base = /[A-Za-z0-9]/.test(clean) ? clean : 'Own data';
  for (let k = 1; ; k++) {
    const end = k > 1 ? ` (${k})` : '';
    const name = base.slice(0, 24 - end.length).trim() + end;
    if (!taken.includes(name)) return name;
  }
}

// is an entry from the browser storage valid? It may have been changed by hand.
function checkOwn(entry, kind) {
  try {
    const { name, edges, n, phi, flux } = entry;
    const group = kind === 'group';
    if (!group && kind !== 'spectrum') return false;
    if (typeof name !== 'string' || !OWN_NAME.test(name) || !Array.isArray(edges)) return false;
    const bins = edges.length - 1;
    if (bins < 1 || bins > (group ? OWN_MAX.edges - 1 : OWN_MAX.rows)) return false;
    for (let i = 0; i <= bins; i++)
      if (!Number.isFinite(edges[i]) || edges[i] < 0 || edges[i] > OWN_TOP || (i && edges[i] <= edges[i - 1]))
        return false;
    if (edges.some(ownTooLow) || (edges[0] === 0 && edges[1] <= OWN_LOW)) return false;
    if (group) return n === bins;
    if (edges[0] === 0 || !Array.isArray(phi) || phi.length !== bins) return false;
    if (!Number.isFinite(flux) || flux <= 0 || flux >= OWN_FLUX) return false;
    let area = 0;
    for (let i = 0; i < bins; i++) {
      if (!Number.isFinite(phi[i]) || phi[i] < 0) return false;
      area += phi[i] * lnWidth(edges, i);
    }
    return Math.abs(area - 1) < 1e-6;
  } catch (e) {
    return false;
  }
}

// CSV text of a GROUPS or SPECTRA entry; parseOwn with eV and flux per bin reads it back
function toCsv(g, kind) {
  const rows =
    kind === 'group'
      ? ['edge_eV', ...g.edges]
      : [
          'lower_edge_eV,flux_per_bin',
          ...g.phi.map((v, i) => `${g.edges[i]},${v * g.flux * lnWidth(g.edges, i)}`),
          `${g.edges[g.phi.length]},`,
        ];
  return rows.join('\n') + '\n';
}

if (typeof module !== 'undefined')
  module.exports = {
    groupsPerDecade,
    groupsBelow,
    familyOrder,
    DEC_MIN,
    DEC_N,
    OWN_MAX,
    parseOwn,
    ownName,
    checkOwn,
    toCsv,
  };
