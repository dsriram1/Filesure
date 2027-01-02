// Pure data rules: raw JSON in, clean story out. No page code here.
const TO_LAKH = { rupees: 1e-5, lakhs: 1, crores: 100 };
const FACTOR_UNIT = { 100: 'crores', 0.01: 'lakhs', 1e5: 'crores', 1e-5: 'rupees' };

function parseDateDetailed(s) {
  if (typeof s !== 'string') return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/), y, mo, d, nonStandard = false;
  if (m) [, y, mo, d] = m;
  else if ((m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/))) { [, d, mo, y] = m; nonStandard = true; }
  else return null;
  const iso = `${y}-${mo}-${d}`, t = new Date(iso + 'T00:00:00Z');
  return !isNaN(t) && t.toISOString().startsWith(iso) ? { iso, nonStandard } : null;
}

export function parseDate(s) {
  return parseDateDetailed(s)?.iso ?? null;
}

// "2025-26" is valid, "2025-99" is not.
function fyStart(s) {
  const m = typeof s === 'string' && s.match(/^(\d{4})-(\d{2})$/);
  return m && Number(m[2]) === (Number(m[1]) + 1) % 100 ? Number(m[1]) : null;
}
export const fyLabel = y => `${y}-${String(y + 1).slice(2)}`;

// Money is in lakh. Below 1 crore show lakh, otherwise crore.
export function money(l) {
  const a = Math.abs(l), crore = a >= 99.995;
  return `${l < 0 ? '−' : ''}₹${+(crore ? a / 100 : a).toFixed(2)} ${crore ? 'crore' : 'lakh'}`;
}
export const outcome = p => `${p < 0 ? 'loss' : 'profit'} of ${money(Math.abs(p))}`;

// Very long files: screens show only this many years or warnings.
export const LIMIT = 30;

// Keeps the warnings for the latest years, in their original order.
export function capWarnings(flags) {
  if (flags.length <= LIMIT) return flags;
  const keep = new Set([...flags].sort((a, b) => (b.year ?? -1) - (a.year ?? -1)).slice(0, LIMIT));
  return flags.filter(f => keep.has(f));
}

// Anything missing or of the wrong type becomes null and is left out of the sentence.
const text = v => typeof v === 'string' && v.trim() ? v.trim() : null;
const count = v => Number.isInteger(v) && v >= 0 ? v : null;
const rupees = v => Number.isFinite(v) && v >= 0 ? money(v / 1e5) : null;
const normKey = v => text(v)?.toLowerCase() ?? null;

function appendNote(existing, next) {
  return existing ? `${existing}; ${next.charAt(0).toLowerCase()}${next.slice(1)}` : next;
}

function inferUnit(rawUnit, factor) {
  const u = text(rawUnit)?.toLowerCase();
  if (u === 'lakhs' && factor === 100) return 'crores';
  if (u === 'lakhs' && factor === 1e-5) return 'rupees';
  if (u === 'crores' && factor === 0.01) return 'lakhs';
  if (u === 'rupees' && factor === 1e5) return 'lakhs';
  return FACTOR_UNIT[factor] ?? null;
}

export function describe(f) {
  const amount = rupees(f.amount_inr), lender = text(f.lender), name = text(f.name) ?? 'name not stated';
  const year = fyStart(f.financial_year) === null ? null : f.financial_year;
  switch (f.form) {
    case 'Incorporation': {
      const names = Array.isArray(f.directors) ? f.directors.map(text).filter(Boolean) : [];
      const capital = rupees(f.capital_inr);
      return `Company set up${capital ? ` with ${capital} capital` : ''}. Directors: ${names.join(', ') || 'not stated'}`;
    }
    case 'Share allotment': {
      const n = count(f.shares), raised = rupees(f.raised_inr);
      return `Issued ${n === null ? '' : `${n.toLocaleString('en-IN')} `}shares${raised ? `, raising ${raised}` : ''}`;
    }
    case 'Loan registered': return `Loan${amount ? ` of ${amount}` : ''}${lender ? ` from ${lender}` : ''} registered`;
    case 'Loan repaid': return `Loan${amount ? ` of ${amount}` : ''}${lender ? ` to ${lender}` : ''} repaid`;
    case 'Director joined': return `New director: ${name}`;
    case 'Director left': return `Director left: ${name}`;
    case 'Accounts': return `Accounts${year ? ` for ${year}` : ''} filed`;
    case 'Annual return': {
      const n = count(f.shareholders);
      return `Annual return${year ? ` for ${year}` : ''} filed${n === null ? '' : ` (shareholders: ${n})`}`;
    }
    default: return f.form;
  }
}

