import './style.css';
import { Chart, registerables } from 'chart.js';
Chart.register(...registerables);

const BASE = import.meta.env.BASE_URL;
const LEVELS = { large: '대분류', mid: '중분류', small: '소분류' };
const GROUPS = {
  agri: ['농림광업', '--c-agri'], mfg: ['제조업', '--c-mfg'], util: ['전력·환경', '--c-util'],
  con: ['건설', '--c-con'], svc: ['서비스', '--c-svc'],
};
const groupOf = (p) => (p === 'A' || p === 'B') ? 'agri' : p.startsWith('C') ? 'mfg' : (p === 'D' || p === 'E') ? 'util' : p === 'F' ? 'con' : 'svc';
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const gcol = (g) => css(GROUPS[g][1]);
const fmt = (n, d = 1) => (n == null || isNaN(n)) ? '–' : Number(n).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });

const state = { tab: 'rank', level: 'large', metric: 'empMult', topN: 15, sort: 'empMult', q: '',
  tsMetric: 'empMult', tsSel: null, sim: { sector: null, amount: 1000, cmp: '' } };
const cache = {}; let TS = null; let charts = [];
const $ = (s) => document.querySelector(s);

async function load(level) {
  if (!cache[level]) {
    const d = await (await fetch(`${BASE}data/${level}.json`)).json();
    d.sectors = d.sectors.map((s, i) => ({ ...s, i, group: groupOf(s.parent), wageShare: s.empCoef ? s.wageCoef / s.empCoef : 0,
      persons: s.empCoef * s.output / 1000 }));
    d.valid = d.sectors.filter((s) => s.parent !== 'T');
    cache[level] = d;
  }
  return cache[level];
}
const mk = (canvas, cfg) => { const c = new Chart(canvas, cfg); charts.push(c); return c; };
const killCharts = () => { charts.forEach((c) => c.destroy()); charts = []; };
function baseOpts() {
  Chart.defaults.color = css('--mute'); Chart.defaults.borderColor = css('--line');
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
}
const legendHtml = () => `<div class="legend">${Object.entries(GROUPS).map(([k, [n]]) => `<span><i style="background:${gcol(k)}"></i>${n}</span>`).join('')}</div>`;

const METRICS = {
  empMult: ['취업유발계수', '명/10억원', 1], wageMult: ['고용유발계수(임금근로자)', '명/10억원', 1],
  empCoef: ['직접 취업계수', '명/10억원', 1], vaMult: ['부가가치유발계수', '', 3],
  impMult: ['수입유발계수', '', 3], wageShare: ['임금근로자 비중', '', 3],
};

/* ---------------- KPI ---------------- */
function renderKpis() {
  const S = TS.sectors; const sum = (k, y) => S.reduce((a, s) => a + (s[k][y] || 0), 0);
  const emp23 = sum('emp', 3), emp22 = sum('emp', 2), w23 = sum('wageEmp', 3);
  const t = TS.total;
  $('#kpis').innerHTML = [
    [fmt(t.empMult[3], 2) + '명', `취업유발계수 (전년 ${fmt(t.empMult[2], 2)})`],
    [fmt(t.wageMult[3], 2) + '명', `고용유발계수 (전년 ${fmt(t.wageMult[2], 2)})`],
    [fmt(emp23 / 10, 0) + '만명', `취업자(전일제 환산, 전년비 ${(emp23 / emp22 * 100 - 100).toFixed(1)}%)`],
    [fmt(w23 / emp23 * 100, 1) + '%', '임금근로자 비중'],
  ].map(([b, s]) => `<div class="kpi"><b>${b}</b><span>${s}</span></div>`).join('');
}

