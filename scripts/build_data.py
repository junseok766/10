"""한국은행 2023 산업연관표(연장표) 엑셀 -> 웹앱용 JSON 변환.
실행: python3 scripts/build_data.py
"""
import json, re, os
import numpy as np, openpyxl

RAW = os.path.join(os.path.dirname(__file__), '..', 'data', 'raw')
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'data')
YEARS = [2020, 2021, 2022, 2023]
FD_COLS = ['9111', '9112', '9121', '9122', '9131', '9132', '9140']

def norm(s):
    s = str(s or '').replace('\xa0', '')
    s = re.sub(r'(?<=[^\d])\d\)$', '', s.strip())          # 각주 "1)"
    s = re.sub(r'[\s,·․‧・ㆍ　]|및', '', s)
    return s

# ---------- 분류표 ----------
wb = openpyxl.load_workbook(f'{RAW}/classification.xlsx', data_only=True)
rows = list(wb.worksheets[0].iter_rows(min_row=4, values_only=True))
small2large, mid2large, small2mid = {}, {}, {}
cs = cm = cl = None
for r in rows:
    if r[2]: cs = str(r[2]).strip()
    if r[4]: cm = str(r[4]).strip()
    if r[6]: cl = str(r[6]).strip()
    if cs: small2large[cs] = cl; small2mid[cs] = cm
    if cm: mid2large[cm] = cl
LARGE_NAMES = {str(r[6]).strip(): str(r[7]).strip() for r in rows if r[6]}

# ---------- 요약 파일(대분류 시계열) ----------
sm = openpyxl.load_workbook(f'{RAW}/summary_2023.xlsx', data_only=True)
name2large = {norm(n): c for c, n in LARGE_NAMES.items()}
name2large[norm('제조임가공·산업용 장비 수리')] = 'C14'

def read_series(sheet, take):
    """sheet -> {large_code: [numbers...]} (take개 숫자)"""
    out, total = {}, None
    for r in sm[sheet].iter_rows(min_row=6, values_only=True):
        label = next((c for c in r if isinstance(c, str) and c.strip(' \xa0')), None)
        nums = [c for c in r if isinstance(c, (int, float))]
        if label is None or len(nums) < take: continue
        n = norm(label)
        if n.startswith('전산업'): total = nums[:take]; continue
        code = name2large.get(n)
        # '기타'가 두 번(대분류 T) 나오지 않도록 첫 매칭만
        if code and code not in out: out[code] = nums[:take]
    return out, total

series = {}
for key, sheet, take in [
    ('prodMult', '11. 생산유발계수', 4), ('vaMult', '12. 부가가치유발계수', 4),
    ('impMult', '13. 수입유발계수', 4), ('infl', '14. 영향력계수 및 감응도계수', 8),
    ('empCoef', '18. 취업계수 및 고용계수', 8), ('empMult', '19. 취업유발계수', 4),
    ('wageMult', '20. 고용유발계수', 4), ('empCount', '16. 취업자수 및 구성', 4)]:
    series[key] = read_series(sheet, take)

def sheet_has(sheet):
    return sheet in sm.sheetnames

# 취업자수는 [수, 구성비, 수, 구성비 ...] 형태
cnt, _ = read_series('16. 취업자수 및 구성', 8)
wcnt, _ = read_series('17. 임금근로자수 및 구성', 8)
empcnt = {c: [v[0], v[2], v[4], v[6]] for c, v in cnt.items()}
wagecnt = {c: [v[0], v[2], v[4], v[6]] for c, v in wcnt.items()}

# ---------- 투입산출표 ----------
def read_matrix(ws, codes, col_row=5, first_row=7):
    hdr = [c for c in next(ws.iter_rows(min_row=col_row, max_row=col_row, values_only=True))]
    cidx = {str(h).strip(): i for i, h in enumerate(hdr) if h is not None}
    ridx = {}
    data = []
    for r in ws.iter_rows(min_row=first_row, values_only=True):
        if r[0] is None: continue
        ridx[str(r[0]).strip()] = r
    return cidx, ridx

def level(file, parent_map):
    wb = openpyxl.load_workbook(f'{RAW}/{file}', data_only=True)
    ws = wb['A표_총거래표(생산자)']
    names_row = list(ws.iter_rows(min_row=6, max_row=6, values_only=True))[0]
    cidx, ridx = read_matrix(ws, None)
    codes = []
    for h, i in cidx.items():
        if i < 2: continue
        if h == '9090': break
        codes.append(h)
    n = len(codes)
    names = [re.sub(r'\s+', ' ', str(names_row[cidx[c]]).replace('　', '')).strip() for c in codes]
    def vec(row_code): return np.array([ridx[row_code][cidx[c]] for c in codes], float)
    output = vec('9790')
    va = vec('9690'); comp = vec('9610')
    inter = vec('9590')
    imp = np.array([ridx[c][cidx['9321']] or 0 for c in codes], float)
    export = np.array([ridx[c][cidx['9140']] or 0 for c in codes], float)
    # 최종수요 항목별 생산유발액
    wl = wb['최종수요 항목별 생산유발액']
    fcidx, fridx = read_matrix(wl, None)
    fd = np.array([[fridx[c][fcidx[k]] or 0 for k in FD_COLS] for c in codes], float)
    # 생산유발계수 행렬 L[i][j]
    lw = wb['생산유발계수']
    lc, lr = read_matrix(lw, None)
    L = np.array([[lr[i][lc[j]] or 0 for j in codes] for i in codes], float)
    # 부가가치·수입유발계수(열합)
    def colsum(sheet):
        w = wb[sheet]; c, r = read_matrix(w, None)
        row = r.get('9590') or r.get('9519')
        return np.array([row[c[j]] for j in codes], float)
    vam = colsum('부가가치유발계수')
    impm = colsum('수입유발계수')
    parent = [parent_map(c) for c in codes]
    return dict(codes=codes, names=names, output=output, va=va, comp=comp, inter=inter,
                imp=imp, export=export, fd=fd, L=L, vam=vam, impm=impm, parent=parent)