// Tracks directors from Incorporation, Director joined, and Director left in chronological order.
function trackDirectors(filings) {
  const current = new Map();
  const former = new Map();
  let seenDirectorEvent = false;
  for (const f of filings) {
    if (f.form === 'Incorporation' && Array.isArray(f.directors)) {
      for (const d of f.directors) {
        const name = text(d);
        if (name) { current.set(name.toLowerCase(), name); seenDirectorEvent = true; }
      }
    } else if (f.form === 'Director joined') {
      const name = text(f.name);
      if (name) {
        const key = name.toLowerCase();
        former.delete(key);
        current.set(key, name);
        seenDirectorEvent = true;
      }
    } else if (f.form === 'Director left') {
      const name = text(f.name);
      if (name) {
        const key = name.toLowerCase();
        current.delete(key);
        former.set(key, name);
        seenDirectorEvent = true;
      }
    }
  }
  return seenDirectorEvent
    ? { current: [...current.values()], former: [...former.values()] }
    : { current: [], former: [] };
}

// Compares each annual return with the previous one we have.
function shareholderChanges(filings) {
  const byYear = new Map();
  for (const f of filings) {
    const y = fyStart(f.financial_year), n = count(f.shareholders);
    if (f.form === 'Annual return' && y !== null && n !== null) byYear.set(y, n);
  }
  const list = [...byYear].sort((a, b) => a[0] - b[0]);
  return list.slice(1).flatMap(([year, to], i) => {
    const [fromYear, from] = list[i];
    return from === to ? [] : [{ year, to, fromYear, from,
      text: `Annual returns show shareholders went from ${from} (${fyLabel(fromYear)}) to ${to} (${fyLabel(year)}).` }];
  });
}