/* ---------------- 탭 정의 ---------------- */
const TABS = [['rank', '① 일자리 순위'], ['quality', '② 일자리의 질'], ['trend', '③ 변화 추이'], ['sim', '④ 시뮬레이터'], ['fd', '⑤ 수요 항목별']];
function renderTabs() {
  $('#tabs').innerHTML = TABS.map(([k, n]) => `<button role="tab" aria-selected="${state.tab === k}" data-k="${k}">${n}</button>`).join('');
  $('#tabs').onclick = (e) => { const k = e.target.dataset.k; if (k) { state.tab = k; render(); } };
}
function renderLevelBar() {
  const trend = state.tab === 'trend';
  $('#levelBar').innerHTML = trend ? `<span class="badge" style="margin:0">공식 발표 시계열은 대분류(2020~2023)만 제공</span>` :
    `<div class="seg">${Object.entries(LEVELS).map(([k, n]) => `<button class="${state.level === k ? 'on' : ''}" data-l="${k}">${n}</button>`).join('')}</div>` +
    (state.level !== 'large' ? `<span class="badge">중·소분류 취업계수는 상위 대분류 값을 적용한 추정치</span>` : '');
  $('#levelBar').onclick = (e) => { const l = e.target.dataset.l; if (l) { state.level = l; state.sim.sector = null; state.sim.cmp = ''; render(); } };
  $('#note').textContent = state.level !== 'large' && !trend
    ? '※ 중·소분류의 직접 취업계수는 공표되지 않아 해당 부문의 상위 대분류 취업계수를 적용했습니다. 따라서 같은 대분류 안의 차이는 공급망(생산유발계수)에서만 발생하며, 참고용 추정치입니다.'
    : '※ 대분류 취업·고용유발계수는 투입산출표 기준 계산값이며, 공식 발표값과 일부 통합 부문(농림수산품·광산품·건설 등)에서 소폭 차이가 있습니다.';
}

async function render() {
  killCharts(); baseOpts(); renderTabs(); renderLevelBar();
  const v = $('#view'); v.innerHTML = '<p style="color:var(--mute)">불러오는 중…</p>';
  const D = await load(state.level);
  ({ rank: viewRank, quality: viewQuality, trend: viewTrend, sim: viewSim, fd: viewFd })[state.tab](v, D);
}

