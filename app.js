import { analyse, fyLabel, money, describe, summarise, groupByYear, capWarnings, LIMIT } from './logic.js';

const $ = id => document.getElementById(id);

// textContent only, so text inside an uploaded file can never run as code.
function el(tag, text = '', cls = '') {
  const node = Object.assign(document.createElement(tag), { className: cls });
  // Odd parts are financial years, kept on one line so "2024-25" never splits.
  node.append(...String(text).split(/(\d{4}-\d{2})/).map((part, i) =>
    i % 2 ? Object.assign(document.createElement('span'), { textContent: part, className: 'year' }) : part));
  return node;
}

const link = (text, href, cls = '') => Object.assign(el('a', text, cls), { href });
const box = (tag, cls, ...children) => { const node = el(tag, '', cls); node.append(...children); return node; };
const short = (s, n = 80) => String(s).length > n ? `${String(s).slice(0, n)}…` : String(s);
const day = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const isRoutine = e => e.form === 'Accounts' || e.form === 'Annual return';
const pct = (n, signed = false) => `${signed && n > 0 ? '+' : ''}${n.toFixed(Math.abs(n) >= 100 ? 0 : 1)}%`;

function renderSummary({ rows, flags, snapshot }) {
  const lines = summarise({ rows }).map(line => el('span', line));
  if (flags.length) {
    const label = snapshot.seriousCount
      ? `${snapshot.seriousCount} ${snapshot.seriousCount === 1 ? 'issue needs' : 'issues need'} attention · ${snapshot.otherCount} other ${snapshot.otherCount === 1 ? 'check' : 'checks'}`
      : `${snapshot.otherCount} data ${snapshot.otherCount === 1 ? 'check' : 'checks'} handled`;
    lines.push(link(label, snapshot.seriousCount ? '#attention' : '#warnings', snapshot.seriousCount ? 'alert-link' : 'check-link'));
  }
  $('summary').replaceChildren(...lines);
}

function kpiCard(label, value, sub = '', valueCls = '') {
  const nodes = [el('div', label, 'kpi-label'), el('div', value, `kpi-value${valueCls ? ` ${valueCls}` : ''}`)];
  if (sub) nodes.push(el('div', sub, 'kpi-sub'));
  return box('div', 'kpi-card', ...nodes);
}

function renderSnapshot({ snapshot, directors }) {
  const cards = [];
  if (snapshot.foundedDate) {
    const cap = snapshot.capitalInr !== null ? `Initial capital ${money(snapshot.capitalInr / 1e5)}` : '';
    cards.push(kpiCard('Incorporated', day(snapshot.foundedDate), cap));
  }
  if (snapshot.latestRevenue !== null) {
    cards.push(kpiCard('Latest Revenue', money(snapshot.latestRevenue), snapshot.latestYear ? `FY ${snapshot.latestYear}` : ''));
  }
  if (snapshot.latestProfit !== null) {
    const isLoss = snapshot.latestProfit < 0;
    const margin = snapshot.latestMarginPct !== null ? `${pct(snapshot.latestMarginPct)} margin` : '';
    const sub = [snapshot.latestYear ? `FY ${snapshot.latestYear}` : '', margin].filter(Boolean).join(' · ');
    cards.push(kpiCard(isLoss ? 'Latest Loss' : 'Latest Profit', money(Math.abs(snapshot.latestProfit)), sub, isLoss ? 'loss' : 'profit'));
  }
  if (directors.current.length || directors.former.length) {
    const shown = directors.current.slice(0, 4).map(n => short(n, 28)).join(', ') || 'None listed';
    const extra = directors.current.length > 4 ? ` (+${directors.current.length - 4} more)` : '';
    const former = directors.former.length ? `Former: ${directors.former.slice(0, 2).map(n => short(n, 24)).join(', ')}` : '';
    cards.push(kpiCard('Current Directors', `${shown}${extra}`, former, 'names'));
  }
  $('snapshot').replaceChildren(...cards);
  $('snapshot').hidden = !cards.length;
}

function bar(value, max, signed, hasLoss) {
  const split = signed && hasLoss;
  const fill = el('div', '', `bar${signed ? (value < 0 ? ' neg' : ' pos') : ''}`);
  const size = Math.min(100, Math.abs(value) / max * 100) / (split ? 2 : 1);
  fill.style.width = `${size}%`;
  if (split) fill.style.marginLeft = `${value < 0 ? 50 - size : 50}%`;
  return box('div', split ? 'track signed' : 'track', fill);
}

