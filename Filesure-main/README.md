# Company story

Turns a company's filings (JSON) into a one-page story with data-quality checks. No build step, zero runtime dependencies.

- Run locally: `python -m http.server 8000` (or `python3 -m http.server 8000`), then open http://localhost:8000
- Test: `node --test`
- Architecture:
  - `logic.js` — pure data cleaning, unit/date normalisation, anomaly detection, director tracking, summary & year grouping (no DOM code).
  - `app.js` — safe DOM rendering (`textContent` only), responsive bars, drag-and-drop JSON upload, error & empty-state handling.
  - `style.css` — mobile-first editorial layout for phones and laptops.
  - `test.js` — automated checks covering the sample filings and edge cases (empty, wrong, duplicate, mixed formats, very long files).

## Hidden problems detected in `filings.json`
1. **Mixed money units** (`rupees`, `lakhs`, `crores`) converted to a single scale.
2. **Mixed date format** (`29/10/2019` on `S1081`) standardised to `YYYY-MM-DD` and flagged.
3. **Duplicate filing** (`S1081` listed twice, once with `DD/MM/YYYY` and once ISO) counted once.
4. **Revised accounts** (`2021-22`: `S1166` superseded by `S1171`) — latest filing kept, earlier figures shown in the warning.
5. **Unit error** (`2023-24`: `S1239` listed as `lakhs` instead of `crores`, ~100× off from neighbours) — corrected and flagged as serious for confirmation.
6. **Missing year** (`2020-21` gap, plus `2025-26` overdue) — left empty, never estimated.
7. **Impossible loan date** (`S1190` repaid `2019-06-30`, before `S1102` registered `2020-01-20`) — flagged as serious with dates shown as filed.
8. **Missing annual returns** (`2018-19` to `2021-22`, `2023-24` to `2024-25`) — noted without claiming they were never filed, and shareholder count jump (`2` → `5`) highlighted.

## Judgement calls
- A unit is corrected only when a year is over 20× away from **both** neighbours, and always flagged as serious.
- A first or last year over 20× from its neighbour is warned about, not changed.
- Impossible loan dates are flagged, not changed.
- Missing years stay empty.
- Capital letters in a unit are accepted. Serious warnings are listed first.
- Loans match only when lender and amount are both stated (case/whitespace-insensitive on lender).
- Current directors are derived chronologically from incorporation, join, and leave filings.