/* ---------------- ① 순위 ---------------- */
function viewRank(v, D) {
  const m = state.metric; const [mn, unit, dg] = METRICS[m];
  const all = [...D.valid].sort((a, b) => b[m] - a[m]);
  const top = all.slice(0, state.topN);
  const ratio = all[0][m] / all[all.length - 1][m];
  v.innerHTML = `
  <div class="card">
    <h2>${LEVELS[state.level]} ${mn} 순위 <span class="badge" style="border-color:var(--line);color:var(--mute)">${unit}</span></h2>
    <p class="sub">${m === 'empMult' ? '막대 = 해당 산업 안에서 생기는 일자리(직접) + 다른 산업으로 번지는 일자리(간접)' : '지표를 바꿔 비교해 보세요.'}</p>
    <div class="controls">
      <label class="f">지표 <select id="m">${Object.entries(METRICS).map(([k, x]) => `<option value="${k}" ${k === m ? 'selected' : ''}>${x[0]}</option>`).join('')}</select></label>
      <label class="f">표시 <select id="n">${[15, 30, 50].map((n) => `<option value="${n}" ${n === state.topN ? 'selected' : ''}>상위 ${n}</option>`).join('')}</select></label>
    </div>
    ${m === 'empMult' ? '<div class="legend"><span><i style="background:var(--accent)"></i>직접(해당 산업)</span><span><i style="background:var(--accent2)"></i>간접(연관 산업)</span></div>' : legendHtml()}
    <div class="chartbox" style="height:${top.length * 24 + 60}px"><canvas id="c"></canvas></div>
    <div class="insight">1위 <b>${all[0].name}</b>(${fmt(all[0][m], dg)}), 2위 <b>${all[1].name}</b>, 3위 <b>${all[2].name}</b>. 1위와 최하위의 격차는 약 <b>${fmt(ratio, 1)}배</b>${m === 'empMult' ? ' — 같은 10억 원이라도 어디에 쓰이느냐에 따라 일자리 수가 크게 달라집니다.' : '.'}</div>
  </div>
  <div class="card"><h2>전체 부문 표</h2>
    <div class="controls"><input type="text" id="q" placeholder="부문 검색" value="${state.q}"></div>
    <div class="tscroll"><table id="tb"></table></div></div>`;
  const ds = m === 'empMult'
    ? [{ label: '직접', data: top.map((s) => s.empCoef), backgroundColor: css('--accent') },
       { label: '간접', data: top.map((s) => Math.max(0, s.empMult - s.empCoef)), backgroundColor: css('--accent2') }]
    : [{ label: mn, data: top.map((s) => s[m]), backgroundColor: top.map((s) => gcol(s.group)) }];
  mk($('#c'), { type: 'bar', data: { labels: top.map((s) => s.name), datasets: ds },
    options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false },
      tooltip: { callbacks: { footer: (it) => m === 'empMult' ? `합계 ${fmt(top[it[0].dataIndex].empMult, 2)}` : '' } } },
      scales: { x: { stacked: m === 'empMult', title: { display: true, text: unit || mn } }, y: { stacked: m === 'empMult', ticks: { autoSkip: false, font: { size: 11 } } } } } });
  $('#m').onchange = (e) => { state.metric = e.target.value; state.sort = state.metric; render(); };
  $('#n').onchange = (e) => { state.topN = +e.target.value; render(); };
  const draw = () => {
    const par = Object.fromEntries(cache.large ? cache.large.sectors.map((s) => [s.code, s.name]) : []);
    let rows = D.valid.filter((s) => !state.q || s.name.includes(state.q)).sort((a, b) => b[state.sort] - a[state.sort]);
    const rank = Object.fromEntries([...D.valid].sort((a, b) => b[state.sort] - a[state.sort]).map((s, i) => [s.code, i + 1]));
    const cols = [['empMult', '취업유발', 2], ['wageMult', '고용유발', 2], ['empCoef', '직접취업', 2], ['vaMult', '부가가치유발', 3], ['impMult', '수입유발', 3], ['wageShare', '임금근로자비중', 2]];
    $('#tb').innerHTML = `<thead><tr><th>#</th><th>부문</th><th>상위분류</th>${cols.map(([k, n]) => `<th data-s="${k}" class="${state.sort === k ? 'sorted' : ''}">${n}</th>`).join('')}<th data-s="output" class="${state.sort === 'output' ? 'sorted' : ''}">총산출(조원)</th></tr></thead><tbody>` +
      rows.map((s) => `<tr><td>${rank[s.code]}</td><td>${s.name}</td><td style="color:var(--mute)">${par[s.parent] || ''}</td>${cols.map(([k, , d]) => `<td>${fmt(s[k], d)}</td>`).join('')}<td>${fmt(s.output / 1e6, 1)}</td></tr>`).join('') + '</tbody>';
    $('#tb').querySelectorAll('th[data-s]').forEach((th) => th.onclick = () => { state.sort = th.dataset.s; draw(); });
  };
  draw();
  $('#q').oninput = (e) => { state.q = e.target.value; draw(); };
}

/* ---------------- ② 질 ---------------- */
function viewQuality(v, D) {
  const S = D.valid; const mean = (k) => S.reduce((a, s) => a + s[k], 0) / S.length;
  const mx = mean('empMult'), my = mean('vaMult');
  v.innerHTML = `<div class="card"><h2>일자리 수 vs 부가가치 — 어떤 산업이 둘 다 높을까?</h2>
    <p class="sub">가로 = 취업유발계수(일자리), 세로 = 부가가치유발계수, 원 크기 = 현재 취업자 수. 점선은 부문 단순평균.</p>
    ${legendHtml()}<div class="chartbox" style="height:520px"><canvas id="c"></canvas></div>
    <div id="ins"></div></div>`;
  const guide = { id: 'guide', afterDraw(ch) {
    const { ctx, chartArea: a, scales: { x, y } } = ch; ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = css('--mute'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x.getPixelForValue(mx), a.top); ctx.lineTo(x.getPixelForValue(mx), a.bottom);
    ctx.moveTo(a.left, y.getPixelForValue(my)); ctx.lineTo(a.right, y.getPixelForValue(my)); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = css('--mute'); ctx.font = '12px sans-serif';
    ctx.fillText('일자리↑ 부가가치↑', a.right - 110, a.top + 14); ctx.fillText('일자리↓ 부가가치↓', a.left + 6, a.bottom - 8); ctx.restore(); } };
  const rad = (s) => Math.min(26, 3 + Math.sqrt(s.persons) / 22);
  mk($('#c'), { type: 'bubble', plugins: [guide], data: { datasets: Object.entries(GROUPS).map(([g, [n]]) => ({ label: n,
      data: S.filter((s) => s.group === g).map((s) => ({ x: s.empMult, y: s.vaMult, r: rad(s), s })),
      backgroundColor: gcol(g) + 'aa', borderColor: gcol(g) })) },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: {
      label: (c) => { const s = c.raw.s; return [s.name, `취업유발 ${fmt(s.empMult, 2)} · 부가가치유발 ${fmt(s.vaMult, 3)}`, `취업자 약 ${fmt(s.persons / 1000, 0)}천명`]; } } } },
      scales: { x: { title: { display: true, text: '취업유발계수 (명/10억원)' } }, y: { title: { display: true, text: '부가가치유발계수' }, suggestedMin: 0.4 } } } });
  const both = S.filter((s) => s.empMult > mx && s.vaMult > my && s.persons > 30000).sort((a, b) => b.empMult - a.empMult).slice(0, 5);
  $('#ins').innerHTML = `<div class="insight">일자리와 부가가치가 모두 평균 이상이면서 취업자 3만 명 이상인 부문: <b>${both.map((s) => s.name).join(', ') || '없음'}</b>.</div>`;
}