levels = {
    'large': level('io_large.xlsx', lambda c: c),
    'mid': level('io_mid.xlsx', lambda c: mid2large[c]),
    'small': level('io_small.xlsx', lambda c: small2large[c]),
}

# ---------- 취업계수(2023) : 대분류 값을 하위 부문에 적용 ----------
ec = series['empCoef'][0]            # code -> 8 numbers
e_large = {c: ec[c][3] for c in ec}          # 취업계수 2023
w_large = {c: ec[c][7] for c in ec}          # 고용계수 2023

result = {}
for lv, d in levels.items():
    e = np.array([e_large[p] for p in d['parent']])           # 명 / 10억원
    w = np.array([w_large[p] for p in d['parent']])
    empMult = e @ d['L']                                       # 열별 취업유발계수
    wageMult = w @ d['L']
    jobs_fd = (d['fd'] * e[:, None]) / 1000.0                  # 백만원 * (명/10억원) -> 명
    result[lv] = dict(e=e, w=w, empMult=empMult, wageMult=wageMult, jobs_fd=jobs_fd)

# ---- 검증: 대분류 계산값 vs 공식 취업유발계수 ----
off = series['empMult'][0]
d = levels['large']; r = result['large']
print('대분류 취업유발계수 계산 vs 공식(2023)')
for i, c in enumerate(d['codes']):
    if c in off:
        print(f"  {c:4s} {d['names'][i][:14]:14s} 계산 {r['empMult'][i]:7.3f}  공식 {off[c][3]:7.3f}")
tot_jobs = r['jobs_fd'][:, :].sum()
print('최종수요 유발 취업자 합계(명):', round(tot_jobs), ' 공식 전산업 취업자(천명):', series['empCount'][1])

# ---------- 출력 ----------
os.makedirs(OUT, exist_ok=True)
def rnd(a, k=5): return np.round(np.asarray(a, float), k).tolist()

for lv, d in levels.items():
    r = result[lv]
    sectors = []
    for i, c in enumerate(d['codes']):
        sectors.append(dict(
            code=c, name=d['names'][i], parent=d['parent'][i],
            output=round(d['output'][i]), va=round(d['va'][i]), comp=round(d['comp'][i]),
            vaRate=round(d['va'][i] / d['output'][i], 5) if d['output'][i] else 0,
            exportRate=round(d['export'][i] / d['output'][i], 5) if d['output'][i] else 0,
            empCoef=round(r['e'][i], 4), wageCoef=round(r['w'][i], 4),
            empMult=round(r['empMult'][i], 4), wageMult=round(r['wageMult'][i], 4),
            prodMult=round(d['L'][:, i].sum(), 5), vaMult=round(d['vam'][i], 5), impMult=round(d['impm'][i], 5),
            jobsByFd=[round(x) for x in [r['jobs_fd'][:, :][i, 0] if False else 0]],  # placeholder replaced below
        ))
    # 수요항목별 유발 취업자 (부문 기준: 어느 부문에서 일자리가 생기나)
    jf = r['jobs_fd']
    grp = lambda m: [m[:, 0], m[:, 1], m[:, 2:6].sum(1), m[:, 6]]   # 민간소비, 정부소비, 투자, 수출
    g = np.stack(grp(jf), 1)
    for i, s in enumerate(sectors): s['jobsByFd'] = [round(x) for x in g[i]]
    obj = dict(level=lv, sectors=sectors, fdLabels=['민간소비', '정부소비', '투자', '수출'],
               fdTotals=[round(x) for x in g.sum(0)], L=rnd(d['L'], 5))
    with open(f'{OUT}/{lv}.json', 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, separators=(',', ':'))

# 대분류 공식 시계열
large = []
for i, c in enumerate(levels['large']['codes']):
    if c not in series['empMult'][0]: continue
    g = lambda k, sl=slice(0, 4): rnd(series[k][0][c][sl], 4) if c in series[k][0] else None
    large.append(dict(code=c, name=levels['large']['names'][i], parent=c,
        empMult=g('empMult'), wageMult=g('wageMult'), prodMult=g('prodMult'), vaMult=g('vaMult'), impMult=g('impMult'),
        influence=g('infl', slice(0, 4)), sensitivity=g('infl', slice(4, 8)),
        empCoef=g('empCoef', slice(0, 4)), wageCoef=g('empCoef', slice(4, 8)),
        emp=rnd(empcnt.get(c, [None] * 4), 1), wageEmp=rnd(wagecnt.get(c, [None] * 4), 1)))
tot = {k: rnd(series[k][1], 4) if series[k][1] else None for k in series}
with open(f'{OUT}/timeseries.json', 'w', encoding='utf-8') as f:
    json.dump(dict(years=YEARS, sectors=large, total=tot), f, ensure_ascii=False, separators=(',', ':'))
print('saved', os.listdir(OUT))
