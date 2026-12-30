# How the score is calculated

*Versione italiana: [scoring.it.md](scoring.it.md)*

The score goes from **0** (very much at risk) to **100** (no problems found).
The implementation is in `src/core/score.ts`: if the formula changes, this file must be updated too.

## Formula

```
score = max(0, round(100 − sum of penalties))
```

| Severity | Penalty |
|---|---|
| critical | 30 |
| high | 12 |
| medium | 4 |
| low | 1 |

Adjustments applied to each problem's penalty:

1. **Repeats.** The first occurrence of a rule counts in full, every further occurrence of the same rule counts **50%**. That way twenty log files do not weigh like twenty different problems.
2. **To verify.** Problems found by a heuristic (marked "to verify") count **50%**.
3. **Cap for criticals.** If there is at least one critical problem, the score cannot go above **40**, even if it is the only problem. A published secret is serious no matter how clean the rest is.

## Bands

| Score | Verdict |
|---|---|
| 80-100 | good |
| 50-79 | needs work |
| 0-49 | at risk |

## Examples

| Problems found | Calculation | Score |
|---|---|---|
| none | 100 | 100 |
| 1 low | 100 − 1 | 99 |
| 2 medium (same rule) | 100 − 4 − 2 | 94 |
| 1 high + 1 medium | 100 − 12 − 4 | 84 |
| 1 critical | 100 − 30 = 70, capped at 40 | 40 |
| 2 critical (different rules) + 1 high | 100 − 30 − 30 − 12 = 28 | 28 |

The score is an indicator for comparing scans over time, not a security certification.

A folder with no code gets no score: `score` is `null` in the JSON report and there is a `no-code` warning.