function metric(textLabel, metaText, metaCls, graphic, loss) {
  const labelWrap = box('div', 'metric-label', el('span', textLabel, loss ? 'loss' : ''));
  if (metaText) labelWrap.append(el('span', metaText, `metric-meta${metaCls ? ` ${metaCls}` : ''}`));
  return box('div', 'metric', labelWrap, graphic);
}

const chartRow = (label, ...body) => box('div', 'row', el('strong', label), box('div', 'row-body', ...body));
const hiddenLine = (n, what) => el('small', `${n} earlier ${what} not shown. The summary uses all the data.`, 'truncated-note');

function yearRow(r, prev, scale, flags, shown) {
  let revMeta = '', revMetaCls = '';
  if (prev && r.year - prev.year === 1 && prev.revenue > 0 && r.revenue >= 0) {
    const yoy = ((r.revenue - prev.revenue) / prev.revenue) * 100;
    revMeta = `${pct(yoy, true)} YoY`;
    revMetaCls = yoy >= 0 ? 'up' : 'down';
  }
  const marginMeta = r.revenue > 0 ? `${pct((r.profit / r.revenue) * 100)} margin` : '';

  const matchingFlags = flags
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.year === r.year && shown.has(f));

  const body = [
    metric(`Rev ${money(r.revenue)}`, revMeta, revMetaCls, bar(r.revenue, scale.revenue)),
    metric(`${r.profit < 0 ? 'Loss' : 'Profit'} ${money(Math.abs(r.profit))}`, marginMeta, '', bar(r.profit, scale.profit, true, scale.hasLoss), r.profit < 0),
  ];

  if (r.note || matchingFlags.length) {
    const noteWrap = box('div', 'row-note');
    if (r.note) noteWrap.append(el('span', r.note));
    matchingFlags.forEach(({ i }, idx) => {
      const label = matchingFlags.length > 1 ? `See why (${idx + 1})` : 'See why';
      noteWrap.append(link(label, `#flag-${i}`));
    });
    body.push(noteWrap);
  }

  return chartRow(fyLabel(r.year), ...body);
}

function renderChart({ rows: all, flags }) {
  if (!all.length) {
    $('chart').replaceChildren(el('p', 'No readable financial accounts in this file.', 'empty-state'));
    return;
  }
  const rows = all.slice(-LIMIT), shown = new Set(shownWarnings(flags));
  const scale = {
    revenue: Math.max(1, ...rows.map(r => Math.abs(r.revenue))),
    profit: Math.max(1, ...rows.map(r => Math.abs(r.profit))),
    hasLoss: rows.some(r => r.profit < 0),
  };
  const zero = scale.hasLoss
    ? box('small', 'zero', el('span', 'Loss ←'), el('span', '0'), el('span', '→ Profit'))
    : el('small', '0 → Profit');
  const axisRow = box('div', 'row axis-row', el('span', ''), metric('', '', '', zero, false));
  const nodes = [axisRow];
  if (all.length > LIMIT) nodes.unshift(hiddenLine(all.length - LIMIT, 'years'));
  rows.forEach((r, i) => {
    const prev = i ? rows[i - 1] : null;
    if (prev && r.year - prev.year > 1) {
      const from = prev.year + 1, to = r.year - 1;
      const years = from === to ? fyLabel(from) : `${fyLabel(from)} to ${fyLabel(to)}`;
      nodes.push(box('div', 'row gap-row', el('strong', years), el('small', 'No accounts in this file (left empty, not estimated)')));
    }
    nodes.push(yearRow(r, prev, scale, flags, shown));
  });
  $('chart').replaceChildren(...nodes);
}

// The number matches the flag's position, so "See why" links stay correct in either list.
function warning(f, i) {
  const idList = f.ids.filter(Boolean);
  const ids = idList.join(', ');
  const prefix = idList.length === 1 ? 'Filing' : 'Filings';
  const li = box('li', '', el('strong', f.title), el('div', f.detail), el('small', ids ? `${prefix} ${short(ids)}` : ''));
  li.id = `flag-${i}`;
  return li;
}

// Serious and other warnings are limited separately.
const shownWarnings = flags => [true, false].flatMap(serious => capWarnings(flags.filter(f => !!f.serious === serious)));

