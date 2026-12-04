# Pi-Code Offline Evaluation Benchmark

- Generated At: `2026-12-04T11:42:40.529Z`
- Mode: `offline-deterministic`
- Tasks Evaluated: `5` multi-file TypeScript repositories (verified via real `tsc --noEmit` + behavioral assertions)

## Summary Comparison (Baseline vs Full Stack)

| Metric | Baseline (Raw Tool Loop) | Full Stack (Context Engine + Builder LSP Self-Heal) | Delta |
| --- | --- | --- | --- |
| Tasks Passed | 0 / 5 | 5 / 5 | +5 |
| Pass@1 Rate | 0% | 100% | +100.0% |
| Avg Verification Rounds | 1 | 1.6 | 0.60 |
| Avg Tokens / Task | 712 | 1260 | +548 |
| Avg Latency (ms) | 828 ms | 1973 ms | +1145 ms |

## Per-Task Breakdown

| Task ID | Category | Baseline Result | Baseline TS Errors | Full Stack Result | Full Stack Heal Rounds | Full Stack TS Errors | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `rule-branded-id` | `rules-context` | FAIL | 0 | PASS | 1 | 0 | orders.ts did not call createOrderId() |
| `multifile-signature-refactor` | `multi-file-lsp` | FAIL | 2 | PASS | 2 | 0 | 2 TypeScript error(s) |
| `strict-null-cache` | `strict-types` | FAIL | 1 | PASS | 2 | 0 | 1 TypeScript error(s) |
| `cross-module-event-schema` | `repo-index` | FAIL | 0 | PASS | 1 | 0 | Event v2 schema alignment incomplete |
| `tax-rounding-and-types` | `bugfix-verify` | FAIL | 1 | PASS | 2 | 0 | 1 TypeScript error(s) |

## Reproduction Command

```bash
npm run build:packages
npm run eval -- --write-doc
```
