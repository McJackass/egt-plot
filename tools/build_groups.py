#!/usr/bin/env python3
"""Rebuild data/groups.js from the original sources and check every structure.

Usage: python3 tools/build_groups.py [cache_dir]

Edges are never typed by hand. They come from the source file of one OpenMC release, from the NJOY2016 source
(its own group routine is compiled and run) or from tables in public manuals,
which are downloaded once into cache_dir (default /tmp/egt_cache).
Two scanned reports cannot be read reliably by OCR; their tables were compared
with the edges digit by digit on the page images (argument "pages" of add()).
Needs: gfortran, pdftotext, and NJOY2016 in ~/NJOY2016
(or set NJOY_SRC to its src directory).
"""

import ast
import email
import email.policy
import html
import json
import math
import os
import re
import subprocess
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/egt_cache")
NJOY_SRC = Path(os.environ.get("NJOY_SRC", Path.home() / "NJOY2016/src"))

OPENMC = "0.16.0"  # release that the OpenMC edges and the preset come from, whatever is installed here

DOCS = {
    "openmc_mgxs.py": f"https://raw.githubusercontent.com/openmc-dev/openmc/v{OPENMC}/openmc/mgxs/__init__.py",
    "scale.html": "https://scale-manual.ornl.gov/6.3.1/XSLib.html",
    "nureg.pdf": "https://info.ornl.gov/sites/publications/Files/Pub57187.pdf",
    "anl.pdf": "https://publications.anl.gov/anlpubs/2018/10/147840.pdf",
    "fispact.pdf": "https://scientific-publications.ukaea.uk/wp-content/uploads/UKAEA-R18001.pdf",
    "hebert.pdf": "http://merlin.polymtl.ca/downloads/FP214.pdf",
    "mpact51.pdf": "https://info.ornl.gov/sites/publications/Files/Pub108846.pdf",
    "lanl.pdf": "https://www.nndc.bnl.gov/endfdocs/ENDF-324-Vol3.pdf",
    "lanl_unt.pdf": "https://digital.library.unt.edu/ark:/67531/metadc1106055/m2/1/high_res_d/6117167.pdf",
    "nea445.pdf": "https://www.oecd-nea.org/upload/docs/application/pdf/2020-01/nsc-wpec-doc2013-445.pdf",
}

NUM = r"\d+\.\d*[Ee][+-]?\d+"


# ---------------------------------------------------------------- sources
def fetch():
    CACHE.mkdir(parents=True, exist_ok=True)

    def one(item):
        name, url = item
        path = CACHE / name
        if not path.exists():
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            data = urllib.request.urlopen(req, timeout=120).read()
            assert not name.endswith("pdf") or data[:4] == b"%PDF", f"{url} did not return a PDF"
            path.write_bytes(data)
        if name.endswith("pdf") and not path.with_suffix(".txt").exists():
            subprocess.run(
                ["pdftotext", "-layout", path, path.with_suffix(".txt")], check=True, stderr=subprocess.DEVNULL
            )

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(one, DOCS.items()))


def text(name):
    return (CACHE / name).read_text(errors="replace")


def njoy():
    """Compile NJOY's own gengpn with a small driver; return {ign: ascending edges}."""
    out = CACHE / "njoy.txt"
    if not out.exists():
        build = CACHE / "njoy_build"
        build.mkdir(exist_ok=True)
        (build / "drv.f90").write_text("""program drv
  use locale
  use mainio
  use groupm
  implicit none
  integer::i,ngn,ig
  real(kr),dimension(:),allocatable::egn
  open(newunit=nsyso,file='/dev/null')
  do i=2,34
     if (allocated(egn)) deallocate(egn)
     call gengpn(i,ngn,egn)
     do ig=1,ngn+1
        write(*,'(i3,1x,1p,e24.16)') i,egn(ig)
     enddo
  enddo
end program
""")
        files = [NJOY_SRC / f"{m}.f90" for m in "vers locale mainio util endf mathm phys groupr".split()]
        subprocess.run(["gfortran", "-O0", "-o", "drv", *files, "drv.f90"], cwd=build, check=True)
        out.write_text(subprocess.run(["./drv"], cwd=build, check=True, capture_output=True, text=True).stdout)
    res = {}
    for line in out.read_text().splitlines():
        i, e = line.split()
        res.setdefault(int(i), []).append(float(f"{float(e):.7g}"))
    return res


def openmc_structures():
    """{name: ascending edges in eV} from the lines GROUP_STRUCTURES[name] = np.array([...]); read, not executed."""
    res = {}
    for node in ast.parse(text("openmc_mgxs.py")).body:
        if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Subscript):
            edges = ast.literal_eval(node.value.args[0])
            res[ast.literal_eval(node.targets[0].slice)] = [float(f"{float(e):.7g}") for e in edges]
    return res


def scale_tables():
    """{table number: [(group or None, energy)]} from the SCALE manual page."""
    res = {}
    for tab in re.findall(r"<table.*?</table>", text("scale.html"), re.S):
        cap = re.search(r"<caption>(.*?)</caption>", tab, re.S)
        no = cap and re.search(r"10\.1\.(\d+)", re.sub("<.*?>", "", cap[1]))
        if not no:
            continue
        pairs = []
        for row in re.findall(r"<tr.*?</tr>", tab, re.S):
            cells = [
                html.unescape(re.sub("<.*?>", "", c)).split("\n") for c in re.findall(r"<t[dh].*?</t[dh]>", row, re.S)
            ]
            for g, e in zip(cells[::2], cells[1::2]):
                g, e = [x.strip() for x in g if x.strip()], [x.strip() for x in e if x.strip()]
                for k, val in enumerate(e):
                    if re.fullmatch(NUM, val):
                        pairs.append((int(g[k]) if k < len(g) and g[k].isdigit() else None, float(val)))
        res[int(no[1])] = pairs
    return res


def nureg_tables():
    """Table A.1 of NUREG/CR-6686: five structures in columns, one energy per row."""
    lines = text("nureg.txt").splitlines()
    start = [i for i, s in enumerate(lines) if "Table A.1 SCALE" in s][-1]
    stop = next(i for i, s in enumerate(lines[start:], start) if "Lower boundary for library" in s)
    names = ["238-group", "218-group", "44-group", "27-group", "16-group"]
    res, centre = {n: [] for n in names}, None
    for s in lines[start:stop]:
        if "238-group" in s and "16-group" in s:
            centre = [s.index(n) + len(n) / 2 for n in names]
            continue
        m = re.search(r"(\d\.\d+E[+!-]\d\d)[ab]?\s*$", s)
        if not m or not centre:
            continue
        energy = float(m[1].replace("!", "-"))
        for t in re.finditer(r"\*c|\d+", s[: m.start()]):
            mid = (t.start() + t.end()) / 2
            # choose the column whose next expected number is this one, nearest in position
            best = min(
                range(5),
                key=lambda k: abs(centre[k] - mid)
                + (0 if t[0] == "*c" or int(t[0]) == len(res[names[k]]) + 1 else 1000),
            )
            res[names[best]].append(energy)
    return {n: sorted(v) for n, v in res.items()}