/* ---------------- ③ 추이 ---------------- */
const TSM = { empMult: ['취업유발계수', 2], wageMult: ['고용유발계수', 2], empCoef: ['직접 취업계수', 2], wageCoef: ['직접 고용계수', 2],
  prodMult: ['생산유발계수', 3], vaMult: ['부가가치유발계수', 3], impMult: ['수입유발계수', 3], emp: ['취업자수(천명)', 0] };
function viewTrend(v) {
  const k = state.tsMetric; const [mn, dg] = TSM[k]; const S = TS.sectors.filter((s) => s[k] && s.code !== 'T');
  if (!state.tsSel) state.tsSel = [...S].sort((a, b) => b.empMult[3] - a.empMult[3]).slice(0, 5).map((s) => s.code);
  const rows = S.map((s) => ({ s, d: s[k][3] - s[k][0], p: s[k][0] ? (s[k][3] / s[k][0] - 1) * 100 : 0 })).sort((a, b) => a.d - b.d);
  v.innerHTML = `<div class="card"><h2>2020~2023 변화 <span class="badge" style="border-color:var(--line);color:var(--mute)">공식 대분류 시계열</span></h2>
    <div class="controls"><label class="f">지표 <select id="tm">${Object.entries(TSM).map(([x, [n]]) => `<option value="${x}" ${x === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
    <div class="chips" id="chips">${S.map((s) => `<label class="${state.tsSel.includes(s.code) ? 'on' : ''}"><input type="checkbox" value="${s.code}">${s.name}</label>`).join('')}</div>
    <div class="chartbox" style="height:380px;margin-top:10px"><canvas id="c"></canvas></div>
    <div class="insight">${mn} 감소폭이 가장 큰 부문: <b>${rows.slice(0, 3).map((r) => `${r.s.name}(${fmt(r.d, dg)})`).join(', ')}</b>. 증가한 부문: <b>${rows.filter((r) => r.d > 0).reverse().slice(0, 3).map((r) => `${r.s.name}(+${fmt(r.d, dg)})`).join(', ') || '없음'}</b>.</div></div>
    <div class="card"><h2>전체 부문 변화표</h2><div class="tscroll"><table><thead><tr><th>부문</th><th>2020</th><th>2021</th><th>2022</th><th>2023</th><th>변화</th><th>변화율</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${r.s.name}</td>${r.s[k].map((x) => `<td>${fmt(x, dg)}</td>`).join('')}<td class="${r.d >= 0 ? 'pos' : 'neg'}">${r.d >= 0 ? '+' : ''}${fmt(r.d, dg)}</td><td class="${r.d >= 0 ? 'pos' : 'neg'}">${fmt(r.p, 1)}%</td></tr>`).join('')}</tbody></table></div></div>`;
  const pal = ['#0b6bcb', '#e8590c', '#2b8a3e', '#c2255c', '#7048e8', '#e67700', '#0c8599', '#5f3dc4', '#495057', '#d9480f'];
  const sets = state.tsSel.map((c, i) => { const s = S.find((x) => x.code === c); return s && { label: s.name, data: s[k], borderColor: pal[i % pal.length], backgroundColor: pal[i % pal.length], tension: .2 }; }).filter(Boolean);
  const tot = TS.total[k]; if (tot && tot.length === 4) sets.push({ label: '전산업', data: tot, borderColor: css('--mute'), borderDash: [6, 4], backgroundColor: css('--mute') });
  mk($('#c'), { type: 'line', data: { labels: TS.years.map((y) => y + '년'), datasets: sets }, options: { maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } } });
  $('#tm').onchange = (e) => { state.tsMetric = e.target.value; render(); };
  $('#chips').onchange = () => { state.tsSel = [...document.querySelectorAll('#chips input:checked')].map((i) => i.value); render(); };
  document.querySelectorAll('#chips input').forEach((i) => { i.checked = state.tsSel.includes(i.value); });
}