export function analyse(data, today = new Date()) {
  if (!data || !Array.isArray(data.filings)) throw new Error('This file has no "filings" list.');
  if (!data.filings.length) throw new Error('The filings list is empty.');
  const flags = [], seen = new Map(), clean = [];
  const flag = (title, detail, ids = [], extra = {}) => flags.push({ title, detail, ids, ...extra });
  // [2018, 2019, 2020, 2023] -> "2018-19 to 2020-21, 2023-24"
  const ranges = ys => {
    const all = ys.reduce((r, y) => (r.at(-1)?.[1] === y - 1 ? r.at(-1)[1] = y : r.push([y, y]), r), []);
    const earlier = all.slice(0, -LIMIT).reduce((n, [a, b]) => n + b - a + 1, 0);
    const shown = all.slice(-LIMIT).map(([a, b]) => a === b ? fyLabel(a) : `${fyLabel(a)} to ${fyLabel(b)}`).join(', ');
    return earlier ? `${earlier} earlier years and ${shown}` : shown;
  };

  const unreadable = [], repeats = [], badAccounts = [], nonIsoDates = [], negRevenue = [];
  data.filings.forEach((raw, i) => {
    const parsed = parseDateDetailed(raw?.filed);
    const form = text(raw?.form);
    if (!parsed || !form)
      return unreadable.push({ id: raw?.id ?? '?', n: i + 1 });
    if (parsed.nonStandard) nonIsoDates.push({ id: raw?.id ?? '?', raw: raw.filed, iso: parsed.iso });
    const f = { ...raw, form, filed: parsed.iso };
    const key = JSON.stringify(Object.keys(f).sort().map(k => [k, f[k]]));
    if (seen.has(key)) return repeats.push(f);
    seen.set(key, true);
    clean.push(f);
  });
  clean.sort((a, b) => a.filed.localeCompare(b.filed));

  const group = (list, one, many, detail) => {
    if (list.length) flag(list.length === 1 ? one : `${list.length} ${many}`, detail,
      [...new Set(list.map(x => x.id).filter(Boolean))].slice(0, 5));
  };
  group(unreadable, 'Entry left out', 'entries left out',
    `No readable form name or date. Entry numbers: ${unreadable.slice(0, 5).map(x => x.n).join(', ')}${unreadable.length > 5 ? ' and more' : ''}.`);
  group(nonIsoDates, 'Mixed date format standardised', 'dates in DD/MM/YYYY format',
    `Converted ${nonIsoDates.slice(0, 3).map(x => `"${x.raw}" to ${x.iso}`).join(', ')}${nonIsoDates.length > 3 ? ' and more' : ''} before sorting and matching.`);
  group(repeats, 'Same filing listed twice', 'repeated filings', 'Exact duplicate after standardising dates. Each is counted once.');

  const byId = new Map();
  for (const f of clean) if (f.id) byId.set(f.id, [...(byId.get(f.id) ?? []), f]);
  group([...byId.values()].filter(l => l.length > 1).map(l => l[0]),
    'Different filings share one ID', 'IDs are shared by different filings', 'All of these filings are kept. Check the original documents.');

  // Accounts: convert to lakhs; the latest filing for a year wins.
  const years = new Map();
  for (const f of clean.filter(f => f.form === 'Accounts')) {
    const rawUnit = text(f.unit);
    const y = fyStart(f.financial_year), k = TO_LAKH[rawUnit?.toLowerCase()];
    if (y === null || !k || !Number.isFinite(f.revenue) || !Number.isFinite(f.profit)) {
      badAccounts.push(f);
      continue;
    }
    if (f.revenue < 0) negRevenue.push(f);
    const row = {
      year: y,
      revenue: f.revenue * k,
      profit: f.profit * k,
      rawRevenue: f.revenue,
      rawProfit: f.profit,
      rawUnit: rawUnit.toLowerCase(),
      id: f.id,
      note: '',
    };
    const old = years.get(y);
    if (old) {
      row.note = 'Revised figures';
      flag(`${fyLabel(y)} accounts filed more than once`,
        `Used the latest: revenue ${money(row.revenue)}, ${outcome(row.profit)}. Earlier: revenue ${money(old.revenue)}, ${outcome(old.profit)}.`, [old.id, f.id], { year: y });
    }
    years.set(y, row);
  }
  group(badAccounts, 'Accounts left out', 'sets of accounts left out', 'The year, unit or figures could not be read.');
  group(negRevenue, 'Negative revenue reported', 'years with negative revenue', 'Check the original accounts to confirm whether this is a credit note or data entry error.');
  const rows = [...years.values()].sort((a, b) => a.year - b.year);

  // Unit mistakes: far from BOTH neighbours, and another unit brings it close.
  for (let i = 1; i < rows.length - 1; i++) {
    const r = rows[i], a = rows[i - 1].revenue, b = rows[i + 1].revenue;
    const off = n => n > 0 && r.revenue > 0 && Math.max(n / r.revenue, r.revenue / n) > 20;
    if (!off(a) || !off(b)) continue;
    const mid = Math.sqrt(a * b);
    const factor = [100, 0.01, 1e5, 1e-5].find(x => Math.max(r.revenue * x / mid, mid / (r.revenue * x)) < 3);
    if (!factor) continue;
    const wasRev = r.revenue, wasProf = r.profit;
    const likelyUnit = inferUnit(r.rawUnit, factor);
    r.revenue *= factor;
    r.profit *= factor;
    r.correctedFromUnit = r.rawUnit;
    r.correctedToUnit = likelyUnit;
    r.note = appendNote(r.note, 'Unit corrected');
    const unitHint = likelyUnit ? ` Figures look like "${likelyUnit}" mislabelled as "${r.rawUnit}".` : '';
    flag(`${fyLabel(r.year)} unit looks wrong`,
      `As filed ("${r.rawUnit}"): revenue ${money(wasRev)}, ${outcome(wasProf)} — far from the years around it.${unitHint} Shown as revenue ${money(r.revenue)}, ${outcome(r.profit)}. Please confirm with the original document.`,
      [r.id], { year: r.year, serious: true });
  }

  // An end year has one neighbour, which is too weak to correct on: warn only.
  const ends = rows.length === 2 ? [[0, 1]] : rows.length > 2 ? [[0, 1], [rows.length - 1, rows.length - 2]] : [];
  for (const [i, j] of ends) {
    const r = rows[i], n = rows[j];
    if (r.revenue > 0 && n.revenue > 0 && Math.max(r.revenue / n.revenue, n.revenue / r.revenue) > 20)
      flag(`${fyLabel(r.year)} revenue is far from ${fyLabel(n.year)}`,
        `${money(r.revenue)} against ${money(n.revenue)}. A unit may be wrong. The figures are shown as filed.`, [r.id, n.id], { year: r.year });
  }

  // Missing years.
  if (rows.length) {
    const first = rows[0].year, last = rows.at(-1).year;
    const gaps = [];
    for (let y = first + 1; y < last; y++) if (!years.has(y)) gaps.push(y);
    if (gaps.length) flag(`No accounts for ${ranges(gaps)}`, 'Left as a gap. Nothing is estimated.');
    // FY y ends 31 Mar y+1; accounts are normally due by about 30 Oct y+1.
    for (let y = last + 1; today > new Date(Date.UTC(y + 1, 10, 1)) && y < last + 4; y++)
      flag(`${fyLabel(y)} accounts not in this file`, 'They would normally be due by now. Check the register.');
    const returns = new Set(clean.filter(f => f.form === 'Annual return').map(f => fyStart(f.financial_year)));
    const missing = [];
    for (let y = first; y <= last; y++) if (!returns.has(y)) missing.push(y);
    if (missing.length) flag('Annual returns not in this data', `None for ${ranges(missing)}. This does not prove they were never filed.`);
  }

  // Loans match only when both sides state the lender and amount (case/space-insensitive on lender).
  const complete = f => normKey(f.lender) !== null && Number.isFinite(f.amount_inr);
  const loans = clean.filter(f => f.form === 'Loan registered');
  for (const p of clean.filter(f => f.form === 'Loan repaid')) {
    const same = complete(p)
      ? loans.filter(l => complete(l) && normKey(l.lender) === normKey(p.lender) && l.amount_inr === p.amount_inr)
      : [];
    if (same.some(l => l.filed <= p.filed)) continue;
    if (same.length)
      flag('Loan repaid before it was registered',
        `Repayment (${p.filed}) is dated earlier than registration (${same.map(l => l.filed).join(', ')}). One date may be wrong, or an earlier loan is missing. Dates are shown as filed.`,
        [p.id, ...same.map(l => l.id)], { serious: true, dates: true });
    else if (!complete(p) || loans.some(l => !complete(l)))
      flag('Loan repayment cannot be matched', 'The lender or amount is not stated, so it cannot be matched to a loan.', [p.id], { serious: true });
    else
      flag('No matching loan in this file', 'A repayment is filed, but no loan with the same lender and amount is here.', [p.id], { serious: true });
  }

  flags.sort((a, b) => Number(!!b.serious) - Number(!!a.serious));

  const directors = trackDirectors(clean);
  const inc = clean.find(f => f.form === 'Incorporation');
  const latest = rows.at(-1) ?? null;
  const snapshot = {
    foundedDate: inc?.filed ?? null,
    capitalInr: Number.isFinite(inc?.capital_inr) && inc.capital_inr >= 0 ? inc.capital_inr : null,
    latestYear: latest ? fyLabel(latest.year) : null,
    latestRevenue: latest?.revenue ?? null,
    latestProfit: latest?.profit ?? null,
    latestMarginPct: latest && latest.revenue > 0 ? (latest.profit / latest.revenue) * 100 : null,
    totalFilingsRaw: data.filings.length,
    totalFilingsClean: clean.length,
    duplicatesRemoved: repeats.length,
    datesNormalised: nonIsoDates.length,
    seriousCount: flags.filter(f => f.serious).length,
    otherCount: flags.filter(f => !f.serious).length,
  };

  return {
    company: text(data.company) ?? 'Company name not stated',
    note: text(data.note),
    changes: shareholderChanges(clean),
    directors,
    snapshot,
    rows,
    events: clean,
    flags,
  };
}