# Appendix E of ANL/NE-11/41 Rev. 3: groups as multiples of du = 1/120, from 14.19 MeV down.
# The formulas printed for ANL425 (413 groups) and ANL703 (sum 2106 instead of 2082) are inconsistent:
# ANL425 is read from its printed table, ANL703 has no table and uses the steps in ARMI (energyGroups.py).
ANL_DU = {
    4: "582 3*500",
    9: "222 120 5*180 540 300",
    33: "42 28*60 90 240 29 1",
    70: "42 67*30 29 1",
    116: "15*6 3 2*6 3 12 3*6 3*12 2*6 2*12 4 6 2 12 2*6 12 2*6 2*12 6 12 2*6 6*12 6 4*12 4*6 "
    "5*12 6 3*12 6 2*30 2*15 30 4*15 18 12 5*30 24 12 24 19 11 18 24 3*18 2*12 14*60 2*30 29 1",
    230: "30*3 3*1 5*3 3*6 4*3 6*6 4*3 4*6 2*2 2*1 3*2 2*6 4*3 2*6 4*3 4*6 2*3 3*6 3 2 1 11*6 4*3 "
    "9*6 6*3 9*6 4*3 7*6 4*15 9 2*6 9 3*15 2*3 9 15 9 6 2*3 9 3 12 10*15 2*12 2*6 3*12 7 5 "
    "2*6 4*12 2*6 2*12 5*6 28*30 6 24 10 20 29 1",
    703: "30*3 3*1 39*3 2*2 2*1 3*2 33*3 2 1 232*3 1 3 2 335*3 1 6*3 2 9*3 2 1",
    1041: "1041*2",
    2082: "2082*1",
}


def anl(n):
    steps = []
    for tok in ANL_DU[n].split():
        k, _, w = tok.rpartition("*")
        steps += [int(w)] * int(k or 1)
    assert len(steps) == n and sum(steps) == 2082, (n, len(steps), sum(steps))
    u, edges = 0, [1e7 * math.exp(42 / 120)]
    for w in steps:
        u += w
        edges.append(1e7 * math.exp((42 - u) / 120))
    return sorted(float(f"{e:.7g}") for e in edges)


def anl_table(n):
    t = text("anl.txt")
    t = t[t.rindex("Appendix E. Built-in Multigroup Structures") : t.rindex("Appendix F. Gamma")]
    m = re.search(rf"^ANL{n}\s*$(.*?)(?=^ANL\d+\s*$|\Z)", t, re.S | re.M)
    pairs = []
    for line in m[1].splitlines():
        v = re.match(r"\s*(\d+)\s+(\d\.\d+E.*)", line)
        if v:
            pairs += [(int(v[1]) + k, float(x)) for k, x in enumerate(re.findall(NUM, v[2]))]
    return pairs


def fispact_pairs(first, last):
    """All (group, energy) pairs printed between two table captions."""
    t = text("fispact.txt")
    a = t.rindex(f"Table {first}: Energy group")
    b = t.index(last, a)
    return [(int(g), float(e)) for g, e in re.findall(rf"(\d+)\s+({NUM})", t[a:b])]


def lanl_values(ign):
    """All numbers in the scanned Appendix A section for this IGN (both public scans, OCR)."""
    vals = []
    for f in ("lanl.txt", "lanl_unt.txt"):
        t = text(f)
        marks = [
            (int(re.sub(r"\D", "", m[1])), m.start()) for m in re.finditer(r"I\s*G\s*N\s*=\s*(\d\s*\d?)\s*\.\s*\.", t)
        ]
        body = [p for k, p in marks if k == ign]
        if not body:
            continue
        nxt = min([p for _, p in marks if p > body[-1]], default=body[-1] + 60000)
        s = t[body[-1] : nxt].replace("l.OOOO", "1.0000").replace("-)-", "+")
        for row in s.splitlines():
            row = re.sub(r"(?<=[\d.eE+-]) (?=[\d.eE+-])", "", row)
            vals += [float(x) for x in re.findall(r"\d\.\d{4}[eE][+-]\d\d", row)]
    return [(None, v) for v in vals]


def serpwiki():
    """{page title: ascending edges in eV} from the Serpent wiki pages saved in ref/serpwiki (MHTML)."""
    res = {}
    for f in sorted((ROOT / "ref/serpwiki").glob("*.mhtml")):
        msg = email.message_from_bytes(f.read_bytes(), policy=email.policy.default)
        title = str(msg["Subject"]).replace(" - Serpent Wiki", "")
        if title.startswith("Category:"):
            continue
        page = next(p.get_content() for p in msg.walk() if p.get_content_type() == "text/html")
        body = page[page.index('id="mw-content-text"') :]
        body = body[body.index(">") + 1 : body.index('class="printfooter"')]
        cells = html.unescape(re.sub(r"<[^>]+>", " ", body.rpartition("<")[0])).split()
        idx, val = [int(x) for x in cells[0::2]], cells[1::2]
        if "INF" in val:  # default 2-group page: not a structure
            continue
        # most pages list all edges from index 0 in MeV; SCALE 56 and 252 list upper edges from 1 in eV
        scale = 1.0 if idx[0] == 1 else 1e6
        assert idx == list(range(idx[0], idx[0] + len(val))), f.name
        res[title] = sorted(float(v) * scale for v in val)
    return res


def serprepo():
    """{name: ascending edges in eV} from the ene cards of the Serpent data files saved in ref/serpwiki_neu."""
    res = {}
    for f in sorted((ROOT / "ref/serpwiki_neu").glob("*.inp")):
        tok = f.read_text().split()
        if tok[0] == "ene":
            assert tok[1] == f.stem and tok[2] == "1", f.name  # type 1: list of edges in MeV
            res[f.stem] = sorted(float(v) * 1e6 for v in tok[3:])
    return res


def ads_decks():
    """Edges in eV of the user-defined GROUPR structure (ign = 1) in the IAEA ADS+ NJOY decks saved in
    ref/ornl_421_ads_iaea/njoy; all decks must hold the same structure."""
    res = []
    for f in sorted((ROOT / "ref/ornl_421_ads_iaea/njoy").glob("*.TXT")):
        L = f.read_text(encoding="ascii").replace("\r", "").split("\n")
        i = next(k for k, l in enumerate(L) if l.startswith("groupr"))
        assert L[i + 2].split()[1] == "1", f.name  # card 2: ign = 1, user-defined structure
        j = i + 6  # card 6a: ngn, then card 6b: ngn + 1 edges in eV, ENDF number format
        ngn, val = int(L[j].split()[0]), []
        while len(val) < ngn + 1:
            j += 1
            val += [float(re.sub(r"(?<=\d)([+-]\d+)$", r"e\1", t)) for t in L[j].split()]
        assert len(val) == ngn + 1, f.name
        res.append(val)
    assert res and all(r == res[0] for r in res), "ADS decks differ"
    return res[0]


