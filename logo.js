/* ============================================================
 *  SEOUL O’CLOCK 로고 (캔버스): SEOUL(세로) · O’(크게) · CLOCK(아래)
 *  글자 "잉크" 기준으로 SEOUL 왼쪽 여백 = CLOCK 오른쪽 여백. 메인·상세 페이지 공용
 *    SeoulLogo.draw(canvas, color)
 * ============================================================ */
const SeoulLogo = (() => {
  const LOGO_F = "Pretendard, 'Apple SD Gothic Neo', system-ui, sans-serif";
  const LOGO_AP = "'KoPubWorld Dotum', 'KoPubWorldDotum', Pretendard, sans-serif";   // ’ 만 KoPubWorld 돋움
  function draw(cv, color = '#fff') {
    if (!cv) return;
    const W = cv.parentElement.clientWidth, H = cv.parentElement.clientHeight, dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); g.fillStyle = color; g.textBaseline = 'alphabetic';
    const mt = (t, f) => { g.font = f; const m = g.measureText(t); return { l: m.actualBoundingBoxLeft, r: m.actualBoundingBoxRight, a: m.actualBoundingBoxAscent, d: m.actualBoundingBoxDescent }; };
    const GAP = 12;
    // SEOUL — 시계방향 90° 회전, 로고 높이에 꽉 맞춤
    let m = mt('SEOUL', `500 100px ${LOGO_F}`);
    const s1 = H / (m.l + m.r) * 100;
    m = mt('SEOUL', `500 ${s1}px ${LOGO_F}`);
    g.save(); g.translate(m.d, m.l); g.rotate(Math.PI / 2); g.fillText('SEOUL', 0, 0); g.restore();
    const x0 = m.a + m.d + GAP;
    // CLOCK — 남은 폭에 꽉 맞춤, 바닥 정렬
    let c = mt('CLOCK', `500 100px ${LOGO_F}`);
    const s2 = (W - x0) / (c.l + c.r) * 100;
    c = mt('CLOCK', `500 ${s2}px ${LOGO_F}`);
    g.fillText('CLOCK', x0 + c.l, H - c.d);
    // O’ — CLOCK 위 남은 공간 가운데
    const areaH = H - c.d - c.a - GAP * 1.3, areaW = W - x0, kern = 0.03;
    let o = mt('O', `500 100px ${LOGO_F}`), ap = mt('’', `500 100px ${LOGO_AP}`);
    // ’ 의 오른쪽 끝 = CLOCK 의 K 오른쪽 끝 (폭에 맞춤, 단 높이가 모자라면 높이에 맞춤)
    const O_SCALE = 0.93;   // O’ 크기 (1 = 칸에 꽉). 오른쪽 끝은 항상 K 에 맞춤
    const s3 = O_SCALE * Math.min(areaH / (o.a + o.d) * 100, areaW / ((o.l + o.r) + kern * 100 + (ap.l + ap.r)) * 100);
    o = mt('O', `500 ${s3}px ${LOGO_F}`); ap = mt('’', `500 ${s3}px ${LOGO_AP}`);
    const O_ONLY = 0.94;   // O 만 조금 작게 (’ 크기·위치는 그대로)
    const so = s3 * O_ONLY, oo = mt('O', `500 ${so}px ${LOGO_F}`);
    const apX = W - (ap.l + ap.r);                                      // ’ 오른쪽 끝 = K 오른쪽 끝
    const base = (areaH - (o.a + o.d)) / 2 + o.a;                       // 원래 O 기준선
    const O_RAISE = 0.05;   // O’ 를 위로 올리는 정도 (남은 높이 대비 비율, 0 = 가운데)
    const oBase = Math.max(oo.a, base - (o.a - oo.a) / 2 - areaH * O_RAISE);   // 위로 올리되 로고 위쪽 밖으로는 안 나가게
    const O_SHIFT = -0.55;   // 0 = 원래 큰 O 자리의 왼쪽 끝, 0.5 = 가운데. 작을수록 왼쪽
    const oX = apX - kern * s3 - (o.l + o.r) + ((o.l + o.r) - (oo.l + oo.r)) * O_SHIFT;
    g.font = `500 ${so}px ${LOGO_F}`; g.fillText('O', oX + oo.l, oBase);
    g.font = `500 ${s3}px ${LOGO_AP}`; g.fillText('’', apX + ap.l, oBase - oo.a + ap.a);
  }
  return { draw };
})();
