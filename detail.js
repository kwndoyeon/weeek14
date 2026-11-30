/* ============================================================
 *  Seoul O'Clock — 권역 상세 페이지  (detail.html?zone=1 ~ 9)
 *
 *   ┌──────── 낮 (06~17시) ────────┬ 시간 ┬──────── 밤 (18~05시) ────────┐
 *   10 ←──── 밀집도 ────────── 0      0 ────── 밀집도 ────────→ 10
 *   같은 줄 = 같은 "시" : 왼쪽은 오전/낮 h시, 오른쪽은 h+12시
 *   - 선그래프: 시간대별 상대 밀집도(0~10)
 *   - 상자(사진): 가운데에서부터 밀집도만큼 채움 → 사람이 많을수록 사진이 많이 들어감
 *
 *  데이터: 메인 지도와 같은 서울 생활인구 API(같은 캐시)를 쓰고,
 *          행정동코드 앞 5자리(자치구 코드)로 권역별 합계를 낸다 → 경계 GeoJSON 불필요
 * ============================================================ */
(() => {
  'use strict';
  const CFG = window.CONFIG;
  const $ = s => document.querySelector(s);

  /* 자치구 코드(행정동코드 앞 5자리) · 면적(km²) */
  const GU_CODE = {
    11110: '종로구', 11140: '중구', 11170: '용산구', 11200: '성동구', 11215: '광진구', 11230: '동대문구', 11260: '중랑구',
    11290: '성북구', 11305: '강북구', 11320: '도봉구', 11350: '노원구', 11380: '은평구', 11410: '서대문구', 11440: '마포구',
    11470: '양천구', 11500: '강서구', 11530: '구로구', 11545: '금천구', 11560: '영등포구', 11590: '동작구', 11620: '관악구',
    11650: '서초구', 11680: '강남구', 11710: '송파구', 11740: '강동구',
  };
  const GU_AREA = {
    '종로구': 23.91, '중구': 9.96, '용산구': 21.87, '성동구': 16.86, '광진구': 17.06, '동대문구': 14.22, '중랑구': 18.50,
    '성북구': 24.58, '강북구': 23.60, '도봉구': 20.65, '노원구': 35.44, '은평구': 29.71, '서대문구': 17.63, '마포구': 23.85,
    '양천구': 17.41, '강서구': 41.44, '구로구': 20.12, '금천구': 13.02, '영등포구': 24.55, '동작구': 16.35, '관악구': 29.57,
    '서초구': 46.98, '강남구': 39.50, '송파구': 33.88, '강동구': 24.59,
  };

  const params = new URLSearchParams(location.search);
  const zoneId = Math.min(9, Math.max(1, parseInt(params.get('zone'), 10) || 1));
  const ZONE = ZONES.find(z => z.id === zoneId);
  const state = { mode: params.get('mode') === 'city' ? 'city' : 'region' };
  let popByZone = null, densByZone = null, info = {}, photos = { day: [], night: [] };

  const SHOW_BLOCKS = false;   // 사진 상자(블록) 표시 여부 — 지금은 끔
  const DAY_HOURS = Array.from({ length: 12 }, (_, i) => 6 + i);           // 06 … 17
  const NIGHT_HOURS = DAY_HOURS.map(h => (h + 12) % 24);                   // 18 … 05
  const hh = h => String(h).padStart(2, '0') + ':00';
  const fmt = n => Math.round(n).toLocaleString('ko-KR');

  /* ---------- 머리 ---------- */
  function buildHead() {
    document.title = `Seoul O’Clock — ${ZONE.id}. ${ZONE.name}`;
    $('#cur-num').textContent = ZONE.id;
    $('#cur-name').textContent = ZONE.name;
    $('#cur-gus').textContent = ZONE.short;
    $('#zones').innerHTML = ZONES.map(z =>
      `<li class="${z.id === zoneId ? 'on' : ''}"><a href="detail.html?zone=${z.id}${state.mode === 'city' ? '&mode=city' : ''}"><b>${z.id}</b><span>${z.name}</span><i>${z.short}</i></a></li>`).join('');
    document.querySelectorAll('.modes button').forEach(b => {
      b.classList.toggle('on', b.dataset.mode === state.mode);
      b.onclick = () => {
        state.mode = b.dataset.mode;
        const u = new URL(location); u.searchParams.set('mode', state.mode); history.replaceState(null, '', u);
        buildHead(); render();
      };
    });
  }

  /* ---------- 행정동 경계 (좌측 패널 권역 지도용) ---------- */
  const R_EARTH = 6371.0088;
  let DG = [];                       // [{gu, zone, area, geometry, c8, c10}]
  let dongMean = null, mapTh = null; // 행정동별 하루 평균 밀도 · 모자이크 단계 경계
  const ringArea = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return a / 2; };
  function rewind(geom) {           // d3 규칙(바깥 고리 시계 방향)에 맞춤 — 메인과 동일
    const fix = poly => poly.map((ring, i) => ((ringArea(ring) >= 0) === (i === 0) ? ring : ring.slice().reverse()));
    if (geom.type === 'Polygon') geom.coordinates = fix(geom.coordinates);
    else if (geom.type === 'MultiPolygon') geom.coordinates = geom.coordinates.map(fix);
  }
  async function loadGeo() {
    for (const url of CFG.geoUrls) {
      try {
        const res = await fetch(url); if (!res.ok) continue;
        const geo = await res.json();
        for (const f of geo.features) {
          const p = f.properties || {}, nm = String(p.adm_nm || p.ADM_NM || ''), parts = nm.split(/\s+/);
          if (nm && !/^서울/.test(nm)) continue;
          const gu = parts.length >= 3 ? parts[1] : (p.sggnm || ''), zone = ZONE_OF_GU[gu];
          if (!zone) continue;
          rewind(f.geometry);
          const c10 = String(p.adm_cd2 || '');
          DG.push({ gu, zone, geometry: f.geometry, area: d3.geoArea(f) * R_EARTH * R_EARTH, c8: c10.slice(0, 8), c10 });
        }
        if (DG.length) return true;
      } catch (e) { /* 다음 주소 */ }
    }
    console.warn('[Seoul O’Clock] 행정동 경계를 불러오지 못해 권역 지도를 생략합니다.');
    return false;
  }

  /* ---------- 데이터 ---------- */
  async function loadData() {
    const sums = new Map(ZONES.map(z => [z.id, new Float64Array(24)]));
    try {
      if (CFG.forceDemo || params.has('demo')) throw new Error('데모 모드');
      const live = await PopData.loadLive(CFG, m => { $('#loading').textContent = m; });
      let hit = 0;
      live.byCode.forEach((arr, code) => {
        const gu = GU_CODE[String(code).slice(0, 5)], z = gu && ZONE_OF_GU[gu];
        if (!z) return;
        hit++;
        const s = sums.get(z.id);
        for (let h = 0; h < 24; h++) s[h] += arr[h];
      });
      if (hit < 100) throw new Error(`행정동 코드 매칭 실패 (${hit})`);
      info = { mode: 'live', date: live.date };
      if (DG.length) {                                   // 행정동별 (권역 지도용). 코드가 안 맞는 동은 같은 구 평균 밀도로
        const pop = DG.map(d => live.byCode.get(d.c8) || live.byCode.get(d.c10) || null);
        const guD = {};
        DG.forEach((d, i) => { if (pop[i]) { const g = guD[d.gu] || (guD[d.gu] = { p: 0, a: 0 }); g.p += pop[i].reduce((a, b) => a + b, 0) / 24; g.a += d.area; } });
        dongMean = DG.map((d, i) => pop[i] ? pop[i].reduce((a, b) => a + b, 0) / 24 / d.area : (guD[d.gu] ? guD[d.gu].p / guD[d.gu].a : 0));
      }
    } catch (e) {
      console.warn('[Seoul O’Clock] 실데이터 대신 데모 데이터 사용:', e.message);
      sums.forEach(s => s.fill(0));
      if (DG.length) {                                   // 메인과 같은 행정동 단위 데모 → 권역 합계도 여기서
        const demo = PopData.makeDemo(DG.map(d => ({ gu: d.gu, area: d.area })));
        dongMean = DG.map((d, i) => { let t = 0; for (let h = 0; h < 24; h++) { t += demo[i * 24 + h]; sums.get(d.zone.id)[h] += demo[i * 24 + h]; } return t / 24 / d.area; });
        info = { mode: 'demo' };
      } else {
      const gus = Object.keys(GU_AREA);
      const demo = PopData.makeDemo(gus.map(g => ({ gu: g, area: GU_AREA[g] })));
      gus.forEach((g, i) => { const s = sums.get(ZONE_OF_GU[g].id); for (let h = 0; h < 24; h++) s[h] += demo[i * 24 + h] * 12; });
      info = { mode: 'demo' };
      }
    }
    popByZone = sums;
    densByZone = new Map(ZONES.map(z => {
      const area = z.gus.reduce((a, g) => a + GU_AREA[g], 0);
      return [z.id, Array.from(sums.get(z.id), p => p / area)];
    }));
  }

  /* 밀집도 0~10
   *  region: 이 권역의 하루 최저 → 0.5, 최고 → 10   (하루 변화가 잘 보임)
   *  city  : 9개 권역 × 24시간 중 최고 밀도 = 10    (권역끼리 비교) */
  function score(h) {
    const d = densByZone.get(zoneId);
    if (state.mode === 'city') {
      let mx = 0; densByZone.forEach(a => a.forEach(v => { if (v > mx) mx = v; }));
      return 10 * d[h] / (mx || 1);
    }
    const mn = Math.min(...d), mx = Math.max(...d);
    return 0.5 + 9.5 * (d[h] - mn) / ((mx - mn) || 1);
  }

  /* ---------- 사진 ---------- */
  async function loadPhotos() {
    const entry = (window.PHOTOS || {})[zoneId];
    if (entry && !Array.isArray(entry)) { photos = { day: entry.day || [], night: entry.night || entry.day || [] }; return; }
    let list = entry || [];
    if (!list.length) {
      const tries = Array.from({ length: 12 }, (_, i) => `photos/z${zoneId}/${String(i + 1).padStart(2, '0')}.jpg`);
      list = (await Promise.all(tries.map(src => new Promise(r => {
        const im = new Image(); im.onload = () => r(src); im.onerror = () => r(null); im.src = src;
      })))).filter(Boolean);
    }
    photos = { day: list, night: list };
  }

  const rng = seed => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  /* 가운데에서 바깥으로 length 만큼, 폭이 제각각인 상자 조각 */
  function pieces(length, unit, rand) {
    const out = [], GAP = 4;
    let at = 0;
    while (at < length - unit * 0.3) {
      let w = unit * (0.75 + 1.4 * rand());
      if (at + w > length || length - (at + w) < unit * 0.45) w = length - at;
      out.push([at, w]);
      at += w + GAP;
    }
    return out;
  }

  /* ---------- 시간대별 사진 (PHOTO_HOURS) ---------- */
  const realAR = new Map();                 // 로드된 실제 비율
  const photoSrc = ph => ph.src || ('https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(ph.file.replace(/ /g, '_')) + '?width=480');
  const photoPage = ph => 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(ph.file.replace(/ /g, '_'));
  const aspectOf = k => realAR.get(k) || (PHOTO_LIB[k].w / PHOTO_LIB[k].h);
  const broken = new Set();
  function hourPhotos() {
    const m = (window.PHOTO_HOURS || {})[zoneId];
    return m && window.PHOTO_LIB ? m : null;
  }
  /* 그 시간 사진 → 모자라면 앞뒤 시간에서 빌려 n장 */
  /* 한 페이지 안에서 같은 사진이 다시 나오지 않게 배분:
     그 시간 사진 → 가까운 시간 순으로 아직 안 쓴 사진만. 권역 사진을 다 쓰면 그때만 다시 씀 */
  function allocPhotos(rows) {                     // rows: [{h, n}] → [[key…]]
    const m = hourPhotos(), used = new Map(), out = rows.map(() => []);
    const ok = k => PHOTO_LIB[k] && !broken.has(k);
    const near = h => { const r = []; for (let d = 0; d <= 12; d++) for (const s of d ? [1, -1] : [1]) r.push(...(m[(h + s * d + 24) % 24] || [])); return r; };
    // 1차: 그 시간 자기 사진 (모든 줄에 먼저 한 장씩 → 그다음 나머지)
    for (let pass = 0; pass < 6; pass++) rows.forEach((r, i) => {
      if (out[i].length >= r.n) return;
      const k = (m[r.h] || []).find(k => ok(k) && !used.has(k));
      if (k) { out[i].push(k); used.set(k, 1); }
    });
    // 2차: 가까운 시간에서 안 쓴 사진
    rows.forEach((r, i) => {
      for (const k of near(r.h)) { if (out[i].length >= r.n) break; if (ok(k) && !used.has(k)) { out[i].push(k); used.set(k, 1); } }
    });
    // 3차: 그래도 모자라면 가장 덜 쓴 사진을 다시 (같은 줄 중복은 없음)
    rows.forEach((r, i) => {
      const pool = near(r.h).filter(k => ok(k) && !out[i].includes(k));
      while (out[i].length < r.n && pool.length) {
        pool.sort((a, b) => (used.get(a) || 0) - (used.get(b) || 0));
        const k = pool.shift(); out[i].push(k); used.set(k, (used.get(k) || 0) + 1);
      }
    });
    return out;
  }
  /* 실제 비율 확인 + 깨진 사진 제외 → 다 끝나면 다시 그림 */
  function preloadHourPhotos() {
    const m = hourPhotos(); if (!m) return;
    const keys = [...new Set(Object.values(m).flat())].filter(k => PHOTO_LIB[k]);
    let left = keys.length, t;
    const done = () => { clearTimeout(t); t = setTimeout(render, 60); };
    keys.forEach(k => {
      const im = new Image();
      im.onload = () => { if (im.naturalWidth) realAR.set(k, im.naturalWidth / im.naturalHeight); if (--left % 6 === 0 || !left) done(); };
      im.onerror = () => { broken.add(k); if (--left % 6 === 0 || !left) done(); };
      im.src = photoSrc(PHOTO_LIB[k]);
    });
  }
  function renderCredits() {
    const m = hourPhotos(); let el = $('#credits');
    if (!m) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('footer'); el.id = 'credits'; $('#chartWrap').after(el); }
    const keys = [...new Set(Object.values(m).flat())].filter(k => PHOTO_LIB[k] && !PHOTO_LIB[k].src);
    el.innerHTML = '<b>사진</b> Wikimedia Commons (CC 라이선스, 각 파일 페이지 참고) — ' + keys.map(k => {
      const p = PHOTO_LIB[k];
      return `<a href="${photoPage(p)}" target="_blank" rel="noopener">${p.place}${p.by ? ' / ' + p.by : ''}</a>`;
    }).join(' · ');
  }

  /* ---------- 차트 ---------- */
  function render() {
    const wrap = $('#chartWrap'), W = wrap.clientWidth;
    const CW = 78, P = (W - CW) / 2;                    // 가운데 시간 열 · 패널 폭
    const unit = P / 10;
    const TOP = 96, RH = Math.round(Math.max(104, Math.min(150, P / 5.2)));   // 줄 높이를 키워 세로로 길게
    const xL = v => P - (v / 10) * P, xR = v => P + CW + (v / 10) * P;
    const sDay = DAY_HOURS.map(score), sNight = NIGHT_HOURS.map(score);

    // 시간대별 사진(도심권 예시): 밀집도 → 장수, 사진 비율 → 줄 높이
    const hourly = hourPhotos();
    const G = 6, NMAX = P > 520 ? 5 : 4, PW = (P - (NMAX + 1) * G) / NMAX, PAD = 12;
    let rowH = Array(12).fill(RH), lay = null;
    if (hourly) {
      const cnt = v => Math.max(1, Math.min(NMAX, Math.round(v / 10 * NMAX)));
      const rows = DAY_HOURS.map((h, i) => ({ h, n: cnt(sDay[i]) })).concat(NIGHT_HOURS.map((h, i) => ({ h, n: cnt(sNight[i]) })));
      const al = allocPhotos(rows);
      lay = [al.slice(0, 12), al.slice(12)];
      const groupH = keys => {                       // 같은 장소끼리 묶은 뒤 각 묶음 높이 중 최대
        const m = new Map(); keys.forEach(k => { const pl = PHOTO_LIB[k].place; m.set(pl, (m.get(pl) || []).concat(k)); });
        return Math.max(0, ...[...m.values()].map(ks => ks.length * PW / ks.reduce((a, k) => a + aspectOf(k), 0)));
      };
      rowH = rowH.map((_, i) => Math.round(Math.max(70, Math.max(groupH(lay[0][i]), groupH(lay[1][i])) + PAD * 2 + 6)));
    }
    const rowTop = [TOP]; rowH.forEach((h, i) => rowTop.push(rowTop[i] + h));
    const H = rowTop[12];
    const svg = d3.select('#chart').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).html('');

    // 배경 띠: [시작, 끝, 낮 색, 밤 색, 이름]
    const BANDS = [[0, 2, '#b8b8b8', '#222', 'Low - 1'], [2, 5, '#cfcfcf', '#2e2e2e', 'Moderate - 2'], [5, 10, '#e6e6e6', '#444', 'High - 3']];
    BANDS.forEach(([a, b, cd, cn, name]) => {
      svg.append('rect').attr('x', xL(b)).attr('y', 0).attr('width', xL(a) - xL(b)).attr('height', H).attr('fill', cd);
      svg.append('rect').attr('x', xR(a)).attr('y', 0).attr('width', xR(b) - xR(a)).attr('height', H).attr('fill', cn);
      svg.append('text').attr('class', 'band-label').attr('x', xL(b) + 2).attr('y', 18).attr('fill', '#333').text(name);
      svg.append('text').attr('class', 'band-label').attr('x', xR(b) - 2).attr('y', 18).attr('text-anchor', 'end').attr('fill', '#eee').text(name);
    });
    svg.append('text').attr('class', 'side-title').attr('x', P + CW / 2).attr('y', 18).attr('text-anchor', 'middle').attr('fill', '#999').text('낮 | 밤');

    // 축
    const AX = 58;
    [[xL, '#111', 'L'], [xR, '#fff', 'R']].forEach(([x, col, side]) => {
      const g = svg.append('g').attr('class', 'ax');
      g.append('line').attr('x1', x(0)).attr('x2', x(10)).attr('y1', AX).attr('y2', AX).attr('stroke', col).attr('stroke-width', 1.2);
      for (let v = 0; v <= 10; v++) {
        g.append('line').attr('x1', x(v)).attr('x2', x(v)).attr('y1', AX - 6).attr('y2', AX + 8).attr('stroke', col).attr('stroke-width', [0, 2, 5, 10].includes(v) ? 1.6 : 1);
        const anchor = v === 10 ? (side === 'L' ? 'start' : 'end') : v === 0 ? (side === 'L' ? 'end' : 'start') : 'middle';
        g.append('text').attr('x', x(v) + (v === 10 ? (side === 'L' ? 1 : -1) : 0)).attr('y', AX - 11).attr('text-anchor', anchor)
          .attr('fill', col).attr('font-weight', [0, 2, 5, 10].includes(v) ? 600 : 400).text(v);
      }
    });

    const rowY = i => rowTop[i];

    // 시간대 사진: 시간 점 바로 아래, 가운데(0)에서 바깥으로 가로 배치
    if (lay) {
      const gP = svg.append('g').attr('class', 'hour-photos');
      lay.forEach((rows, si) => rows.forEach((keys, i) => {
        // 같은 장소끼리 묶기 (처음 나온 순서 유지) → 묶음 안은 여백 없이 붙이고, 호버는 직사각형 하나 + 글씨 하나
        const groups = [];
        keys.forEach(k => {
          const pl = PHOTO_LIB[k].place, gr = groups.find(x => x.place === pl);
          gr ? gr.keys.push(k) : groups.push({ place: pl, keys: [k] });
        });
        const y0 = rowY(i) + PAD, night = si === 1;
        let off = G;                                    // 가운데(0)에서 바깥으로 쌓인 거리
        groups.forEach(gr => {
          const gw = gr.keys.length * PW;
          const gx = si === 0 ? xL(0) - off - gw : xR(0) + off;
          off += gw + G;
          const g = gP.append('g').attr('class', 'hp ' + (night ? 'hp-night' : 'hp-day'));
          // 붙은 사진은 높이를 하나로: 폭 합이 묶음 폭(장수×PW)이 되도록 높이를 정하고, 폭은 각 사진 비율대로
          const ks = si === 0 ? gr.keys.slice().reverse() : gr.keys;
          const gh = gw / ks.reduce((a, k) => a + aspectOf(k), 0);
          let cx = gx;
          ks.forEach((k, j) => {
            const w = gh * aspectOf(k);
            g.append('image').attr('href', photoSrc(PHOTO_LIB[k])).attr('x', cx).attr('y', y0)
              .attr('width', w + (j < ks.length - 1 ? 0.6 : 0)).attr('height', gh).attr('preserveAspectRatio', 'xMidYMid slice');
            cx += w;
          });
          g.append('rect').attr('class', 'hp-cover').attr('x', gx - 1).attr('y', y0 - 1).attr('width', gw + 2).attr('height', gh + 2);
          // 장소 이름 (폭이 모자라면 띄어쓰기에서 두 줄로)
          const words = gr.place.split(' '), fs = Math.max(11, Math.min(15, PW / 7.5));
          const lines = words.length > 1 && gr.place.length * fs * 0.95 > gw - 8
            ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [gr.place];
          const t = g.append('text').attr('class', 'hp-label').attr('x', gx + gw / 2).attr('text-anchor', 'middle').attr('font-size', fs)
            .attr('y', y0 + gh / 2 - (lines.length - 1) * fs * 0.6 + fs * 0.35);
          lines.forEach((ln, n) => t.append('tspan').attr('x', gx + gw / 2).attr('dy', n ? fs * 1.2 : 0).text(ln));
        });
      }));
    }

    // 사진 상자
    const gBox = svg.append('g');
    if (SHOW_BLOCKS) [['day', sDay, xL, -1], ['night', sNight, xR, 1]].forEach(([side, sc, x, dir]) => {
      const list = photos[side], rand = rng(zoneId * 977 + (dir > 0 ? 31 : 7));
      const order = list.map((p, i) => [rand(), p]).sort((a, b) => a[0] - b[0]).map(a => a[1]);
      let k = 0;
      // 상자는 일부 줄에만: 밀집도가 높을수록 들어갈 확률↑, 최소 3줄
      const pick = rng(zoneId * 613 + (dir > 0 ? 5 : 2));
      const has = sc.map(v => pick() < 0.22 + 0.5 * (v / 10));
      const want = 3 - has.filter(Boolean).length;
      if (want > 0) sc.map((v, i) => [v, i]).filter(([, i]) => !has[i]).sort((a, b) => b[0] - a[0]).slice(0, want).forEach(([, i]) => { has[i] = true; });
      sc.forEach((v, i) => {
        if (!has[i]) return;
        const y = rowY(i) + 10, h = RH - 20;
        pieces((v / 10) * P - 4, unit, rand).forEach(([at, w]) => {
          const x0 = dir < 0 ? x(0) - 4 - at - w : x(0) + 4 + at;
          if (order.length) {
            gBox.append('image').attr('href', order[k++ % order.length]).attr('x', x0).attr('y', y).attr('width', w).attr('height', h)
              .attr('preserveAspectRatio', 'xMidYMid slice').attr('class', side === 'night' ? 'photo-night' : null);
          } else {
            gBox.append('rect').attr('x', x0).attr('y', y).attr('width', w).attr('height', h).attr('fill', side === 'day' ? '#fff' : '#000');
          }
        });
      });
    });

    // 시간 라벨
    let tOff = null;
    DAY_HOURS.forEach((h, i) => {
      // 낮은 왼쪽, 밤은 오른쪽으로 엇갈리게 — 낮의 '분' 두 숫자 밑에 밤의 '시' 두 숫자가 오도록
      if (!tOff) {
        const m = svg.append('text').attr('class', 'tlabel').text('00:00');
        const el = m.node(); tOff = { off: el.getSubStringLength(0, 3), w: el.getComputedTextLength() }; m.remove();
      }
      const dx = P + CW / 2 - (tOff.off + tOff.w) / 2;
      svg.append('text').attr('class', 'tlabel').attr('x', dx).attr('y', rowY(i) + 4).text(hh(h));
      svg.append('text').attr('class', 'tlabel').attr('x', dx + tOff.off).attr('y', rowY(i) + 21).text(hh(NIGHT_HOURS[i]));
    });

    // 선그래프
    const tip = $('#tip');
    [[sDay, xL, DAY_HOURS], [sNight, xR, NIGHT_HOURS]].forEach(([sc, x, hours]) => {
      const pts = sc.map((v, i) => [x(v), rowY(i)]);
      svg.append('path').attr('class', 'pline').attr('d', d3.line()(pts));
      svg.selectAll(null).data(pts).join('rect').attr('class', 'pt')
        .attr('x', p => p[0] - 4.5).attr('y', p => p[1] - 4.5).attr('width', 9).attr('height', 9)
        .on('pointerenter', (e, p) => {
          const i = pts.indexOf(p), h = hours[i];
          tip.innerHTML = `<b>${hh(h)}</b> · ${fmt(popByZone.get(zoneId)[h])}명<br>밀집도 ${sc[i].toFixed(1)} / 10`;
          tip.style.left = p[0] + 'px'; tip.style.top = p[1] + 'px';
          tip.classList.remove('hidden');
        })
        .on('pointerleave', () => tip.classList.add('hidden'));
    });
  }

  /* ---------- 좌측 패널: 이 권역의 행정동 모자이크 (하루 평균) — 메인 호버 창과 같은 그래픽 ---------- */
  let zprep = null, zbins = null;
  const BIN_Q = [0.07, 0.15, 0.24, 0.34, 0.74, 0.84, 0.95];          // 메인 호버 창과 같은 단계 비율 (연두가 가장 많음)
  function renderZoneMap() {
    const cv = $('#zmap');
    if (!cv || !dongMean) { if (cv) cv.parentElement.style.visibility = 'hidden'; return; }
    // 목표: 그려진 그래픽의 왼쪽 끝 = SEOUL 왼쪽 여백, 오른쪽 끝 = CLOCK 의 K 끝 (= 패널 좌우 여백 안 폭)
    //       세로로 긴 권역은 공간 높이에 맞추고, 남은 공간의 가운데에
    const box = cv.parentElement.getBoundingClientRect();
    const mine = DG.map((d, i) => ({ idx: i, geometry: d.geometry })).filter(o => DG[o.idx].zone.id === zoneId);
    const fc = { type: 'FeatureCollection', features: mine.map(o => ({ type: 'Feature', geometry: o.geometry, properties: {} })) };
    const b0 = d3.geoPath(d3.geoMercator().fitWidth(1000, fc)).bounds(fc);
    const ar = (b0[1][0] - b0[0][0]) / Math.max(1, b0[1][1] - b0[0][1]);
    const seed = zoneId * 101;
    const draw = (W, H) => {                              // W×H 캔버스에 그리고 실제 그린 범위를 돌려줌
      W = Math.round(W); H = Math.round(H);
      const cell = CFG.detailMapCell || Math.max(9, Math.min(16, Math.round(Math.sqrt(W * H) / 17)));
      cv.style.width = W + 'px'; cv.style.height = H + 'px';
      zprep = Mosaic.prepare(mine, W, H, 0);
      const g = Mosaic.gridFor(zprep, cell), vals = [];
      for (let j = 0; j < g.rows; j++) for (let i = 0; i < g.cols; i++) {
        const id = g.ids[j * g.cols + i]; if (id < 0) continue;
        vals.push(Mosaic.value(dongMean[id], g.x0 + i * cell, g.y0 + j * cell, seed));
      }
      vals.sort((a, b) => a - b);
      zbins = BIN_Q.map(p => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] || 0);
      return Mosaic.render(cv, zprep, { style: 'vivid', u: 0, cellRange: [cell, cell], bins: zbins, thresholds: zbins, seed, bg: null, margin: 0, density: i => dongMean[i] }).bbox;
    };
    // 1차: 폭에 맞춰 그려 보고, 실제 그린 폭/높이로 배율을 다시 계산해서 2차로 그림
    let W = box.width, H = W / ar;
    if (H > box.height) { H = box.height; W = H * ar; }
    let bb = draw(W, H);
    if (!isFinite(bb[0])) return;
    let f = box.width / (bb[2] - bb[0]);
    if ((bb[3] - bb[1]) * f > box.height) f = box.height / (bb[3] - bb[1]);
    bb = draw(W * f, H * f);
    const dw = bb[2] - bb[0], dh = bb[3] - bb[1];
    cv.style.left = Math.round((box.width - dw) / 2 - bb[0]) + 'px';   // 그린 범위를 가로 가운데 (폭이 꽉 차면 = 좌우 여백에 딱)
    cv.style.top = Math.round((box.height - dh) / 2 - bb[1]) + 'px';   // 세로 가운데
  }

  function drawLogo() { SeoulLogo.draw($('#logo'), '#0a0a0a'); }

  async function main() {
    buildHead();
    drawLogo();
    if (document.fonts) Promise.all(['500 100px Pretendard', "500 100px 'KoPubWorld Dotum'"].map(f => document.fonts.load(f).catch(() => {}))).then(drawLogo);
    try {
      await loadGeo();
      await Promise.all([loadData(), loadPhotos()]);
      render();
      renderZoneMap();
      renderCredits(); preloadHourPhotos();
      $('#loading').classList.add('hidden');
      let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { render(); renderZoneMap(); drawLogo(); }, 120); });
    } catch (e) {
      console.error(e);
      $('#loading').textContent = '⚠ ' + e.message;
    }
  }
  main();
  window.__detail = { state, get dens() { return densByZone; }, render };
})();