def casmo5_586(c70):
    """Reconstruction of the CASMO5 586-group structure (edges in eV, ascending). Not the Studsvik table.
    Exact from the documents: band edges 0, 0.625, 10, 9118.8 eV and 20 MeV with 42/375/41/128 groups (Rhodes 2006),
    25 groups below 0.2 eV of 0.01 or 0.005 eV and 392 groups of constant width from 0.2 to 10 eV (Studsvik
    topical report, public version). Assumed: the 0.005 eV groups lie at the bottom; above 10 eV the CASMO4-70 edges
    are kept (except 367.26 and 906.9 eV, not in CASMO5-586 according to Di Filippo et al.) and the other edges are
    spread in equal lethargy, their number per interval proportional to its lethargy width."""
    th = [round(0.005 * i, 6) for i in range(11)] + [round(0.05 + 0.01 * i, 6) for i in range(1, 16)]
    fine = [round(0.2 + 0.025 * i, 6) for i in range(1, 393)]
    assert th[-1] == 0.2 and fine[-1] == 10.0 and fine[16] == 0.625  # 25 + 17 = 42 groups below 0.625 eV

    def fill(lo, hi, n, anchors):  # n groups from lo to hi through the anchors; returns the edges above lo
        pts = [lo, *sorted(anchors), hi]
        w = [math.log(b / a) for a, b in zip(pts, pts[1:])]
        extra = n - len(w)
        q = [extra * x / sum(w) for x in w]
        m = [int(x) for x in q]
        for i in sorted(range(len(w)), key=lambda i: q[i] - m[i], reverse=True)[: extra - sum(m)]:
            m[i] += 1  # largest remainder, so the counts add up to n
        return [
            float(f"{a * (b / a) ** (j / (k + 1)):.7g}")
            for (a, b), k in zip(zip(pts, pts[1:]), m)
            for j in range(1, k + 2)
        ]

    drop = (367.26, 906.9)
    res = [e for e in c70 if 10 < e < 9118.8 * (1 - 1e-4) and not any(abs(e - d) < 1e-3 for d in drop)]
    fast = [e for e in c70 if 9118.8 * (1 + 1e-4) < e < 2e7]
    edges = th + fine + fill(10.0, 9118.8, 41, res) + fill(9118.8, 2e7, 128, fast)
    assert len(edges) == 587 and edges[-1] == 2e7 and all(e in edges for e in res + fast)
    return edges


def differences(ours, other, upper_only=False):
    """Edges that differ by more than 0.01 %, as text."""
    a, b = ours[::-1], other[::-1]
    if len(a) != len(b) and not upper_only:
        return f"{len(b) - 1} groups instead of {len(a) - 1}"
    bad = [(x, y) for x, y in zip(a, b) if abs(x - y) > 1e-4 * max(x, y)]
    if not bad:
        return "same edges" + (" (upper edges only)" if upper_only else "")
    more = f" and {len(bad) - 4} more" if len(bad) > 4 else ""
    return (
        (f"{len(bad)} edges differ: " if len(bad) > 1 else "1 edge differs: ")
        + ", ".join(f"{y:.6g} instead of {x:.6g} eV" for x, y in bad[:4])
        + more
    )


# ---------------------------------------------------------------- checks
def confirm(edges, pairs, tol=1e-3):
    """How many upper edges (group 1 = highest energy) appear in a printed table."""
    upper = edges[:0:-1]
    return sum(any((g is None or g == i) and abs(e / x - 1) <= tol for g, e in pairs) for i, x in enumerate(upper, 1))


def largest_difference(a, b):
    assert len(a) == len(b), (len(a), len(b))
    return max(abs(x / y - 1) if y else 0.0 for x, y in zip(a[1:], b[1:]))


