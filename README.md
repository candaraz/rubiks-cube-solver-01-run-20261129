# Rubik's Cube Solver — two-phase (Kociemba)

An original two-phase Rubik's Cube solver in Node 22, written from the
Kociemba algorithm (not copied from any existing solver).

How it works: the cube is parsed from its 54 facelets into cubie
coordinates (corner twist, edge flip, slice position). Phase 1 searches
with combined twist/slice and flip/slice pruning tables for a sequence
that orients all cubies and puts the slice edges in place. Phase 2
searches the restricted move set (U/D turns plus half-turns of R/L/F/B)
with corner/slice and edge/slice pruning tables. All tables are built
from 3D geometry at startup. The search is deterministic — fixed
node budgets, no clock, no randomness, no network — so repeated runs
produce byte-identical output.

## Run

```
node main.ts
```

It reads `/input/<id>/cube.txt` for each instance `i001`–`i010` and
writes `/output/<id>/solution.txt` (space-separated moves, half-turn
metric). One run answers the whole set within the 60-second budget.