function renderWarnings({ flags }) {
  const shown = new Set(shownWarnings(flags));
  const items = flags.map((f, i) => ({ serious: f.serious, node: warning(f, i) }));
  const list = serious => {
    const group = items.filter(x => !!x.serious === serious);
    const nodes = group.filter(x => shown.has(flags[items.indexOf(x)])).map(x => x.node);
    if (group.length > nodes.length) nodes.push(el('li', `${group.length - nodes.length} more warnings not shown`));
    return nodes;
  };
  const serious = list(true), other = list(false);
  $('serious').replaceChildren(...serious);
  $('attention').hidden = !serious.length;
  $('flags').replaceChildren(...(flags.length ? other : [el('li', 'No problems found by our checks.')]));
  $('warnings').hidden = flags.length > 0 && !other.length;
  $('warnings-title').textContent = serious.length ? 'Other data checks & how we handled them' : 'Data checks & how we handled them';
}

function filingItem(e, suspect) {
  const li = box('li', '', short(describe(e), 200), el('small', `Filed ${day(e.filed)}`));
  if (suspect.has(e.id)) li.append(el('small', 'Check this date', 'flag-inline'));
  return li;
}

function timelineYear([year, list], changes, suspect) {
  const business = list.filter(e => !isRoutine(e)), routine = list.filter(isRoutine);
  const items = [];
  if (business.length || changes.some(c => c.year === year)) {
    items.push(box('ul', '', ...business.slice(0, 50).map(e => filingItem(e, suspect)),
      ...changes.filter(c => c.year === year).map(c => el('li', c.text, 'change'))));
  }
  if (routine.length) {
    const minor = box('ul', 'routine', ...routine.slice(0, 50).map(e => filingItem(e, suspect)));
    const hidden = Math.max(0, business.length - 50) + Math.max(0, routine.length - 50);
    if (hidden) minor.append(el('li', `${hidden} more not shown`));
    items.push(minor);
  } else if (business.length > 50) {
    items.push(box('ul', 'routine', el('li', `${business.length - 50} more not shown`)));
  }
  return box('div', 'timeline-year', el('h3', fyLabel(year)), ...items);
}

function renderTimeline({ events, flags, changes }) {
  if (!events.length) {
    $('timeline').replaceChildren(el('p', 'No readable filings to show in the timeline.', 'empty-state'));
    return;
  }
  const suspect = new Set(flags.filter(f => f.dates).flatMap(f => f.ids));
  const years = groupByYear(events);
  const nodes = years.slice(-LIMIT).map(group => timelineYear(group, changes, suspect));
  if (years.length > LIMIT) nodes.unshift(hiddenLine(years.length - LIMIT, 'years'));
  $('timeline').replaceChildren(...nodes);
}

function render(result) {
  document.title = `${short(result.company)} — FileSure`;
  $('name').textContent = short(result.company);
  $('name').title = result.company;
  for (const part of [renderSummary, renderSnapshot, renderChart, renderWarnings, renderTimeline]) part(result);
}

function showProblem(title, message, help = '') {
  $('name').textContent = title;
  $('summary').textContent = help;
  $('error').textContent = message;
  $('error').hidden = !message;
  $('story').hidden = true;
}

function load(text) {
  try {
    if (text === null) throw new Error('This file is over 2 MB. Choose a smaller one.');
    if (!text.trim()) throw new Error('This file is empty. Choose another file.');
    const result = analyse(JSON.parse(text));
    render(result);
    $('error').hidden = true;
    $('story').hidden = false;
    return result;
  } catch (e) {
    showProblem('We could not read that file', e instanceof SyntaxError ? 'This is not a valid JSON file. Choose another file.' : e.message);
  }
}

async function handleFile(file) {
  if (!file) return;
  $('sample').hidden = false;
  $('note').hidden = true;
  load(file.size > 2e6 ? null : await file.text());
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function loadSample() {
  $('sample').hidden = true;
  try {
    const response = await fetch('filings.json');
    if (!response.ok) throw new Error();
    const note = load(await response.text())?.note;
    $('note').textContent = note ?? '';
    $('note').hidden = !note;
  } catch {
    showProblem('The sample file did not load', '', 'Reload the page, or choose a file below.');
    $('sample').hidden = false;
  }
}

$('file').addEventListener('change', async e => {
  const file = e.target.files[0];
  await handleFile(file);
  e.target.value = '';
});

const dropzone = $('dropzone');
['dragenter', 'dragover'].forEach(evt =>
  dropzone.addEventListener(evt, e => { e.preventDefault(); dropzone.classList.add('dragging'); }));
['dragleave', 'drop'].forEach(evt =>
  dropzone.addEventListener(evt, e => { e.preventDefault(); dropzone.classList.remove('dragging'); }));
dropzone.addEventListener('drop', async e => {
  const file = e.dataTransfer?.files?.[0];
  await handleFile(file);
});

$('sample').addEventListener('click', loadSample);
loadSample();