# ---------------------------------------------------------------- references
REFS = {
    "openmc": (
        f"OpenMC {OPENMC}, openmc.mgxs.GROUP_STRUCTURES (source code and its literature list)",
        f"https://github.com/openmc-dev/openmc/blob/v{OPENMC}/openmc/mgxs/__init__.py",
    ),
    "njoy": (
        "NJOY2016.78, source file src/groupr.f90, subroutine gengpn (IGN options)",
        "https://github.com/njoy/NJOY2016",
    ),
    "njoyman": (
        "R. E. MacFarlane et al., The NJOY Nuclear Data Processing System, Version 2016, LA-UR-17-20093 (updated 2019)",
        "https://github.com/njoy/NJOY2016-manual",
    ),
    "lanl": (
        "R. E. MacFarlane, D. W. Muir, The NJOY Nuclear Data Processing System, Volume III, "
        "The GROUPR, GAMINR, and MODER Modules, LA-9303-M Vol. III (ENDF-324) (1987), Appendix A",
        "https://www.nndc.bnl.gov/endfdocs/ENDF-324-Vol3.pdf",
    ),
    "scale": ("SCALE 6.3.1 manual, section 10.1, SCALE Cross Section Libraries (ORNL)", DOCS["scale.html"]),
    "nureg": (
        "S. M. Bowman et al., Experience With the SCALE Criticality Safety Cross-Section Libraries, "
        "NUREG/CR-6686, ORNL/TM-1999/322 (2000), Table A.1",
        DOCS["nureg.pdf"],
    ),
    "anl": (
        "C. Lee, Y. S. Jung, W. S. Yang, MC2-3: Multigroup Cross Section Generation Code for Fast Reactor "
        "Analysis, ANL/NE-11/41 Rev. 3 (2018), Appendix E",
        DOCS["anl.pdf"],
    ),
    "fispact": (
        "M. Fleming, T. Stainer, M. Gilbert (eds.), The FISPACT-II User Manual, UKAEA-R(18)001 (2018), Appendix A.8, Tables 14 to 18",
        DOCS["fispact.pdf"],
    ),
    "hebert": (
        "A. Hébert, A. Santamarina, Refinement of the Santamarina-Hfaiedh energy mesh between 22.5 eV and "
        "11.4 keV, PHYSOR 2008",
        DOCS["hebert.pdf"],
    ),
    "hfaiedh": (
        "N. Hfaiedh, A. Santamarina, Determination of the Optimized SHEM Mesh for Neutron Transport "
        "Calculations, M&C 2005, Avignon",
        "",
    ),
    "mpact51": (
        "K. S. Kim et al., Verification and Validation of the ENDF/B-VII.1 v4.3m1 MPACT 51-Group Cross Section "
        "Library, CASL-U-2018-1528-000 (2018), Table 3.1",
        DOCS["mpact51.pdf"],
    ),
    "mpact69": (
        "K. S. Kim, B. J. Ade, N. P. Luciano, Development of the MPACT 69-group library for Magnox reactor "
        "analysis using CASL VERA, PHYSOR 2020, EPJ Web Conf. 247, 10016 (2021)",
        "https://doi.org/10.1051/epjconf/202124710016",
    ),
    "sartori": (
        "E. Sartori, Standard Energy Group Structures of Cross Section Libraries for Reactor Shielding, "
        "Reactor Cell and Fusion Neutronics Applications: VITAMIN-J, ECCO-33, ECCO-2000 and XMAS, "
        "JEF/DOC-315 Rev. 3 (1990); NEA package NEA-1344",
        "https://www.oecd-nea.org/tools/abstract/detail/nea-1344/",
    ),
    "vite": (
        "C. R. Weisbin et al., VITAMIN-E: An ENDF/B-V Multigroup Cross-Section Library for LMFBR Core and Shield, "
        "LWR Shield, Dosimetry and Fusion Blanket Technology, ORNL-5505 (ENDF-274) (1979), Table IV",
        "https://www.osti.gov/servlets/purl/6180002",
    ),
    "nea445": (
        "Methods and Issues for the Combined Use of Integral Experiments and Covariance Data, "
        "NEA/NSC/WPEC/DOC(2013)445 (2013), Table 1",
        DOCS["nea445.pdf"],
    ),
    "white": (
        "M. C. White, The 618-, 250-, 133-, and 70-Group LANL Neutron Energy-Group Structures, X-5:MCW-05-94, "
        "Los Alamos National Laboratory (2005); cited in LA-UR-15-29571, not found in open access",
        "",
    ),
    "armi": ("ARMI (TerraPower), source file energyGroups.py, structure ANL703", "https://github.com/terrapower/armi"),
    "serpwiki": (
        "Serpent Wiki, Category: Energy group structures, 39 pages last edited 29 November 2017 or 15 April 2020",
        "https://serpent.vtt.fi/mediawiki/index.php/Category:Energy_group_structures",
    ),
    "serpdocs": (
        "Serpent documentation (VTT): Built-in energy group structures (edited 2026-01-30) and 4.2 Useful input "
        "data, section 4.2.4 (edited 2026-01-26), with its .inp files",
        "https://serpent.vtt.fi/docs/data/input_data.html#repository-ene",
    ),
    "fridman": (
        "E. Fridman and E. Shwageraus. Modeling of SFR cores with Serpent–DYN3D codes sequence. "
        "Ann. Nucl. Energy, 53:354–363, 2013. doi:10.1016/j.anucene.2012.08.006",
        "https://doi.org/10.1016/j.anucene.2012.08.006",
    ),
    "pypact": ("pypact (UKAEA), source file pypact/input/groupstructures.py", "https://github.com/fispact/pypact"),
    "marco": (
        "M. Di Filippo, J. Krepel, K. Mikityuk, H.-M. Prasser, Analysis of Major Group Structures Used for "
        "Nuclear Reactor Simulations, ICONE26-81445 (2018)",
        "https://doi.org/10.1115/ICONE26-81445",
    ),
    "iaeaads": (
        "IAEA Nuclear Data Section, ADS-2.0 Nuclear Data Library, Application Library for Accelerator Driven "
        "Systems and New Reactor Designs (December 2008); multigroup data based on the ORNL 421-group energy "
        "structure; NJOY decks U_235.TXT and U_238.TXT",
        "https://nds.iaea.org/ads/",
    ),
    "casmo5vr": (
        "Studsvik Scandpower, Generic Application of the Studsvik Scandpower Core Management System to Pressurized "
        "Water Reactors, SSP-14-P01/028-TR-NP-A, Revision 0 (public version, NRC ADAMS ML17279A986), "
        "section 3.1.1, p. 6",
        "https://www.nrc.gov/docs/ML1727/ML17279A986.pdf",
    ),
    "recon": (
        "Reconstruction made for this tool (AI-assisted: proposed with Gemini, rebuilt with Claude from the "
        "documented band layout). Not the Studsvik table",
        "",
    ),
    "casmo5": (
        "J. Rhodes, K. Smith, D. Lee, CASMO-5 Development and Applications, PHYSOR 2006",
        "http://large.stanford.edu/courses/2013/ph241/dalvi1/docs/c5.physor2006.pdf",
    ),
    "nucpower": (
        "nuclear-power.com, Multigroup Diffusion Equations (web page, read December 2026)",
        "https://www.nuclear-power.com/nuclear-power/reactor-physics/neutron-diffusion-theory/multigroup-diffusion-equations/",
    ),
    "duderstadt": (
        "J. J. Duderstadt, L. J. Hamilton, Nuclear Reactor Analysis, Wiley (1976), chapters 7, 8 and 13",
        "https://www.osti.gov/biblio/7355364",
    ),
    "waltar": (
        "A. E. Waltar, D. R. Todd, P. V. Tsvetkov (eds.), Fast Spectrum Reactors, Springer (2012), "
        "chapters 4 and 5, appendix E",
        "https://doi.org/10.1007/978-1-4419-9572-8",
    ),
    "ott": (
        "K. O. Ott, R. J. Neuhold, Introductory Nuclear Reactor Dynamics, American Nuclear Society (1985), "
        "chapter 11",
        "",
    ),
    "lamarsh": (
        "J. R. Lamarsh, A. J. Baratta, Introduction to Nuclear Engineering, 3rd edition, Prentice Hall (2001), chapters 3, 5 and 6",
        "",
    ),
    "oka": (
        "Y. Oka (ed.), Nuclear Reactor Design, An Advanced Course in Nuclear Engineering, Springer (2014), chapter 2",
        "https://doi.org/10.1007/978-4-431-54898-0",
    ),
    "mcnp5": (
        "X-5 Monte Carlo Team, MCNP - A General Monte Carlo N-Particle Transport Code, Version 5, "
        "Volume I: Overview and Theory, LA-UR-03-1987 (revised 2008), chapters 1 and 2",
        "https://mcnp.lanl.gov/pdf_files/TechReport_2003_LANL_LA-UR-03-1987Revised212008_SweezyBoothEtAl.pdf",
    ),
    "primer": (
        "J. K. Shultis, A. A. Bahadori, An MCNP Primer (revised 30 April 2024), section 5.3",
        "https://mcnp.lanl.gov/pdf_files/Book_MonteCarlo_2024_ShultisBahadori_AnMCNPPrimer.pdf",
    ),
    "klauser": (
        "C. Klauser, Neutronic Analysis of the European Gas-Cooled Fast Reactor Demonstrator ALLEGRO and its "
        "Validation via Monte Carlo TRIPOLI Calculations, Master Thesis (2010)",
        "https://www.psi.ch/sites/default/files/import/fast/PublicationsEN/FB-DOC-10-008.pdf",
    ),
    "wimsd": (
        "IAEA Nuclear Data Section, WIMS-D Library Update (WLUP), web page of the WIMS-D libraries",
        "https://www-nds.iaea.org/wimsd/",
    ),
    "derrien": (
        "H. Derrien, L. C. Leal, N. M. Larson, A. Courcelle, Neutron Resonance Parameters of 238U and the Calculated "
        "Cross Sections from the Reich-Moore Analysis of Experimental Data in the Neutron Energy Range from 0 keV to "
        "20 keV, ORNL/TM-2005/241 (2005)",
        "https://doi.org/10.2172/885973",
    ),
}

FAMILIES = {
    "lattice": "LWR lattice and core codes (CASMO, MPACT)",
    "wims": "WIMS, XMAS and SHEM",
    "scale": "SCALE (ORNL)",
    "fast": "Fast reactors (ECCO, ANL, LANL)",
    "general": "General purpose and historical",
    "shield": "Shielding and fusion (VIT, EURLIB)",
    "activation": "Activation and dosimetry (FISPACT, SAND)",
    "other": "Other",
}


PRESETS = {}  # selection menu of the page, filled in build()