/* ---------------- ④ 시뮬레이터 ---------------- */
function viewSim(v, D) {
  const S = D.valid; const st = state.sim;
  if (!st.sector || !S.find((s) => s.code === st.sector)) st.sector = [...S].sort((a, b) => b.empMult - a.empMult)[0].code;
  const opts = (sel, none) => (none ? `<option value="">${none}</option>` : '') + Object.entries(GROUPS).map(([g, [n]]) =>
    `<optgroup label="${n}">${S.filter((s) => s.group === g).map((s) => `<option value="${s.code}" ${s.code === sel ? 'selected' : ''}>${s.name}</option>`).join('')}</optgroup>`).join('');
  v.innerHTML = `<div class="card"><h2>최종수요가 늘어나면 일자리는 어디서 생길까?</h2>
    <p class="sub">선택한 산업의 제품에 대한 최종수요(소비·투자·수출 등)가 늘어난다고 가정하고 파급효과를 계산합니다.</p>
    <div class="controls"><label class="f">산업 <select id="s">${opts(st.sector)}</select></label>
      <label class="f">추가 수요 <input type="number" id="a" min="1" step="100" value="${st.amount}" style="width:110px"> 억 원</label>
      <label class="f">비교 산업 <select id="cmp">${opts(st.cmp, '선택 안 함')}</select></label></div>
    <div id="out"></div>
    <div class="chartbox" style="height:380px"><canvas id="c"></canvas></div></div>`;
  const calc = (code) => {
    const j = S.find((s) => s.code === code).i, d = D.sectors[j], amt = st.amount / 10; // 10억원 단위
    const L = D.L; const byRow = D.sectors.map((s, i) => ({ s, jobs: s.empCoef * L[i][j] * amt }));
    const total = d.empMult * amt, own = D.sectors[j].empCoef * L[j][j] * amt;
    return { d, total, own, wage: d.wageMult * amt, prod: d.prodMult * st.amount, va: d.vaMult * st.amount, imp: d.impMult * st.amount, byRow };
  };
  const A = calc(st.sector), B = (st.cmp && st.cmp !== st.sector) ? calc(st.cmp) : null;
  const card = (r, tag) => `<div style="margin-top:6px"><b>${tag}${r.d.name}</b>
    <div class="res"><div><span>유발 취업자</span><span class="big" style="color:var(--ink)">${fmt(r.total, 0)}명</span></div>
    <div><span>└ 해당 산업 안 / 다른 산업</span>${fmt(r.own, 0)}명 / ${fmt(r.total - r.own, 0)}명</div>
    <div><span>유발 임금근로자</span>${fmt(r.wage, 0)}명</div>
    <div><span>생산유발액</span>${fmt(r.prod, 0)}억 원</div>
    <div><span>부가가치유발액</span>${fmt(r.va, 0)}억 원</div>
    <div><span>수입유발액 (해외로 새는 몫)</span>${fmt(r.imp, 0)}억 원</div></div></div>`;
  $('#out').innerHTML = card(A, '') + (B ? card(B, '비교: ') + `<div class="insight">같은 ${fmt(st.amount, 0)}억 원이면 <b>${A.total >= B.total ? A.d.name : B.d.name}</b> 쪽이 약 <b>${fmt(Math.abs(A.total - B.total), 0)}명</b> 더 많은 일자리를 만듭니다.</div>` : '');
  const top = [...A.byRow].sort((a, b) => b.jobs - a.jobs).slice(0, 12);
  const ds = [{ label: A.d.name, data: top.map((t) => t.jobs), backgroundColor: css('--accent') }];
  mk($('#c'), { type: 'bar', data: { labels: top.map((t) => t.s.name), datasets: ds },
    options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false }, title: { display: true, text: `일자리가 생기는 상위 12개 산업 (${A.d.name} ${fmt(st.amount, 0)}억 원 기준, 명)` } }, scales: { y: { ticks: { autoSkip: false } } } } });
  $('#s').onchange = (e) => { st.sector = e.target.value; render(); };
  $('#cmp').onchange = (e) => { st.cmp = e.target.value; render(); };
  $('#a').onchange = (e) => { st.amount = Math.max(1, +e.target.value || 1); render(); };
}

