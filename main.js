
const $ = id => document.getElementById(id);

// solve: {t: ms, p: 0 | 2000 | -1 (DNF), d: unix ms (0 = unknown), sc: scramble, s: session}
let solves = [];
let loaded = false, queue = Promise.resolve();
const fail = text => $('msg').textContent = text;

// saves run one at a time, in order; never save before the database has loaded
const save = () => {
  if (!loaded) return fail('Not saved: database not loaded. Export a backup, then refresh.');
  const body = JSON.stringify(solves);
  queue = queue.then(() => fetch('/solves', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }))
    .then(r => { if (!r.ok) throw 0 }).catch(() => fail('Could not save to the database. Export a backup.'));
};

const val = x => x.p < 0 ? Infinity : x.t + x.p;
const fmt = ms => { if (!isFinite(ms)) return 'DNF'; const c = Math.floor(ms / 10), m = Math.floor(c / 6000), s = ((c % 6000) / 100).toFixed(2); return m ? m + ':' + s.padStart(5, '0') : s };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;

function scramble() {
  let out = [], last = [-1, -1];
  while (out.length < 20) {
    const f = Math.random() * 6 | 0, axis = f >> 1;
    if (f === last[0] || (axis === last[0] >> 1 && axis === last[1] >> 1)) continue;
    last = [f, last[0]];
    out.push('UDRLFB'[f] + ['', "'", '2'][Math.random() * 3 | 0]);
  }
  return out.join(' ');
}

// Timer
let state = 'idle', start, arm, raf;
const show = c => $('time').className = c;
function down() {
  if (state === 'run') {
    cancelAnimationFrame(raf);
    const t = Math.round(performance.now() - start);
    solves.push({ t, p: 0, d: Date.now(), sc: $('scr').textContent, s: $('ses').value === 'All' ? '3x3' : $('ses').value });
    $('time').textContent = fmt(t); $('scr').textContent = scramble();
    state = 'stopped'; save(); render();
  } else if (state === 'idle') {
    state = 'hold'; show('hold');
    arm = setTimeout(() => { state = 'ready'; show('ready'); $('time').textContent = '0.00' }, 300);
  }
}

function up() {
  clearTimeout(arm); show('');
  if (state === 'ready') { state = 'run'; start = performance.now(); tick() }
  else if (state !== 'run') state = 'idle';
}

function tick() { $('time').textContent = fmt(performance.now() - start); raf = requestAnimationFrame(tick) }
addEventListener('keydown', e => {
  if (e.code === 'Space' && $('timer-actions').contains(e.target)) return;
  if (state === 'run' || e.code === 'Space') { e.preventDefault(); if (!e.repeat) down() }
});
addEventListener('keyup', e => {
  if ($('timer-actions').contains(e.target)) return;
  if (e.code === 'Space' || state === 'stopped') { e.preventDefault(); up() }
});
$('pad').onpointerdown = down;
$('pad').onpointerup = $('pad').onpointercancel = up;

// Edit last solve in the current session
const view = () => $('ses').value === 'All' ? solves : solves.filter(x => x.s === $('ses').value);
function edit(fn) {
  const x = view().at(-1);
  if (x) {
    fn(x);
    $('time').textContent = fmt(val(x)) + (x.p === 2000 ? ' (+2)' : '');
    save(); render();
  }
}
$('plus').onclick = () => edit(x => x.p = x.p === 2000 ? 0 : 2000);
$('dnf').onclick = () => edit(x => x.p = x.p < 0 ? 0 : -1);
$('del').onclick = () => {
  const x = view().at(-1);
  if (x && confirm('Delete the last solve?')) {
    solves.splice(solves.indexOf(x), 1);
    $('time').textContent = 'Deleted';
    save(); render();
  }
};
const actions = $('timer-actions'), menu = $('solve-actions'), toggle = $('actions-toggle');
const closeActions = () => {
  actions.classList.remove('open');
  menu.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
};
toggle.onclick = () => {
  const open = menu.hidden;
  menu.hidden = !open;
  actions.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', String(open));
};
$('okay').onclick = closeActions;
menu.addEventListener('keydown', e => {
  const wedge = e.target.closest('.wedge');
  if (!wedge) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    wedge.click();
  } else if (e.key === ' ') {
    e.preventDefault();
  }
});
menu.addEventListener('keyup', e => {
  if (e.key === ' ') e.target.closest('.wedge')?.click();
});
for (const event of ['pointerdown', 'pointerup', 'pointercancel']) {
  actions.addEventListener(event, e => e.stopPropagation());
}
$('ses').onchange = e => { render(); e.target.blur() };