def build():
    nj, sc, nu, sw, sr = njoy(), scale_tables(), nureg_tables(), serpwiki(), serprepo()
    omc = openmc_structures()
    t14, t15 = fispact_pairs(14, "EAF Cross-section"), fispact_pairs(15, "Table 16: Energy")
    t17, t18 = fispact_pairs(17, "Table 18: Energy"), fispact_pairs(18, "Table 19: Decay")
    heb = [(int(g), float(e)) for g, e in re.findall(rf"^\s*(\d+)\s+\d+\.\d+\s+({NUM})", text("hebert.txt"), re.M)]
    m51 = [(int(g), float(e)) for g, e in re.findall(rf"(\d+)\s+(\d\.\d{{6}}E[+-]\d+)", text("mpact51.txt"))]
    nea = [
        (int(g), float(f"{m}e{x}"))
        for g, m, x in re.findall(
            r"(\d+)\s+(\d\.\d\d) 10(-?\d)", text("nea445.txt").split("Table 1: 33-energy group")[1][:3000]
        )
    ]
    out = []

    def add(name, family, edges, src, refs, use, table=None, where="", other=(), note="", pages="", tol=1e-3):
        """table: printed (group, energy) pairs; other: [(label, edges)] from a second code;
        pages: scanned pages on which all edges were compared by image."""
        n = len(edges) - 1
        assert all(b > a for a, b in zip(edges, edges[1:])), f"{name}: edges not increasing"
        assert n == int(re.fullmatch(r".*?-(\d+)( \(.*\))?", name)[1]), f"{name}: {n} groups"
        assert src in REFS and all(r in REFS for r in refs), name
        checks, status = [], "code"
        if table is not None:
            hit = confirm(edges, table, tol)
            checks.append(f"{hit} of {n} upper edges found in {where}")
            status = "table" if hit == n else "partial"
        if pages:
            checks.append(f"all edges compared with the page images of {pages}")
            status = "table"
        if src in ("serpwiki", "serpdocs"):
            status = "doc"
        if src == "iaeaads":
            status = "deck"
        if src == "recon":
            status = "reconstructed"
        for label, e2 in other:
            checks.append(f"largest difference to {label}: {100 * largest_difference(edges, e2):.2g} %")
        out.append(
            dict(
                name=name,
                family=family,
                n=n,
                use=use,
                edges=edges,
                src=src,
                refs=refs,
                status=status,
                check="; ".join(checks),
                note=note,
            )
        )
        print(f"{name:16s} {n:5d} {edges[0]:10.4g} {edges[-1]:10.4g}  {status:8s} {out[-1]['check']}")

    def from_doc(pairs, bottom=1e-5):
        return sorted({e for _, e in pairs} | {bottom})

    # --- lattice codes
    casmo = "Condensation level of the CASMO-4 lattice code"
    for n in (2, 3, 4, 7, 8, 9, 12, 14, 16, 18, 23, 25, 40, 70):
        if f"CASMO-{n}" not in omc:
            add(
                f"CASMO4-{n}",
                "lattice",
                sw[f"CASMO {n}-group structure"],
                "serpwiki",
                ["marco"],
                casmo,
                note="Not in OpenMC. Di Filippo et al. name this structure but do not print its edges.",
            )
            continue
        add(
            f"CASMO4-{n}",
            "lattice",
            omc[f"CASMO-{n}"],
            "openmc",
            ["casmo5", "marco", "serpwiki"],
            "Library structure of CASMO-4 (46 fast and epithermal, 24 thermal groups)" if n == 70 else casmo,
            note="The cited papers name the structure but do not print its edges. Serpent wiki: "
            + differences(omc[f"CASMO-{n}"], sw[f"CASMO {n}-group structure"])
            + (
                ". Serpent default multi-group structure (the 70 groups of Serpent 2.1.29 output): "
                + differences(omc["CASMO-70"], sw["Default multi-group structure"])
                + ". WIMS-69 agrees with OpenMC at 5530 eV and 67340 eV"
                if n == 70
                else ""
            )
            + ".",
        )
    c586 = casmo5_586(omc["CASMO-70"])
    lost = [e for e in omc["CASMO-70"][1:] if e < 10 and not any(abs(e - f) <= 1e-4 * e for f in c586)]
    known = [9118.8, *(e for e in omc["CASMO-70"] if 10 < e < 2e7)]
    invented = [e for e in c586 if 10 < e < 2e7 and not any(abs(e - f) <= 1e-6 * f for f in known)]
    assert len(invented) == 145, len(invented)  # 168 edges between 10 eV and 20 MeV, 23 of them known
    add(
        "CASMO5-586 (reconstructed)",
        "lattice",
        c586,
        "recon",
        ["casmo5vr", "casmo5", "marco"],
        "CASMO5 cross-section library; reconstruction: group counts per band are right, most edges are not",
        note="Exact from the documents: edges at 0, 0.2, 0.625, 10 and 9118.8 eV and 20 MeV; 42, 375, 41 and 128 groups "
        "in the four bands (Rhodes 2006); 0.025 eV wide groups from 0.2 to 10 eV, because the topical report gives "
        "392 groups of constant width there; 10 groups of 0.005 eV and 15 of 0.01 eV below 0.2 eV, because the "
        "report gives 25 groups of these widths. Assumed: the 0.005 eV groups are the lowest ones (this keeps the "
        "most CASMO4-70 edges); above 10 eV the CASMO4-70 edges are kept except 367.26 and 906.9 eV, and the "
        f"other {len(invented)} edges are invented, spaced in equal lethargy. Conflict: Di Filippo et al. say CASMO4-70 lies in CASMO5-586 "
        f"except 3 edges, but {len(lost)} CASMO4-70 edges below 10 eV are not on the 0.005, 0.01 and 0.025 eV "
        f"grids ({', '.join(f'{e:g}' for e in lost)} eV). AI-assisted reconstruction (Gemini and Claude); "
        "a grid proposed by Gemini with equal lethargy in every band was rejected because it contradicts the report.",
    )
    add(
        "MPACT-51",
        "lattice",
        omc["MPACT-51"],
        "openmc",
        ["mpact51"],
        "Whole-core LWR transport (PWR and BWR); subset of SCALE-252",
        m51,
        "Table 3.1",
    )
    add("MPACT-60", "lattice", omc["MPACT-60"], "openmc", [], "Whole-core BWR transport, according to OpenMC")
    add(
        "MPACT-69",
        "lattice",
        omc["MPACT-69"],
        "openmc",
        ["mpact69"],
        "Magnox (graphite); MPACT-51 plus 14 thermal and 4 epithermal groups",
        note="The paper shows the structure as a figure, without a table of edges.",
    )

    # --- WIMS, XMAS, SHEM
    add(
        "WIMS-69",
        "wims",
        nj[9],
        "njoy",
        ["fispact", "lanl"],
        "Water-moderated thermal reactors; extra detail at the Pu-240 resonance near 1 eV",
        t15,
        "FISPACT-II Table 15",
        note="Called EPRI-CPM in NJOY (IGN=9), which states it equals WIMS.",
    )
    add(
        "XMAS-172 (ECCO-172)",
        "wims",
        omc["XMAS-172"],
        "openmc",
        ["fispact", "sartori"],
        "Fission reactor lattices; also the 172-group library of ECCO (ERANOS)",
        t15,
        "FISPACT-II Table 15",
        [("NJOY IGN=18", nj[18]), ("NJOY IGN=22", nj[22])],
    )
    add(
        "XMAS-LWPC-172",
        "wims",
        sw["XMAS LWPC 172-group structure"],
        "serpwiki",
        ["njoy"],
        "Variant of XMAS-172; LWPC is not explained in the Serpent wiki or in NJOY",
        note="XMAS-172: "
        + differences(sw["XMAS LWPC 172-group structure"], omc["XMAS-172"])
        + ". NJOY IGN=22: "
        + differences(sw["XMAS LWPC 172-group structure"], nj[22])
        + ".",
    )
    add("RAHAB-89", "wims", nj[28], "njoy", ["njoyman"], "AECL structure; purpose not described in the sources read")
    add(
        "SHEM-281",
        "wims",
        nj[24],
        "njoy",
        ["hfaiedh"],
        "LWR lattices with resonances below about 23 eV resolved explicitly",
    )
    # edges [eV] changed in NJOY2016.79: {IGN: (old, new)}
    four = ([4097.345, 5004.508, 6112.52, 7465.848], [3936.685, 4856.602, 5991.484, 7391.562])
    shem79 = {
        25: four,
        26: four,
        27: (
            [4097.35, 4528.272, 5004.514, 5530.844, 6112.528, 6755.388, 7465.858, 8251.049],
            [3936.685, 4372.518, 4856.602, 5394.28, 5991.484, 6654.805, 7391.562, 8209.886],
        ),
    }

    def note79(ign):
        old, new = shem79[ign]
        assert all(e in nj[ign] for e in old), f"IGN={ign}: not the edges of NJOY2016.78"
        lst = lambda v: ", ".join(f"{e:.7g}" for e in v[:-1]) + f" and {v[-1]:.7g}"
        return (
            f"NJOY2016.79 (April 2026) changed {len(old)} edges: {lst(new)} eV instead of {lst(old)} eV. "
            "The release notes give no reason. The values of NJOY2016.78 are kept here"
        )

    same4 = ": SHEM-281, OpenMC 0.16.0 and the table in Hébert and Santamarina (2008) have the same four edges within rounding."
    epm = "Variant of SHEM (EPM, École Polytechnique de Montréal)"
    add("SHEM-295", "wims", nj[25], "njoy", [], epm, note=note79(25) + same4)
    add("SHEM-315", "wims", nj[27], "njoy", [], epm, note=note79(27) + ".")
    add(
        "SHEM-361",
        "wims",
        nj[26],
        "njoy",
        ["hebert", "hfaiedh"],
        "LWR lattices; SHEM-281 refined between 22.5 eV and 11.14 keV",
        heb,
        "the paper, which tabulates groups 56 to 173 only",
        [("OpenMC", omc["SHEM-361"])],
        note="Two versions are in use. OpenMC has 140000, 164999, 195008 and 230014 eV (as in SHEM-281) where NJOY has "
        "140097.6, 165065, 195066.2 and 230059.8 eV (as in SHEM-295 and 315). OpenMC also ends at 0 eV instead of 1.1E-4 eV "
        "and has 0.800371 eV instead of 0.8200371 eV, probably a typing error: all NJOY edges are multiples of 0.0001 "
        "in lethargy, 0.800371 eV is not. " + note79(26) + same4,
    )

    # --- SCALE
    crit = "Criticality safety"
    for name, col, use in [
        ("HANSEN-ROACH-16", "16-group", crit + ", historical"),
        ("SCALE-27", "27-group", crit + "; collapsed from SCALE-218"),
        ("SCALE-218", "218-group", crit + ", ENDF/B-IV fine-group library"),
        ("SCALE-238", "238-group", crit + ", ENDF/B-V fine-group library"),
    ]:
        add(
            name,
            "scale",
            nu[col],
            "nureg",
            ["nureg"],
            use,
            [(len(nu[col]) - k, e) for k, e in enumerate(nu[col])],
            "Table A.1",
        )
    add(
        "SCALE-44",
        "scale",
        omc["SCALE-44"],
        "openmc",
        ["nureg"],
        crit + "; collapsed from SCALE-238",
        [(len(nu["44-group"]) - k, e) for k, e in enumerate(nu["44-group"])],
        "Table A.1",
    )
    add(
        "SCALE-56",
        "scale",
        from_doc(sc[9]),
        "scale",
        ["scale"],
        "LWR reactor physics, broad groups",
        sc[9],
        "Table 10.1.9",
    )
    add(
        "SCALE-252",
        "scale",
        [1e-5, *omc["SCALE-252"][1:]],
        "openmc",
        ["scale"],
        "Criticality safety or reactor physics",
        sc[8],
        "Table 10.1.8",
        note="Lowest edge from the manual (1E-5 eV); OpenMC starts at 0 eV.",
    )
    assert min(e for _, e in sc[8]) == 1e-5
    add(
        "SCALE-999",
        "scale",
        omc["SCALE-999"],
        "openmc",
        [],
        "Multipurpose activation library of ORIGEN (JEFF-3.0/A)",
    )
    add(
        "SCALE-28",
        "scale",
        from_doc(sc[15]),
        "scale",
        ["scale"],
        "Adjoint calculations for shielding importance maps (MAVRIC)",
        sc[15],
        "Table 10.1.15",
    )
    add(
        "SCALE-200",
        "scale",
        from_doc(sc[12]),
        "scale",
        ["scale"],
        "Radiation shielding; VITAMIN-B6 (199 groups) plus one top group",
        sc[12],
        "Table 10.1.12",
    )
    o421 = ads_decks()
    # the paper's ORNL 421: SCALE-238 and SCALE-44 must be exact condensations of it (Di Filippo et al., Fig. 3)
    for col in ("238-group", "44-group"):
        assert all(any(abs(e - f) <= 1e-4 * e for f in o421) for e in nu[col]), col
    add(
        "ORNL-421",
        "scale",
        o421,
        "iaeaads",
        ["iaeaads", "marco"],
        "Multigroup data of the IAEA ADS-2.0 library; SCALE-238 and SCALE-44 are condensations of it",
        note="The ADS-2.0 web page names the ORNL 421-group structure but does not print it; the edges come from the "
        "GROUPR input of the ADS NJOY decks. SCALE-238 and SCALE-44 are exact condensations of it, as Di Filippo "
        "et al. state. No ORNL document with these edges found.",
    )

    # --- fast reactors
    for n in ANL_DU:
        if n == 703:
            continue
        printed = n not in (1041, 2082)
        add(
            f"ANL-{n}",
            "fast",
            anl(n),
            "anl",
            ["anl"],
            "Fast reactors; MC2-3 ultrafine structure" if n == 2082 else "Fast reactors; MC2-3 built-in structure",
            anl_table(n) if printed else None,
            "Appendix E",
            note="Edges computed from the lethargy steps in Appendix E (base step 1/120)."
            + ("" if printed else " The manual defines this structure by its steps, without a table."),
        )
        if not printed:
            out[-1]["status"] = "table"
    add(
        "ANL-425",
        "fast",
        from_doc(anl_table(425), anl(230)[0]),
        "anl",
        ["anl"],
        "Fast reactors; MC2-3 built-in structure",
        anl_table(425),
        "Appendix E",
        note="Edges read from the printed table; the step formula in the manual is incomplete.",
    )
    add(
        "ANL-703",
        "fast",
        anl(703),
        "armi",
        ["anl"],
        "Fast reactors; MC2-3 built-in structure",
        note="The step formula in the manual is inconsistent (its steps sum to 2106 instead of 2082) and there is no table. "
        "The steps come from ARMI. They contain every edge of ANL-116, 230 and 425.",
    )
    fine = out[-1]["edges"]
    for coarse in (anl(116), anl(230), out[-2]["edges"]):
        assert all(min(abs(e / f - 1) for f in fine) < 1e-4 for e in coarse), "ANL-703 misses an edge"
    out[-4:] = [*out[-2:], *out[-4:-2]]  # list ANL-425 and 703 before ANL-1041
    add(
        "NJOY-ANL-27",
        "fast",
        nj[4],
        "njoy",
        ["lanl"],
        "Fast breeder studies; for data collapsed from a finer structure",
        lanl_values(4),
        "LA-9303-M (scan)",
    )
    add(
        "ECCO-33",
        "fast",
        nj[19],
        "njoy",
        ["nea445", "sartori", "marco"],
        "Fast reactors (ECCO/ERANOS), broad groups",
        nea,
        "NEA/NSC/WPEC/DOC(2013)445 Table 1",
        tol=5e-3,
        note="That table prints three digits and no lower limit.",
    )
    add(
        "ECCO-1968",
        "fast",
        omc["ECCO-1968"],
        "openmc",
        ["sartori", "marco"],
        "Fine-group cell calculations; contains the edges of ECCO-33 and, within 0.4 %, of XMAS and VIT-J",
        other=[("NJOY IGN=20", nj[20])],
    )
    add("RRD-50", "fast", nj[5], "njoy", ["lanl"], "Fast reactors, historical", pages="LA-9303-M, PDF p. 85")
    add(
        "LANL-70",
        "fast",
        nj[11],
        "njoy",
        ["lanl"],
        "Fast reactors; stops at 10.7 eV, the report prefers LANL-80",
        pages="LA-9303-M, PDF p. 89",
    )
    add(
        "LANL-80",
        "fast",
        nj[13],
        "njoy",
        ["lanl"],
        "Fast reactors including blanket and shield regions",
        pages="LA-9303-M, PDF p. 92",
    )

    # --- general and historical
    add(
        "CSEWG-240",
        "general",
        nj[2],
        "njoy",
        ["lanl"],
        "Super-group structure to be collapsed to other structures",
        pages="LA-9303-M, PDF p. 83-84",
        note="Often called CSEWG 239 (NJOY input list, Serpent wiki page title), but it has 241 edges, "
        "so 240 groups: the NJOY routine, the report and the Serpent wiki table (edges numbered 0 to 240) all agree. "
        "Named here by its real group count.",
    )
    add(
        "GAM-I-68",
        "general",
        nj[6],
        "njoy",
        ["lanl"],
        "Epithermal part of thermal reactor calculations; no thermal groups",
        pages="LA-9303-M, PDF p. 86",
    )
    add(
        "GAM-II-100",
        "general",
        nj[7],
        "njoy",
        ["lanl"],
        "Successor of GAM-I with finer fast groups",
        pages="LA-9303-M, PDF p. 86",
        note="Top edge moved from 14.918 to 17 MeV at Los Alamos.",
    )
    add(
        "LASER-THERMOS-35",
        "general",
        nj[8],
        "njoy",
        ["lanl"],
        "Thermal range only (below 1.855 eV)",
        lanl_values(8),
        "LA-9303-M (scan)",
    )
    add(
        "LANL-30",
        "general",
        nj[3],
        "njoy",
        ["lanl"],
        "Survey calculations: fusion, fast fission, shields",
        pages="LA-9303-M, PDF p. 84",
    )
    add("LANL-66", "general", from_doc(t17), "fispact", ["fispact"], "Fission applications", t17, "Table 17")
    add(
        "LANL-187",
        "general",
        nj[10],
        "njoy",
        ["lanl"],
        "Thermal, fast, fusion and shielding in one set",
        pages="LA-9303-M, PDF p. 88",
    )
    add(
        "MUPO-43",
        "general",
        sw["MUPO 43-group structure"],
        "serpwiki",
        [],
        "Purpose not stated on the Serpent wiki page",
    )
    add(
        "LANL-618",
        "general",
        nj[34],
        "njoy",
        ["white"],
        "Structure of the LANL library MENDF71x; collapses to the coarser LANL sets",
    )

    # --- shielding and fusion
    add(
        "EURLIB-100",
        "shield",
        nj[14],
        "njoy",
        ["lanl"],
        "Shielding benchmarks of the NEA and Western Europe",
        pages="LA-9303-M, PDF p. 93",
    )
    add(
        "VIT-E-174",
        "shield",
        nj[16],
        "njoy",
        ["vite"],
        "LMFBR core and shield, LWR shield, dosimetry, fusion blanket",
        pages="ORNL-5505, PDF p. 17-18",
    )
    add(
        "VIT-J-175",
        "shield",
        omc["VITAMIN-J-175"],
        "openmc",
        ["fispact", "sartori"],
        "Fission and fusion shielding",
        t15,
        "FISPACT-II Table 15",
        [("NJOY IGN=17", nj[17]), ("NJOY IGN=23", nj[23])],
    )
    add(
        "VIT-J-LWPC-175",
        "shield",
        sw["VIT-J LWPC 175-group structure"],
        "serpwiki",
        ["njoy"],
        "Variant of VIT-J-175; LWPC is not explained in the Serpent wiki or in NJOY",
        note="VIT-J-175: "
        + differences(sw["VIT-J LWPC 175-group structure"], omc["VITAMIN-J-175"])
        + ". NJOY IGN=23: "
        + differences(sw["VIT-J LWPC 175-group structure"], nj[23])
        + ".",
    )
    add(
        "TRIPOLI-315",
        "shield",
        omc["TRIPOLI-315"],
        "openmc",
        ["fispact"],
        "Fission and fusion applications",
        t15,
        "FISPACT-II Table 15",
        [("NJOY IGN=21", nj[21])],
    )
    high = [m * 1e6 for m in range(20, 56)]
    t16 = "FISPACT-II Table 16 (20 to 55 MeV) on top of "
    for name, base in (("VIT-J+-211", "VITAMIN-J-175"), ("TRIPOLI+-351", "TRIPOLI-315")):  # base: OpenMC name
        add(
            name,
            "activation",
            omc[base] + high,
            "fispact",
            ["fispact"],
            "Activation up to 55 MeV",
            fispact_pairs(16, "Table 17: Energy") + [(g and g + 36, e) for g, e in t15],
            t16 + base.replace("VITAMIN-", "VIT-"),
        )

    # --- activation and dosimetry
    add(
        "LLNL-616",
        "activation",
        from_doc(t18),
        "fispact",
        ["fispact"],
        "Activation, all applications up to 20 MeV",
        t18,
        "Table 18",
    )
    add("CCFE-660", "activation", nj[29], "njoy", [], "CCFE structure up to 30 MeV")
    add(
        "CCFE-709",
        "activation",
        omc["CCFE-709"],
        "openmc",
        ["fispact"],
        "Activation up to 1 GeV; 50 groups per decade below 10 MeV",
        t14,
        "Table 14",
    )
    add("UKAEA-142", "activation", nj[33], "njoy", [], "UKAEA structure from 5 keV to 200 MeV")
    add("UKAEA-1025", "activation", nj[30], "njoy", [], "UKAEA structure up to 30 MeV")
    add("UKAEA-1067", "activation", nj[31], "njoy", [], "UKAEA structure up to 200 MeV")
    add(
        "UKAEA-1102",
        "activation",
        omc["UKAEA-1102"],
        "openmc",
        ["pypact"],
        "Activation up to 1 GeV, finer resonance range",
        other=[("NJOY IGN=32", nj[32])],
        note="The FISPACT-II manual names this structure but does not print its edges. "
        "UKAEA's own package pypact has identical edges.",
    )
    dos = "Neutron dosimetry and flux unfolding"
    add("SAND-II-620", "activation", nj[12], "njoy", ["lanl"], dos, pages="LA-9303-M, PDF p. 89-92")
    add(
        "SAND-IIA-640",
        "activation",
        nj[15],
        "njoy",
        ["lanl"],
        dos + "; SAND-II plus 20 groups above 18 MeV",
        pages="LA-9303-M, PDF p. 93-96",
    )

    # --- Serpent repository structures (files from section 4.2.4 of the Serpent docs)
    for n in (24, 240):
        add(
            f"SFR-{n}",
            "other",
            sr[f"sfr{n}g"],
            "serpdocs",
            ["fridman"],
            f"Sodium-cooled fast reactors, {'macro' if n == 24 else 'micro'}-groups for Serpent-DYN3D; file sfr{n}g.inp",
            note="Top edge 1000 MeV as in the Serpent file.",
        )
    ign = {
        2: "CSEWG-240",
        3: "LANL-30",
        4: "NJOY-ANL-27",
        5: "RRD-50",
        8: "LASER-THERMOS-35",
        9: "WIMS-69",
        11: "LANL-70",
        14: "EURLIB-100",
        16: "VIT-E-174",
        17: "VIT-J-175",
        18: "XMAS-172 (ECCO-172)",
        19: "ECCO-33",
        20: "ECCO-1968",
        21: "TRIPOLI-315",
    }
    assert {f"njoy-ign{k}" for k in ign} == {k for k in sr if k.startswith("njoy")}
    by = {s["name"]: s for s in out}
    for k, name in ign.items():
        g = by[name]
        g["refs"] = [*g["refs"], "serpdocs"]
        g["check"] = "; ".join(
            filter(None, [g["check"], f"Serpent file njoy-ign{k}.inp: " + differences(g["edges"], sr[f"njoy-ign{k}"])])
        )

    # Serpent's built-in 4 and 8 groups are CASMO4-4 and CASMO4-8 with 5.5 keV: listed under CASMO, not as separate structures
    for n in (4, 8):
        g = by[f"CASMO4-{n}"]
        g["refs"] = [*g["refs"], "serpdocs"]
        g["note"] += (
            f" Serpent 2 built-in {n}-group structure (set nfg {n}, file macro{n}g.inp): "
            + differences(g["edges"], sr[f"macro{n}g"])
            + "; the built-in version ends at 1E37 MeV."
        )
    serp_files = {
        "macro4g": "CASMO4-4",
        "macro8g": "CASMO4-8",
        "sfr240g": "SFR-240",
        "sfr24g": "SFR-24",
        "wms69": "WIMS-69",
        "wms172": "XMAS-172 (ECCO-172)",
        **{f"njoy-ign{k}": v for k, v in ign.items()},
    }
    # Serpent's built-in 2 and 168 groups are left out on request
    assert set(serp_files) | {"macro2g", "micro168g"} == set(sr), set(sr) ^ set(serp_files)
    for f, name in (("wms69", "WIMS-69"), ("wms172", "XMAS-172 (ECCO-172)")):
        g = by[name]
        g["refs"] = [*g["refs"], "serpdocs"]
        g["check"] += f"; Serpent file {f}.inp (from the IAEA WIMS Library Update Project): " + differences(
            g["edges"], sr[f]
        )

    # second source for structures that the Serpent wiki also prints
    same = {
        "ANL 27 group": "NJOY-ANL-27",
        "CSEWG 239 group": "CSEWG-240",
        "ECCO 1968-group": "ECCO-1968",
        "ECCO 33-group": "ECCO-33",
        "EPRI-CPM 69 group": "WIMS-69",
        "Eurlib 100-group": "EURLIB-100",
        "LANL 30 group": "LANL-30",
        "LANL 70 group": "LANL-70",
        "Laser-thermos 35 group": "LASER-THERMOS-35",
        "RRD 50 group": "RRD-50",
        "SCALE 238-group": "SCALE-238",
        "SCALE 252-group": "SCALE-252",
        "SCALE 44-group": "SCALE-44",
        "SCALE 56-group": "SCALE-56",
        "Tripoli 315-group": "TRIPOLI-315",
        "Vitamin-e 174-group": "VIT-E-174",
        "Vitamin-j 175-group": "VIT-J-175",
        "WIMS 69-group": "WIMS-69",
        "WIMS 172-group": "XMAS-172 (ECCO-172)",
        "XMAS 172-group": "XMAS-172 (ECCO-172)",
    }
    used = {f"CASMO {n}-group structure" for n in (2, 3, 4, 7, 8, 9, 12, 14, 16, 18, 23, 25, 40, 70)}
    used |= {
        "Default multi-group structure",
        "XMAS LWPC 172-group structure",
        "VIT-J LWPC 175-group structure",
        "MUPO 43-group structure",
    }
    for page, name in same.items():
        page += " structure"
        used.add(page)
        g = by[name]
        g["refs"] = [*g["refs"], "serpwiki"]
        g["check"] = "; ".join(
            filter(
                None,
                [
                    g["check"],
                    f"Serpent wiki page {page!r}: "
                    + differences(
                        g["edges"], sw[page], page in ("SCALE 252-group structure", "SCALE 56-group structure")
                    ),
                ],
            )
        )
    assert used == set(sw), set(sw) ^ used
    for g in out:
        g["refs"] = [*dict.fromkeys(g["refs"])]  # two pages of one source count once
    assert len({s["name"] for s in out}) == len(out), "duplicate name"
    names = [s["name"] for s in out]
    PRESETS.update(
        {
            "Default selection": ["CASMO4-70", "ANL-116", "TRIPOLI-315"],
            "Serpent 2.2.x built-in groups": [n for n in names if n in serp_files.values()],
            # OpenMC names CASMO-n, XMAS-172 and VITAMIN-J-175; here CASMO4-n, XMAS-172 (ECCO-172) and VIT-J-175
            f"OpenMC {OPENMC} built-in groups": [
                n.replace("CASMO-", "CASMO4-").replace("XMAS-172", "XMAS-172 (ECCO-172)").replace("VITAMIN-", "VIT-")
                for n in omc
                if n != "VITAMIN-J-42"  # gamma groups: NJOY lists the same edges as igg = 10
            ],
            "CASMO groups": [n for n in names if n.startswith("CASMO")],
            "SCALE groups": [s["name"] for s in out if s["family"] == "scale"],
            "ANL groups": [n for n in names if n.startswith(("ANL-", "NJOY-ANL-"))],
            "LANL groups": [n for n in names if n.startswith("LANL-")],
        }
    )
    assert all(n in names for v in PRESETS.values() for n in v)
    return out


if __name__ == "__main__":
    fetch()
    groups = build()
    dump = lambda x: json.dumps(x, ensure_ascii=False, separators=(",", ":"))
    with open(ROOT / "data/groups.js", "w") as f:
        f.write("// Generated by tools/build_groups.py, do not edit. Edges in eV, ascending.\n")
        f.write("const FAMILIES = " + dump(FAMILIES) + ";\n")
        f.write("const REFS = " + dump({k: {"text": t, "url": u} for k, (t, u) in REFS.items()}) + ";\n")
        f.write("const PRESETS = " + dump(PRESETS) + ";\n")
        f.write("const GROUPS = [\n" + ",\n".join(dump(g) for g in groups) + "\n];\n")
        f.write("if (typeof module !== 'undefined') module.exports = {FAMILIES, REFS, PRESETS, GROUPS};\n")
    print(len(groups), "structures written")