/* ---------------- ⑤ 수요 항목별 ---------------- */
function viewFd(v, D) {
  const tot = D.fdTotals, sum = tot.reduce((a, b) => a + b, 0);
  const S = D.valid.map((s) => ({ ...s, t: s.jobsByFd.reduce((a, b) => a + b, 0) })).sort((a, b) => b.t - a.t);
  const top = S.slice(0, 15);
  const big = S.filter((s) => s.t > sum * 0.004).map((s) => ({ s, x: s.jobsByFd[3] / s.t })).sort((a, b) => b.x - a.x).slice(0, 12);
  const cols = [css('--accent'), css('--c-util'), css('--c-con'), css('--accent2')];
  v.innerHTML = `<div class="grid2"><div class="card"><h2>어떤 수요가 일자리를 만들까?</h2><p class="sub">최종수요 항목별로 유발된 전산업 취업자 수</p>
    <div class="chartbox" style="height:300px"><canvas id="a"></canvas></div>
    <div class="insight">수출이 유발한 취업자는 전체의 <b>${fmt(tot[3] / sum * 100, 1)}%</b>, 민간소비는 <b>${fmt(tot[0] / sum * 100, 1)}%</b>입니다.</div></div>
    <div class="card"><h2>수출 의존 일자리 비중이 높은 산업</h2><p class="sub">부문 내 일자리 중 수출 수요가 만든 몫 (취업자 규모가 작은 부문 제외)</p>
    <div class="chartbox" style="height:300px"><canvas id="b"></canvas></div></div></div>
    <div class="card"><h2>일자리가 있는 산업 상위 15 — 수요 항목별 구성</h2><p class="sub">단위: 천 명</p><div class="chartbox" style="height:${top.length * 26 + 70}px"><canvas id="c"></canvas></div></div>`;
  mk($('#a'), { type: 'doughnut', data: { labels: D.fdLabels, datasets: [{ data: tot, backgroundColor: cols, borderWidth: 0 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: (c) => `${c.label}: ${fmt(c.raw / 1000, 0)}천명 (${fmt(c.raw / sum * 100, 1)}%)` } } } } });
  mk($('#b'), { type: 'bar', data: { labels: big.map((b) => b.s.name), datasets: [{ data: big.map((b) => b.x * 100), backgroundColor: css('--accent2') }] },
    options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { max: 100, title: { display: true, text: '%' } }, y: { ticks: { autoSkip: false, font: { size: 11 } } } } } });
  mk($('#c'), { type: 'bar', data: { labels: top.map((s) => s.name), datasets: D.fdLabels.map((n, i) => ({ label: n, data: top.map((s) => s.jobsByFd[i] / 1000), backgroundColor: cols[i] })) },
    options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } }, scales: { x: { stacked: true }, y: { stacked: true, ticks: { autoSkip: false, font: { size: 11 } } } } } });
}

(async () => {
  TS = await (await fetch(`${BASE}data/timeseries.json`)).json();
  await load('large'); renderKpis(); render();
})();
