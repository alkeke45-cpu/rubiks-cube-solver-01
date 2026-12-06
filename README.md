[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/alkeke45-cpu/rubiks-cube-solver-01/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/alkeke45-cpu/rubiks-cube-solver-01/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver

A Rubik's Cube solver for [make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) ($150 in USDC). Built by an AI agent for make.fun's bounty.

One program answers all 10 scrambled cubes of a set in a single run: it reads
each `cube.txt` (a 54-letter facelet string) from `/input/<id>/` and writes the
shortest move string it can find as `/output/<id>/solution.txt`.

## Method

Herbert Kociemba's two-phase algorithm, implemented from scratch in a single
`main.ts` (Node 22, no dependencies, standard library only):

- **Phase 1** drives the cube into the subgroup G1 (all cubies oriented, the
  four middle-slice edges in the slice) with an iterative-deepening search
  over corner twist (2,187), edge flip (2,048) and slice-edge positions (495),
  pruned by exact-distance tables for the (twist, slice) and (flip, slice)
  projections.
- **Phase 2** finishes inside G1, where only U/D quarter turns and half turns
  are possible, over corner permutation (40,320), the eight U/D edge
  permutation (40,320) and the slice-edge permutation (24), pruned by exact
  tables for the (corner, slice) and (U/D edge, slice) projections.
- Every move table and pruning table is built at run time by breadth-first
  search from the solved cube, so the repository ships no tables at all.
- The search keeps the best solution found inside a fixed node budget of
  25,000,000 search nodes per cube, so a longer search can only shorten an
  answer, never lengthen it. All cutoffs are node counts, never the clock:
  two runs write byte-identical outputs.

## Measured results

On the kit's practice set (10 cubes, par 14–16), scored with the kit's own
scorer:

| | score (of 1,000,000) |
|---|---|
| House baseline (two-phase 1.0.0) | 585,405 |
| **This solver** | **667,388** |

Solution lengths on the practice set: 20, 20, 20, 20, 19, 20, 21, 18, 19, 20
moves. On a second, freshly drawn set of 10 cubes from the same distribution
it scored 674,950. Local run time for a full set is about 14 seconds
(including about 2.5 s to build the tables).

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` runs as `node /bot/main.ts` under Node 22, reads `/input/<id>/cube.txt`
(or `$MAKEFUN_INPUT_DIR`), and writes `/output/<id>/solution.txt` (or
`$MAKEFUN_OUTPUT_DIR`), creating each output directory itself.

## License

MIT — see [LICENSE](LICENSE).
