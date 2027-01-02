import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyse, money, outcome, describe, summarise, groupByYear, capWarnings } from './logic.js';

const r = analyse(JSON.parse(readFileSync('filings.json')), new Date('2026-12-30'));

test('revenue in lakhs matches the hand-checked table', () => {
  assert.deepEqual(r.rows.map(x => +x.revenue.toFixed(1)),
    [18.4, 96.4, 214.7, 198.3, 412.9, 638, 891, 1124.6]);
});
test('known problems are flagged', () => {
  const t = r.flags.map(f => f.title).join('|');
  for (const s of ['twice', 'more than once', 'unit looks wrong', '2020-21', '2025-26', 'before it was', 'Annual returns'])
    assert.ok(t.includes(s), s);
});
test('empty input is rejected', () => {
  assert.throws(() => analyse({ filings: [] }), /empty/);
  assert.throws(() => analyse(null), /no "filings"/);
});

test('capitalised units are read and long gaps make one warning', () => {
  const acc = y => ({ id: `A${y}`, form: 'Accounts', filed: `${y + 1}-10-01`, financial_year: `${y}-${String(y + 1).slice(2)}`, unit: 'Lakhs', revenue: 5, profit: 1 });
  const x = analyse({ filings: [acc(1990), acc(2025)] }, new Date('2026-12-30'));
  assert.equal(x.rows.length, 2);
  assert.equal(x.flags.filter(f => f.title.startsWith('No accounts')).length, 1);
});

test('money switches to crore at 1 crore and keeps the minus sign', () => {
  assert.equal(money(99), '₹99 lakh');
  assert.equal(money(100), '₹1 crore');
  assert.equal(money(891), '₹8.91 crore');
  assert.equal(money(-22.6), '−₹22.6 lakh');
  assert.equal(outcome(-22.6), 'loss of ₹22.6 lakh');
});
test('shareholder change is reported between the returns we have', () => {
  assert.deepEqual(r.changes.map(c => [c.from, c.fromYear, c.to, c.year]), [[2, 2017, 5, 2022]]);
});
test('missing or wrong fields never print undefined', () => {
  const forms = ['Incorporation', 'Share allotment', 'Loan registered', 'Loan repaid', 'Director joined', 'Director left', 'Accounts', 'Annual return'];
  for (const bad of [undefined, null, {}, true]) for (const form of forms) {
    const f = { form, directors: bad, name: bad, lender: bad, amount_inr: bad, raised_inr: bad, shares: bad, shareholders: bad, financial_year: bad };
    assert.doesNotMatch(describe(f), /undefined|null|NaN|object|true/, form);
  }
});

const run = filings => analyse({ filings }, new Date('2026-12-30'));
const titles = filings => run(filings).flags.map(f => f.title).join('|');
const acc = (y, revenue, extra = {}) => ({ form: 'Accounts', filed: `${y + 1}-10-01`, financial_year: `${y}-${String(y + 1).slice(2)}`, unit: 'lakhs', revenue, profit: 1, ...extra });
const loan = (form, filed, extra = { lender: 'A', amount_inr: 5 }) => ({ form, filed, ...extra });

