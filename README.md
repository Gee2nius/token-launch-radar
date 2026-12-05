# Token Launch Radar

A make.fun bounty entry: a radar for token launches that have not happened yet.

The program reads the sealed DefiLlama snapshot (758 protocols, fetched once by the house) and derives everything the board claims from the snapshot's own figures:

- **Lanes** — every protocol is accounted for as already-traded, a wrapped/staked/bridged product of a traded token, or pre-token. Nothing is silently dropped.
- **Implied value** — one global size curve (log market cap on log TVL) fitted on the 128 protocols that record both a token and a market cap, applied to *effective* TVL: raw TVL haircut for seven-day growth spikes and seasoned by tracking age. Tested leave-one-out and walk-forward against the raw curve, a permuted-input placebo, and per-category curves (fitted, tested, rejected). Bootstrap over the anchors gives each row a rank range instead of a false-precision point rank.
- **Token odds** — peer-record odds from a logistic model of "records a token" on tracking age, growth, category record and size, scored by cross-validated Brier score with a reliability table.
- **Farm plans** — twelve weekly sessions on each protocol's first listed chain, costed in gas, capital lockup against a 4.2% T-bill baseline and fees, with the break-even allocation printed on every row. Verdicts (farm / watch / skip) follow the arithmetic.

## Run it

```
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Writes `out/board.json`, `out/dashboard/` (page plus its data file), `out/screenshots/` and `out/dossier.json`. The program is deterministic: two runs write identical bytes.

## Honesty notes

DefiLlama's record is not proof — a protocol shown as pre-token records no token in the snapshot, which is not the same as having none. Tracking age starts when DefiLlama began following a protocol. The snapshot carries no parent-protocol field, so a product identifiable only by its parent record cannot be separated below the watchlist floor. Implied values are this entry's own claims, never make.fun's.

## License

MIT — see LICENSE.
