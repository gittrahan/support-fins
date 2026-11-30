# Regression sweep — the pre-merge gate

Unit tests pin cases we already know about. This looks at **all** of them: it
builds supports for every model × pose × coverage (31 models × 9 poses × 3 =
837 cases) with the base engine and the branch, and reports every case where
the branch supports **less**.

```sh
prototype/sweep/vs-base.sh                 # vs origin/main, incl. check_stl.py
prototype/sweep/vs-base.sh <sha>           # vs any commit
NOCHECK=1 prototype/sweep/vs-base.sh       # skip the check_stl pass (sweep alone: ~1 min)
CHECK_TIMEOUT=300 prototype/sweep/vs-base.sh   # per-case check_stl limit (default 45s)
KEEP=/some/dir prototype/sweep/vs-base.sh  # keep base/head JSON for digging
```

Exit 1 on any blocking regression. **Rule: don't merge with an unexplained
blocking line.** A deliberate trade (e.g. fewer walls on purpose) still shows up
and gets explained in the PR.

**Blocking** (compare.js): new crash · an overhang region goes unserved · wall
length lost (>5mm and >5%) · tines lost (>3 and >5%) · lowest tine rises >0.1mm
(base grip). Then **check_diff.py** runs `prototype/check_stl.py` on every
changed case of both builds and blocks on a case that was clean and now fails
(fused wall, open mesh, tine that misses, off-spec standoff), now builds
nothing, or loses >2 points of overhang coverage.

**Speed** (compare.js) also blocks: a case more than **2x** the base's time **and
over 1 s**. Below a second a 2x is mostly JIT and load noise; above it the user
waits. One timed run beside the other build is noisy, so vs-base.sh re-times the
flagged cases twice more, base and head one at a time, and judges each side's best
of three. The load average prints at the top: above ~3 (other suites running),
treat timings as noise. The sweep's stress models are small, so real parts have
their own timer:

```sh
deno run -A prototype/perf/time-real.js                    # vs origin/main, flat + X30, best of 3
deno run -A prototype/perf/time-real.js --coverage 0,0.5,1 # each coverage, as the sweep's variants
deno run -A prototype/perf/time-real.js --base <sha> part.stl ...
```

It runs the app's call (`analyze(topo, 45, rot)`, then `buildFins(... {mode:'auto',
bedPad:true})`), each build in its own process, base and head alternately, and
prints each side's best time. It also compares walls, unserved regions, bare area,
triangles and a mesh hash, and exits 1 when base and head differ, so a speedup can
show it changed nothing. Parts: the git-ignored real parts it names (castle, buster,
Voron filter housing), any listed in git-ignored `prototype/perf/parts-extra.txt`
(names or paths, one a line), or the paths given.

**Info only:** wall count, squat walls, gains, plastic.

**Mesh identity:** each case records a hash of its exact support mesh, and the
report prints `meshes N/837 byte-identical to base`. A change that should alter
nothing (moving code between modules) must show 837/837. A case whose metrics
match but whose mesh moved is listed under info and still gets the check_stl
pass.

## Full coverage: `FULL=1`

The main sweep runs Auto only, so 864/864 identical says nothing about Full.

```sh
FULL=1 prototype/sweep/vs-base.sh          # about 8 min, 2 workers
```

This sweeps Full coverage, as the page sends it at its defaults, on a chosen set
(`full-set.js`, plus an optional git-ignored `full-set-extra.txt`): stock shapes and
parts that have shown Full coverage faults or set its limits, upright and at X30, and at X30 with Curved walls too. The real parts
are git-ignored: a linked worktree finds them in the main checkout, and a part that
isn't found is skipped and named. It never runs check_stl.

**Also blocks:** a wall inside the part that wasn't before, or the deepest going over
0.1 mm deeper (`deep.js`, a vertex past 0.2 mm by its own ray and distance checks,
sharing no code with the engine) · bare
area up by more than 50 mm2 and 5%. `deep.js` looks at the whole wall, so it also
counts a tine or rib that web/prop/bodycut.js, which measures the wall's body only,
doesn't look at. Bare area and depth falling are listed under info. Plastic here
comes from the mesh, because `built.volume` leaves fill walls out.

Why it exists: on 2026-09-22 a fix that looked perfect on the 35° cube was
found (by an ad-hoc version of this) to cost tines on most parts and drop
walls on others — nothing the one-part check or the unit tests could see.

Files: `sweep.js` (run one engine, optionally export STLs) · `full-set.js` and
`deep.js` (the Full set and its depth check) · `compare.js`
(diff two runs) · `check_diff.py` (check_stl on both exports) · `vs-base.sh`
(all of it against a git ref, in a throwaway worktree).

`check_stl.py` checks every solid, so its cost scales with tine count (40mm
cube ~1s; bigplate at dense ~200s). check_diff runs cases in parallel, one
process each, with a per-case limit; a case that overruns is listed as **NOT
checked** — never counted as a pass.

**Memory:** each check loads the whole part into trimesh, so the pass runs 3 at
a time (`CHECK_WORKERS`) and **skips bigplate + both voron parts by default** —
8 parallel checks on those got the machine OOM-killed. The sweep itself still
covers them. `CHECK_BIG=1` includes them; only do that on its own, not while
you're working.