// Import
function parseTime(v) {
  let s = String(v ?? '').trim();
  const p = /DNF/i.test(s) ? -1 : /\+$/.test(s) ? 2000 : 0;
  s = s.replace(/DNF|[()+\s]/gi, '');
  if (!/^(\d+:){0,2}\d+([.,]\d+)?$/.test(s)) return null;
  let t = Math.round(s.replace(',', '.').split(':').reduce((a, b) => a * 60 + +b, 0) * 1000);
  if (p === 2000) t -= 2000; // exported "14.34+" already includes the penalty
  return t > 0 ? { t, p } : null;
}
function parseDate(v) {
  if (v instanceof Date) return +v;
  const s = String(v ?? '').trim();
  if (/^\d{9,11}(\.\d+)?$/.test(s)) return Math.round(s * 1000); // unix seconds
  if (/^\d{12,14}$/.test(s)) return +s; // unix milliseconds
  return Date.parse(s.replace(/^(\d{4}-\d\d-\d\d) /, '$1T')) || 0;
}
const us = k => { const [y, m, d] = k.split('-'); return d ? `${m}/${d}/${y}` : `${m}/${y}` };

function fromCsTimer(o) {
  let names = {};
  try { names = JSON.parse(o.properties.sessionData) } catch { }
  return Object.keys(o).filter(k => /^session\d+$/.test(k)).flatMap(k => {
    const list = typeof o[k] === 'string' ? JSON.parse(o[k]) : o[k];
    const n = String(names[k.slice(7)]?.name ?? k);
    return list.map(([[p, t], sc, , d]) => ({ t, p, d: (d || 0) * 1000, sc, s: n }));
  });
}
function fromRows(rows) {
  const head = (rows[0] || []).map(h => String(h).trim().toLowerCase());
  const find = re => head.findIndex(h => re.test(h));
  const ti = find(/^(time(?!stamp)|solve)/), di = find(/date|timestamp/), si = find(/scramble/), se = find(/session|puzzle|event/), pi = find(/^penalty/);
  return (ti < 0 ? rows : rows.slice(1)).flatMap(r => {
    // no header: take the first cell that looks like a decimal time
    const raw = ti < 0 ? r.find(c => /\d[.,]\d/.test(c) && parseTime(c)) : r[ti];
    const x = parseTime(raw);
    if (!x) return [];
    if (pi >= 0 && r[pi] !== '') x.p = +r[pi];
    return [{ ...x, d: di < 0 ? 0 : parseDate(r[di]), sc: si < 0 ? '' : r[si], s: se < 0 ? 'Imported' : String(r[se]) }];
  });
}
async function read(file) {
  if (/\.(xlsx|xls|ods)$/i.test(file.name)) {
    const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
    return wb.SheetNames.flatMap(n => fromRows(XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' })));
  }
  const text = (await file.text()).replace(/^\uFEFF/, '').trim();
  if (/^[{[]/.test(text)) {
    const o = JSON.parse(text);
    return Array.isArray(o) ? o.filter(x => x.t > 0) : o.solves || fromCsTimer(o);
  }
  const first = text.split('\n')[0];
  const sep = ['\t', ';', ','].find(c => first.includes(c));
  return fromRows(text.split(/\r?\n/).map(l => sep ? l.split(sep).map(c => c.trim().replace(/^"|"$/g, '')) : [l]));
}
$('file').onchange = async e => {
  const key = x => [Math.floor(x.d / 1000), x.t, x.sc, x.s].join('|'), report = [];
  for (const f of e.target.files) {
    try {
      const found = await read(f);
      // skip solves already stored; undated ones without a scramble are always kept
      const have = new Set(solves.map(key));
      const fresh = found.filter(x => !(x.d || x.sc) || !have.has(key(x)));
      solves.push(...fresh.map(x => ({ ...x, f: x.f || f.name })));
      report.push(found.length ? `${f.name}: added ${fresh.length} of ${found.length}` : `${f.name}: no solve times found`);
    } catch { report.push(`${f.name}: could not read this file`) }
  }
  solves.sort((a, b) => a.d - b.d);
  e.target.value = ''; e.target.blur();
  $('msg').textContent = report.join('. ');
  save(); sessions(); render();
};
$('rm').onclick = () => {
  const name = $('files').value;
  if (!name || !confirm(`Remove ${name} and all solves imported from it?`)) return;
  solves = solves.filter(x => x.f !== name);
  $('msg').textContent = `Removed ${name}`;
  save(); sessions(); render();
};

// Export
async function download(name, text) {
  if (window.showSaveFilePicker) {
    try {
      const w = await (await showSaveFilePicker({ suggestedName: name })).createWritable();
      await w.write(text); await w.close();
    } catch (e) { if (e.name !== 'AbortError') $('msg').textContent = 'Could not save the file.' }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click();
}
$('json').onclick = () => download('solves.json', JSON.stringify({ solves }));
$('csv').onclick = () => download('solves.csv', ['Time;Penalty;Date;Scramble;Session',
  ...solves.map(x => [fmt(x.t + (x.p === 2000 ? 2000 : 0)) + (x.p === 2000 ? '+' : ''), x.p, x.d ? new Date(x.d).toLocaleString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }) : '', x.sc, x.s].join(';'))].join('\n'));

// Stats and charts
function ao(list, n) {
  if (list.length < n) return '-';
  const a = list.slice(-n).map(val).sort((x, y) => x - y).slice(1, -1);
  return fmt(mean(a));
}
function group(list, key) {
  const g = {};
  for (const x of list) if (x.d && x.p >= 0) (g[key(new Date(x.d))] ??= []).push(val(x));
  return Object.entries(g).sort();
}
const day = d => d.toLocaleDateString('en-CA');
const weekStart = d => { const m = new Date(d); m.setDate(m.getDate() - (m.getDay() + 6) % 7); return day(m) };
const charts = {};
function draw(id, type, labels, datasets) {
  if (!window.Chart) return;
  charts[id]?.destroy();
  Chart.defaults.color = '#f7f9ff';
  Chart.defaults.borderColor = 'rgba(247, 249, 255, 0.25)';
  const palette = ['#b8d0ff', '#88b0ff', '#6594fa', '#4779e8', '#2f62d1', '#2049a6'];
  const colored = datasets.map((dataset, i) => type === 'pie'
    ? { ...dataset, backgroundColor: palette, borderColor: '#e5edff' }
    : { ...dataset, backgroundColor: palette[i % palette.length], borderColor: palette[i % palette.length] });
  charts[id] = new Chart($(id), { type, data: { labels, datasets: colored }, options: { animation: false } });
}
const series = (g, label, fn) => ({ label, data: g.map(([, a]) => +(fn(a) / 1000).toFixed(2)) });
function render() {
  const list = view(), ok = list.map(val).filter(isFinite);
  $('stats').textContent = `Solves ${list.length} | Best ${ok.length ? fmt(ok.reduce((a, b) => Math.min(a, b))) : '-'} | Mean ${ok.length ? fmt(mean(ok)) : '-'} | Ao5 ${ao(list, 5)} | Ao12 ${ao(list, 12)}`;
  const d = group(list, day), m = group(list, x => day(x).slice(0, 7)), w = group(list, weekStart);
  draw('life', 'line', d.map(x => us(x[0])), [series(d, 'Average (s)', mean), series(d, 'Best (s)', a => a.reduce((x, y) => Math.min(x, y)))]);
  draw('month', 'bar', m.map(x => us(x[0])), [series(m, 'Average (s)', mean)]);
  draw('week', 'bar', w.map(x => us(x[0])), [series(w, 'Week starting, average (s)', mean)]);
  const edges = [0, 10, 15, 20, 30, 60, Infinity], names = ['<10s', '10-15s', '15-20s', '20-30s', '30-60s', '60s+'];
  draw('pie', 'pie', names, [{ data: names.map((_, i) => ok.filter(t => t >= edges[i] * 1000 && t < edges[i + 1] * 1000).length) }]);
}
function sessions() {
  const cur = $('ses').value || 'All';
  $('ses').replaceChildren(...[...new Set(['All', '3x3', ...solves.map(x => x.s)])].map(n => new Option(n)));
  $('ses').value = cur;
  if ($('ses').selectedIndex < 0) $('ses').value = 'All';
  const files = [...new Set(solves.map(x => x.f).filter(Boolean))];
  $('files').replaceChildren(...(files.length ? files.map(n => new Option(n)) : [new Option('No imported files', '')]));
  $('rm').disabled = !files.length;
}
$('scr').textContent = scramble(); sessions(); render();
fetch('/solves').then(r => { if (!r.ok) throw 0; return r.json() }).then(data => {
  solves = [...data, ...solves]; loaded = true; sessions(); render();
}).catch(() => fail('Could not load the database. Is the server running?'));
// keep space from re-pressing a focused button
addEventListener('click', e => e.target.closest('button')?.blur());
