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

if (typeof module !== 'undefined') module.exports = { groupsPerDecade, groupsBelow, familyOrder, DEC_MIN, DEC_N };