test('repayment with no loan, and with a later loan, are worded differently', () => {
  assert.match(titles([loan('Loan repaid', '2020-01-01')]), /No matching loan/);
  assert.match(titles([loan('Loan repaid', '2020-01-01'), loan('Loan registered', '2021-01-01')]), /before it was registered/);
});
test('loans with missing details are not matched', () => {
  assert.match(titles([loan('Loan registered', '2019-01-01', {}), loan('Loan repaid', '2020-01-01', {})]), /cannot be matched/);
});
test('shared IDs keep both filings', () => {
  const x = run([acc(2020, 10, { id: 'X' }), acc(2021, 12, { id: 'X' })]);
  assert.equal(x.events.length, 2);
  assert.match(x.flags.map(f => f.title).join(), /share one ID/);
});
test('end year far from its neighbour is warned, not changed', () => {
  const x = run([acc(2020, 900), acc(2021, 11)]);
  assert.deepEqual(x.rows.map(r => r.revenue), [900, 11]);
  assert.match(x.flags.map(f => f.title).join(), /far from/);
});
test('wrong financial year is unreadable', () => {
  assert.equal(run([acc(2025, 5, { financial_year: '2025-99' })]).rows.length, 0);
});
test('thousands of bad entries make one warning each kind', () => {
  const same = loan('Loan registered', '2020-01-01');
  const x = run([...Array(3000).fill(null), ...Array(3000).fill(same)]);
  assert.equal(x.flags.length, 2);
});
test('summary and year grouping', () => {
  assert.match(summarise(r)[0], /^Grew from ₹18.4 lakh/);
  assert.equal(summarise(r).length, 3);
  assert.deepEqual(groupByYear([{ filed: '2021-02-01' }, { filed: '2021-05-01' }]).map(x => x[0]), [2020, 2021]);
});

test('very long files are cut down, but the summary uses all years', () => {
  const x = run(Array.from({ length: 200 }, (_, i) => acc(1700 + i * 2, 10, { profit: i === 199 ? 1 : -1 })));
  assert.equal(x.rows.length, 200);
  assert.match(summarise(x).join(' '), /1700-01\).*199 years/);
  assert.ok(x.flags.every(f => (f.title + f.detail).length < 900));
  const many = Array.from({ length: 100 }, (_, year) => ({ year }));
  assert.deepEqual(capWarnings(many).map(f => f.year), many.slice(-30).map(f => f.year));
});

test('mixed date format DD/MM/YYYY is standardised and flagged', () => {
  const t = r.flags.map(f => f.title).join('|');
  assert.match(t, /Mixed date format/);
  assert.equal(r.snapshot.datesNormalised, 1);
  assert.equal(r.snapshot.duplicatesRemoved, 1);
});

test('incorporation capital is included and handles bad values safely', () => {
  assert.match(describe({ form: 'Incorporation', directors: ['A'], capital_inr: 100000 }), /₹1 lakh capital/);
  assert.doesNotMatch(describe({ form: 'Incorporation', capital_inr: -5 }), /capital/);
  assert.doesNotMatch(describe({ form: 'Incorporation', capital_inr: 'bad' }), /NaN|undefined|bad/);
});

test('current and former directors are tracked accurately', () => {
  assert.deepEqual(r.directors.current, ['Meera Joshi', 'Farah Khan']);
  assert.deepEqual(r.directors.former, ['Arvind Rao']);
  assert.equal(r.snapshot.foundedDate, '2016-07-11');
  assert.equal(r.snapshot.capitalInr, 100000);
});

test('revised accounts with a unit error preserve both notes', () => {
  const x = run([
    acc(2020, 600),
    acc(2021, 700, { id: 'R1', filed: '2022-10-01' }),
    acc(2021, 8.5, { id: 'R2', filed: '2022-12-01' }),
    acc(2022, 950),
  ]);
  const mid = x.rows.find(row => row.year === 2021);
  assert.equal(mid.revenue, 850);
  assert.match(mid.note, /Revised figures; unit corrected/);
  assert.match(x.flags.find(f => f.serious).detail, /crores.*lakhs/i);
});

test('negative revenue and whitespace-only form are flagged', () => {
  const x = run([
    acc(2020, -10),
    { id: 'W1', form: '   ', filed: '2021-01-01' },
  ]);
  const t = x.flags.map(f => f.title).join('|');
  assert.match(t, /Negative revenue/);
  assert.match(t, /Entry left out/);
});

test('loan lender matching ignores case and surrounding whitespace', () => {
  const x = run([
    loan('Loan registered', '2020-01-01', { lender: 'Sample Bank', amount_inr: 100 }),
    loan('Loan repaid', '2021-01-01', { lender: '  sample bank ', amount_inr: 100 }),
  ]);
  assert.equal(x.flags.filter(f => f.serious).length, 0);
});