export function summarise({ rows }) {
  if (!rows.length) return ['There are no readable accounts, so growth cannot be shown.'];
  const a = rows[0], z = rows.at(-1), loss = z.profit < 0;
  const verb = z.revenue > a.revenue ? 'Grew' : z.revenue < a.revenue ? 'Fell' : 'Stayed level';
  const growth = rows.length > 1
    ? `${verb} from ${money(a.revenue)} in revenue (${fyLabel(a.year)}) to ${money(z.revenue)} (${fyLabel(z.year)}).`
    : `Revenue was ${money(z.revenue)} in ${fyLabel(z.year)}.`;
  const earlier = rows.slice(0, -1).filter(r => r.profit < 0).map(r => fyLabel(r.year));
  const latest = `Made a ${outcome(z.profit)} in ${fyLabel(z.year)}.`;
  const history = earlier.length ? [`${loss ? 'Also made losses' : 'Earlier losses'} in ${earlier.length > 5
    ? `${earlier.length} years, most recently ${earlier.slice(-2).join(' and ')}` : earlier.join(' and ')}.`] : [];
  return [growth, latest, ...history];
}

// Indian financial year (April to March) the filing is about, or was filed in.
const yearOf = e => fyStart(e.financial_year)
  ?? Number(e.filed.slice(0, 4)) - (Number(e.filed.slice(5, 7)) < 4 ? 1 : 0);

export function groupByYear(events) {
  const years = new Map();
  for (const e of events) years.set(yearOf(e), [...(years.get(yearOf(e)) ?? []), e]);
  return [...years].sort((a, b) => a[0] - b[0]);
}
