'use strict';
/* Lift Log video analyzer (experimental). Everything runs on the phone: you tap the plate once, the app follows it
   frame by frame (template matching), works out bar speed per rep from the plate's known size (45 cm), and estimates
   reps in reserve from how fast the last rep moved. Logging RPE on analysed sets calibrates it to you. */

const PLATE_M = .45;                                     // standard 20/25 kg plate diameter
// Typical speed of a true 1RM ("minimal velocity threshold") and how much faster each rep in reserve moves.
const VBT = { squat: { mvt: .30, k: .055 }, bench: { mvt: .17, k: .05 }, deadlift: { mvt: .15, k: .055 }, other: { mvt: .25, k: .055 } };
function liftKind(exId) {
  const n = mainOf(ex(exId)).name.toLowerCase();
  if (/squat|leg press|lunge/.test(n)) return 'squat';
  if (/bench|press|dip|push/.test(n)) return 'bench';
  if (/deadlift|pull|row|rdl|good morning|hip thrust/.test(n)) return 'deadlift';
  return 'other';
}

/* ---------- tracking ---------- */
const TRACK_W = 240;                                         // width of the small frame used for tracking
function grayOf(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114;
  return g;
}
function cutTemplate(g, w, cx, cy, s) {
  const t = new Float32Array(s * s), x0 = Math.round(cx - s / 2), y0 = Math.round(cy - s / 2);
  let m = 0;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const v = g[(y0 + y) * w + x0 + x] || 0; t[y * s + x] = v; m += v; }
  m /= t.length; let n = 0;
  for (let i = 0; i < t.length; i++) { t[i] -= m; n += t[i] * t[i]; }
  return { t, s, n: Math.sqrt(n) || 1 };
}
// Normalised cross-correlation around (px, py); coarse pass every 2 px, then a fine pass.
function matchAt(g, w, h, T, px, py, R, st = 2) {
  const { t, s, n } = T, half = s / 2;
  const score = (cx, cy) => {
    const x0 = Math.round(cx - half), y0 = Math.round(cy - half);
    if (x0 < 0 || y0 < 0 || x0 + s > w || y0 + s > h) return -2;
    let m = 0;
    for (let y = 0; y < s; y++) { const o = (y0 + y) * w + x0; for (let x = 0; x < s; x++) m += g[o + x]; }
    m /= s * s;
    let num = 0, den = 0;
    for (let y = 0; y < s; y++) { const o = (y0 + y) * w + x0, q = y * s; for (let x = 0; x < s; x++) { const v = g[o + x] - m; num += v * t[q + x]; den += v * v; } }
    return num / (n * (Math.sqrt(den) || 1));
  };
  let best = { x: px, y: py, c: -2 };
  for (let dy = -R; dy <= R; dy += st) for (let dx = -R; dx <= R; dx += st) { const c = score(px + dx, py + dy); if (c > best.c) best = { x: px + dx, y: py + dy, c }; }
  const b0 = { ...best }, f = st > 2 ? 2 : 1;
  for (let dy = -f; dy <= f; dy++) for (let dx = -f; dx <= f; dx++) { const c = score(b0.x + dx, b0.y + dy); if (c > best.c) best = { x: b0.x + dx, y: b0.y + dy, c }; }
  return best;
}

/* ---------- maths: reps, speed, RIR ---------- */
// wr: how wide the plate looks compared with its height (1 from the side). Sideways movement shrinks by the same factor.
function analysePath(pts, pxPerM, wr = 1) {
  if (pts.length < 8) return null;
  const sm = pts.map((p, i) => { const a = pts.slice(Math.max(0, i - 2), i + 3); return { t: p.t, x: a.reduce((s, q) => s + q.x, 0) / a.length, y: a.reduce((s, q) => s + q.y, 0) / a.length }; });
  const ym = sm.map(p => p.y / pxPerM), xm = sm.map(p => p.x / pxPerM / Math.max(.3, wr));
  const v = sm.map((p, i) => { const a = sm[Math.max(0, i - 1)], b = sm[Math.min(sm.length - 1, i + 1)]; return b.t > a.t ? -(b.y - a.y) / pxPerM / (b.t - a.t) : 0; });
  // Concentric phases: from when the bar starts rising until it starts coming down again or stops rising for 0.8 s.
  // Following the height (not the speed) keeps a slow grind through a sticking point as one rep.
  const reps = []; let i = 0;
  while (i < v.length) {
    if (v[i] > .05) {
      let j = i, top = -ym[i];
      for (let q = i + 1; q < v.length; q++) {
        const h = -ym[q];
        if (h > top + .003) { top = h; j = q; }
        else if (h < top - .025 || sm[q].t - sm[j].t > .8) break;
      }
      const disp = ym[i] - ym[j], dur = sm[j].t - sm[i].t, peak = Math.max(...v.slice(i, j + 1));
      // Time the rep on the raw points. The first and last few cm are lost in noise, so time 5–25 % and 75–95 % of the
      // way up and extend both ends back to standstill, assuming the bar speeds up and slows down smoothly.
      const lo = Math.max(0, i - 4), hi = Math.min(pts.length - 1, j + 3);
      let yb = -Infinity, yt = Infinity; for (let q = lo; q <= hi; q++) { if (q <= i + 1) yb = Math.max(yb, pts[q].y); if (q >= j - 2) yt = Math.min(yt, pts[q].y); }
      const span = yb - yt, cross = fr => { for (let q = lo + 1; q <= hi; q++) { const f0 = (yb - pts[q - 1].y) / span, f1 = (yb - pts[q].y) / span; if (f1 >= fr && f0 < fr) return pts[q - 1].t + (pts[q].t - pts[q - 1].t) * (fr - f0) / (f1 - f0); } return NaN; };
      const t05 = cross(.05), t25 = cross(.25), t75 = cross(.75), t95 = cross(.95), K = .809;   // √.05 / (√.25 − √.05)
      const T = (t95 + (t95 - t75) * K) - (t05 - (t25 - t05) * K);
      const mcv = T > .1 && isFinite(T) ? Math.min(span / pxPerM / T, .9 * span / pxPerM / (t95 - t05)) : disp / dur;
      if (disp > .12 && dur > .15) reps.push({ mcv, peak, rom: disp, t0: sm[i].t, t1: sm[j].t });
      i = j + 1;
    } else i++;
  }
  const drift = (Math.max(...xm) - Math.min(...xm)) * 100;
  return { reps, drift, path: sm.map(p => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]) };
}
function vbtCal(mainId) {
  const pts = (S.settings.vbt?.[mainId] || []).slice(-12);
  if (pts.length < 3) return null;
  const mx = pts.reduce((a, p) => a + p.v, 0) / pts.length, my = pts.reduce((a, p) => a + p.rir, 0) / pts.length;
  let sxy = 0, sxx = 0; for (const p of pts) { sxy += (p.v - mx) * (p.rir - my); sxx += (p.v - mx) ** 2; }
  if (sxx < 1e-6) return null;
  const b = sxy / sxx; if (b <= 0) return null;
  return { a: my - b * mx, b, n: pts.length };
}
function estimateRir(exId, reps) {
  if (!reps.length) return null;
  const kind = liftKind(exId), P = VBT[kind], last = reps[reps.length - 1].mcv, cal = vbtCal(mainOf(ex(exId)).id);
  let rir, how;
  if (cal) { rir = cal.a + cal.b * last; how = `calibrated with ${cal.n} of your sets`; }
  else {
    let k = P.k;
    if (reps.length >= 3) { const loss = (reps[0].mcv - last) / (reps.length - 1); if (loss > .005) k = Math.min(P.k * 1.5, (2 * k + loss) / 3); }
    rir = (last - P.mvt) / k; how = kind === 'other' ? 'general estimate' : `typical ${kind} speeds`;
  }
  // Without calibration people's true-max speed varies a lot, so only call a set a max when the bar truly stalled.
  if (!cal && rir < 1 && last > P.mvt * .9) rir = 1;
  rir = Math.max(0, Math.min(8, rir));
  return { rir: Math.round(rir * 2) / 2, how, last, kind, range: !cal };
}

/* ---------- screen ---------- */
let AN = null;
function openAnalyzer(vidId) {
  const v = typeof vidId === 'object' ? vidId : VIDS.find(x => x.id === vidId); if (!v) return;
  const url = URL.createObjectURL(v.blob);
  AN = { v, url, phase: 'pick', cx: 0, cy: 0, r: 0, wr: 1, rot: 0, mode: S.settings.vbtMode || 'side', pts: [], stop: false };
  sheet(`<div class="sh-hd"><button class="link" data-a="closeSheet">Close</button><h3>Bar path</h3><span></span></div>
    <div class="sh-body vbt"><div class="vbt-stage"><canvas id="vbt-c"></canvas><video id="vbt-v" muted playsinline preload="auto" src="${url}"></video></div>
    <div id="vbt-ui"></div></div>`, { cls: 'full', onClose: () => { if (AN) { AN.stop = true; URL.revokeObjectURL(AN.url); AN = null; } } });
  const vid = $('#vbt-v');
  vid.addEventListener('loadeddata', async () => {
    // Some recordings don't state their length until the end has been seen once.
    if (!isFinite(vid.duration)) { await new Promise(res => { vid.ondurationchange = () => isFinite(vid.duration) && res(); vid.currentTime = 1e7; setTimeout(res, 3000); }); vid.ondurationchange = null; await new Promise(res => { vid.onseeked = res; vid.currentTime = 0; }); vid.onseeked = null; }
    if (!AN) return;
    setupStage(); if (v.analysis) showResult(v.analysis); else pickUI();
  }, { once: true });
  vid.addEventListener('seeked', () => AN && AN.phase === 'pick' && drawFrame());
  vid.load();
}
function setupStage() {
  const vid = $('#vbt-v'), c = $('#vbt-c'), vw = vid.videoWidth, vh = vid.videoHeight;
  const maxW = c.parentElement.clientWidth, maxH = Math.min(innerHeight * .55, 520);
  const k = Math.min(maxW / vw, maxH / vh);
  c.width = Math.round(vw * k); c.height = Math.round(vh * k); c.style.width = c.width + 'px'; c.style.height = c.height + 'px';
  AN.k = k; AN.sk = TRACK_W / vw; AN.sh = Math.round(vh * AN.sk);
  AN.small = document.createElement('canvas'); AN.small.width = TRACK_W; AN.small.height = AN.sh;
  AN.sctx = AN.small.getContext('2d', { willReadFrequently: true });
  if (!AN.r) AN.r = Math.round(c.height / 8);
  c.onpointerdown = e => { if (AN.phase !== 'pick') return; const r = c.getBoundingClientRect(); AN.cx = (e.clientX - r.left) * c.width / r.width; AN.cy = (e.clientY - r.top) * c.height / r.height; drawFrame(); haptic(); pickUI(); };
  drawFrame();
}
function drawFrame(path) {
  const c = $('#vbt-c'), vid = $('#vbt-v'); if (!c || !vid) return;
  const x = c.getContext('2d'); x.drawImage(vid, 0, 0, c.width, c.height);
  const acc = getComputedStyle(document.documentElement).getPropertyValue('--acc').trim() || '#fff';
  if (AN.phase === 'pick' && AN.cx) {
    const ang = AN.mode === 'angle', ro = ang ? AN.rot * Math.PI / 180 : 0;
    if (ang) { const L = c.height; x.save(); x.setLineDash([6, 6]); x.strokeStyle = 'rgba(255,255,255,.75)'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(AN.cx - Math.sin(ro) * L, AN.cy + Math.cos(ro) * L); x.lineTo(AN.cx + Math.sin(ro) * L, AN.cy - Math.cos(ro) * L); x.stroke(); x.restore(); }
    x.strokeStyle = acc; x.lineWidth = 2.5; x.beginPath(); x.ellipse(AN.cx, AN.cy, AN.r * (ang ? AN.wr : 1), AN.r, ro, 0, Math.PI * 2); x.stroke(); x.beginPath(); x.arc(AN.cx, AN.cy, 3, 0, Math.PI * 2); x.fillStyle = acc; x.fill();
  }
  const pts = path || AN.pts;
  if (pts.length > 1) {
    const f = AN.k / AN.sk; x.strokeStyle = '#ff9f0a'; x.lineWidth = 3; x.lineJoin = 'round'; x.beginPath();
    pts.forEach((p, i) => { const px = (p.x ?? p[0]) * f, py = (p.y ?? p[1]) * f; i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke();
  }
}
function pickUI() {
  const vid = $('#vbt-v'), d = vid.duration || 0;
  const ang = AN.mode === 'angle';
  $('#vbt-ui').innerHTML = `${seg('vbtMode', [['side', 'Side view · most accurate'], ['angle', 'Angled or tilted']], AN.mode, 'sm')}
    <p class="muted hint">${AN.cx ? `Make the ${ang ? 'oval' : 'circle'} match the plate, then start.` : 'Move to the start of the set, then tap the centre of the plate.'} ${liftKind(AN.v.exId) === 'bench' ? 'Bench: film at bench height, from outside the rack so the uprights don\'t cover the plate. ' : ''}${ang ? 'If the phone was tilted, turn the dashed line until it follows something straight up and down, like the rack. Speed is about 5–10% less precise than straight from the side.' : 'Film straight from the side with the phone still and the whole plate visible.'}</p>
    <p class="label">Position in video</p><input type="range" class="range" id="vbt-t" min="0" max="${d.toFixed(2)}" step="0.03" value="${vid.currentTime}">
    ${AN.cx ? `<p class="label">Plate ${ang ? 'height' : 'size'}</p><input type="range" class="range" id="vbt-r" min="8" max="${Math.round($('#vbt-c').height / 2.5)}" value="${AN.r}">` : ''}
    ${AN.cx && ang ? `<p class="label">Plate width <span class="muted" id="vbt-ang">${angTxt()}</span></p><input type="range" class="range" id="vbt-w" min="25" max="200" value="${Math.round(AN.wr * 100)}">` : ''}
    ${AN.cx && ang ? `<p class="label">Straight up <span class="muted" id="vbt-rv">${rotTxt()}</span></p><input type="range" class="range" id="vbt-rot" min="-30" max="30" step="0.5" value="${AN.rot}">` : ''}
    <button class="big-btn" data-a="vbtStart" ${AN.cx ? '' : 'disabled'}>Track the bar</button>`;
  $('#vbt-t').oninput = e => { vid.currentTime = +e.target.value; };
  if ($('#vbt-r')) $('#vbt-r').oninput = e => { AN.r = +e.target.value; drawFrame(); };
  if ($('#vbt-rot')) $('#vbt-rot').oninput = e => { AN.rot = +e.target.value; $('#vbt-rv').textContent = rotTxt(); drawFrame(); };
  if ($('#vbt-w')) $('#vbt-w').oninput = e => { AN.wr = +e.target.value / 100; $('#vbt-ang').textContent = angTxt(); drawFrame(); };
}
async function vbtTrack() {
  const vid = $('#vbt-v'); AN.phase = 'track'; AN.pts = []; AN.stop = false; AN.lostAt = 0;
  $('#vbt-ui').innerHTML = `<div class="vbt-prog"><i id="vbt-p"></i></div><p class="muted hint center" id="vbt-msg">Following the plate…</p><button class="big-btn ghost" data-a="vbtStop">Stop here</button>`;
  const sc = AN.sk / AN.k, small = AN.sctx;
  const grab = () => { small.drawImage(vid, 0, 0, TRACK_W, AN.sh); return grayOf(small, TRACK_W, AN.sh); };
  let px = AN.cx * sc, py = AN.cy * sc;
  const wr = AN.mode === 'angle' ? AN.wr : 1;
  const side = Math.max(12, Math.min(48, Math.round(AN.r * Math.min(1, wr * 1.3) * sc * 1.6)));
  let g = grab(), T = cutTemplate(g, TRACK_W, px, py, side), lost = 0;
  const T0 = { t: T.t.slice(), s: T.s, n: T.n };
  const t0 = vid.currentTime; AN.pts.push({ t: t0, x: px, y: py });
  AN.pxPerM = (AN.r * 2 * sc) / PLATE_M;
  const dt = 1 / 30;
  const step = t => {
    g = grab();
    const R = Math.max(8, Math.round(side * .6));
    // Match against both the first look of the plate (never drifts) and a slowly updated one (handles blur and lighting).
    const m0 = matchAt(g, TRACK_W, AN.sh, T0, px, py, R), m1 = matchAt(g, TRACK_W, AN.sh, T, px, py, R);
    let m = m0.c >= m1.c - .05 ? m0 : m1;
    if (m.c < .5) { const w = matchAt(g, TRACK_W, AN.sh, T0, px, py, side * 3); if (w.c > m.c) m = w; }   // fast move or a skipped frame
    // A jump faster than 3.5 m/s is not the bar: it latched onto something else (an upright, a hand).
    const last = AN.pts[AN.pts.length - 1], jump = Math.hypot(m.x - last.x, m.y - last.y) / AN.pxPerM / Math.max(dt, t - last.t);
    if (m.c < .45 || jump > 3.5) {
      lost++;
      // Hidden for a moment (rack upright, spotter): look for the plate across the whole frame.
      if (lost > 2) { const w = matchAt(g, TRACK_W, AN.sh, T0, TRACK_W / 2, AN.sh / 2, Math.max(TRACK_W, AN.sh), 4); if (w.c > .6) { m = w; } else return lost < 90; }
      else return true;
    }
    lost = 0; px = m.x; py = m.y; AN.pts.push({ t, x: px, y: py });
    if (m.c > .75) { const N = cutTemplate(g, TRACK_W, px, py, side); for (let i = 0; i < T.t.length; i++) T.t[i] = T.t[i] * .9 + N.t[i] * .1; let n = 0; for (const v of T.t) n += v * v; T.n = Math.sqrt(n) || 1; }
    drawFrame(); const p = $('#vbt-p'); if (p) p.style.width = `${Math.min(100, (t - t0) / ((vid.duration - t0) || 1) * 100).toFixed(0)}%`;
    return true;
  };
  // Step through the video by seeking: slower than playing but works the same everywhere and never skips frames.
  for (let t = t0 + dt; t < vid.duration && !AN?.stop; t += dt) {
    await new Promise(res => { vid.onseeked = res; vid.currentTime = t; });
    if (!AN) return;
    if (!step(t)) { AN.lostAt = t; break; }
  }
  vid.onseeked = null;
  if (!AN) return;
  finishTrack();
}
async function finishTrack() {
  const wr = AN.mode === 'angle' ? AN.wr : 1, ro = AN.mode === 'angle' ? AN.rot * Math.PI / 180 : 0;
  const turn = (x, y, a) => ({ x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) });
  const A = analysePath(ro ? AN.pts.map(p => ({ t: p.t, ...turn(p.x, p.y, -ro) })) : AN.pts, AN.pxPerM, wr);
  if (A && ro) A.path = A.path.map(([x, y]) => { const p = turn(x, y, ro); return [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]; });
  if (!A || !A.reps.length) {
    const t0 = AN.pts[0]?.t || 0, rise = AN.pts.length ? (Math.max(...AN.pts.map(p => p.y)) - Math.min(...AN.pts.map(p => p.y))) / AN.pxPerM * 100 : 0;
    const why = AN.lostAt && AN.lostAt - t0 < 4 ? `Lost the plate ${fmtN(AN.lostAt - t0, 1)} s in — make sure it isn't hidden behind the rack or a hand.`
      : rise < 12 ? `The plate only moved ${Math.round(rise)} cm — check the circle sits on the plate and is the right size.` : 'Try starting just before the first rep and tapping the centre of the plate.';
    AN.phase = 'pick'; AN.pts = []; pickUI(); $('#vbt-ui').insertAdjacentHTML('afterbegin', `<div class="card ana-card warn"><p class="ana-t">No reps found</p><p class="ana-s">${why}</p></div>`); return;
  }
  const est = withHistory(AN.v, estimateRir(AN.v.exId, A.reps));
  const res = { ...A, est, k: AN.k, sk: AN.sk, at: Date.now(), mode: AN.mode, angle: wr !== 1 ? Math.round(Math.acos(Math.min(wr, 1 / wr)) * 180 / Math.PI) : 0, rot: ro ? AN.rot : 0 };
  AN.v.analysis = res; if (!AN.v.tmp) await DB.putVideo(AN.v).catch(() => {});
  maybeCalibrate(AN.v, res);
  showResult(res);
}
// Find the set this video belongs to and its logged effort.
function setOfVideo(v) {
  const w = S.workouts.find(x => x.id === v.workoutId) || (S.active?.id === v.workoutId ? S.active : null); if (!w) return null;
  for (const e of w.exercises) for (const s of e.sets) if (s.id === v.setId) return { w, e, s };
  return null;
}
// Speed alone can be far off (wrong circle, fast lifter). When the set's weight is known, your own best says how many reps
// were possible, so a heavy top set can't come out as an easy one.
function withHistory(v, est) {
  const f = est?.range && setOfVideo(v); if (!f) return est;
  const w = num(f.s.w), r = num(f.s.r); if (!(w > 0 && r > 0)) return est;
  const from = Date.now() - 183 * DAY;
  const best = maxOf(S.workouts.filter(y => y.start >= from).flatMap(y => y.exercises.filter(e => e.exId === f.e.exId).flatMap(e => e.sets.filter(s => s.id !== f.s.id && working(s) && num(s.r) <= 10))), s => e1rm(num(s.w) || 0, num(s.r)));
  if (!(best > 0)) return est;
  let can = 0; while (can < 25 && e1rm(w, can + 1) <= best) can++;
  const hist = Math.max(0, Math.min(8, can - r));
  if (Math.abs(hist - est.rir) < 2) return est;
  return { ...est, rir: Math.round((est.rir + 3 * hist) / 4 * 2) / 2, how: 'speed compared with your best lifts' };
}
function maybeCalibrate(v, res) {
  const f = setOfVideo(v); if (!f || !res.est) return;
  const rpe = rpeOf({ e: f.s.e, et: f.e.et }); if (!isFinite(rpe)) return;
  const id = mainOf(ex(v.exId)).id;
  S.settings.vbt = S.settings.vbt || {};
  const list = (S.settings.vbt[id] = (S.settings.vbt[id] || []).filter(p => p.vid !== v.id));
  list.push({ vid: v.id, v: Math.round(res.est.last * 1000) / 1000, rir: 10 - rpe }); save();
  res.calibrated = true;
}
// Typical bar travel per lift. Well outside this, the plate circle was probably the wrong size, so speeds are off too.
const ROM_OK = { squat: [.35, .95], bench: [.18, .6], deadlift: [.35, .8], other: [.12, 1.2] };
function showResult(r) {
  AN.phase = 'done'; drawFrame(r.path.map(([x, y]) => ({ x, y })));
  const rom = r.reps.map(x => x.rom).sort((a, b) => a - b)[r.reps.length >> 1], [lo, hi] = ROM_OK[liftKind(AN.v.exId)];
  const romWarn = rom < lo || rom > hi;
  const f = setOfVideo(AN.v), est = r.est, maxV = Math.max(...r.reps.map(x => x.peak), .1);
  const logged = f && isFinite(rpeOf({ e: f.s.e, et: f.e.et }));
  const eLo = est ? Math.max(0, est.rir - 1) : 0, eHi = est ? est.rir + 1 : 0, far = est && est.rir > 4;   // far from failure, speed says little
  const head = !est ? '' : far ? 'Too fast to judge the effort' : est.range ? `Roughly RPE ${fmtN(Math.max(5, 10 - eHi))}–${fmtN(10 - eLo)} · ${fmtN(eLo)}–${fmtN(eHi)} reps left`
    : `About RPE ${fmtN(10 - est.rir)} · ${fmtN(est.rir)} rep${est.rir === 1 ? '' : 's'} left`;
  const nCal = (S.settings.vbt?.[mainOf(ex(AN.v.exId)).id] || []).length;
  $('#vbt-ui').innerHTML = `${est ? `<div class="card ana-card"><p class="ana-t">${I.target} ${head}</p>
      <p class="ana-s">Last rep moved at ${fmtN(est.last, 2)} m/s (${est.how}). ${far ? 'That looks like an easy set. If it felt heavy, the circle probably didn’t match the plate, so the speed is off. Track again, or rate the set yourself.' : ''} ${r.mode === 'angle' && (r.angle || r.rot) ? `Filmed ${r.angle ? `at about ${r.angle}°` : 'tilted'}, so speeds are roughly ±10%.` : ''}${far ? '' : ' Treat it as a rough guide.'}</p></div>` : ''}
    <div class="stats three"><div class="stat"><div class="k">Reps</div><div class="v">${r.reps.length}</div></div>
      <div class="stat"><div class="k">Best rep</div><div class="v">${fmtN(Math.max(...r.reps.map(x => x.mcv)), 2)}</div><div class="d">m/s average</div></div>
      <div class="stat"><div class="k">Bar drift</div><div class="v">${fmtN(r.drift, 0)}</div><div class="d">cm sideways${r.mode === 'angle' ? ', corrected' : ''}</div></div></div>
    ${romWarn ? `<div class="card ana-card warn"><p class="ana-t">Check the plate size</p><p class="ana-s">The bar moved ${Math.round(rom * 100)} cm per rep, which is unusual for this lift. Speeds scale with the circle you drew, so tap Track again and match it closely to the plate's outer edge.</p></div>` : ''}
    <div class="card list">${r.reps.map((x, i) => `<div class="mbar static"><span>Rep ${i + 1}</span><span class="bar"><i style="width:${(x.mcv / maxV * 100).toFixed(0)}%"></i></span><b>${fmtN(x.mcv, 2)}</b></div>`).join('')}</div>
    <p class="muted hint">Average upward speed per rep, in m/s. The bar travelled about ${Math.round(rom * 100)} cm per rep. Speed dropping a lot from the first rep to the last means you were close to failure.${r.calibrated || logged ? ' Your logged RPE on this set was saved to calibrate future estimates.' : ''}</p>
    ${f && !logged && est && est.rir <= 4 ? `<button class="big-btn" data-a="vbtUse">Log ${f.e.et === 'RIR' ? `${fmtN(est.rir)} RIR` : `RPE ${fmtN(10 - est.rir)}`} on this set</button>` : ''}
    ${est && !f && !r.felt ? `<div class="card ana-card"><p class="ana-t">How hard did it feel?</p><p class="ana-s">Tell it once in a while and the estimate learns your speeds${nCal < 3 ? ` (${nCal} of 3 sets so far)` : ''}.</p>
      <div class="chip-row wrap">${['6', '7', '8', '8.5', '9', '9.5', '10'].map(v => `<button class="chip" data-a="vbtFelt" data-v="${v}">RPE ${v}</button>`).join('')}</div></div>` : ''}
    ${r.felt ? `<p class="muted hint">You rated it RPE ${r.felt}. Saved to calibrate future estimates.</p>` : ''}
    <button class="big-btn ghost" data-a="vbtAgain">Track again</button>`;
}
// Narrower than tall: the phone was turned to the side. Wider than tall: it was tilted up or down.
function angTxt() {
  const w = AN.wr, a = Math.round(Math.acos(Math.min(w, 1 / w)) * 180 / Math.PI);
  if (a < 3) return '· straight on';
  return `· ${w < 1 ? 'turned to the side' : 'tilted up or down'} about ${a}°${a > 60 ? ' — too steep, results will be off' : ''}`;
}
function rotTxt() { const r = AN.rot; return Math.abs(r) < .5 ? '· level' : `· turned ${Math.abs(r)}°`; }
const VBT_ACTIONS = {
  vbtMode(el) { AN.mode = el.dataset.v; S.settings.vbtMode = AN.mode; save(); if (AN.mode === 'side') AN.wr = 1; else if (AN.wr === 1) AN.wr = .7; drawFrame(); pickUI(); },
  vbtOpen(el) { openAnalyzer(el.dataset.id); },
  vbtFelt(el) {
    const r = AN?.v.analysis; if (!r?.est) return;
    const id = mainOf(ex(AN.v.exId)).id, rpe = +el.dataset.v;
    S.settings.vbt = S.settings.vbt || {};
    (S.settings.vbt[id] = S.settings.vbt[id] || []).push({ vid: (AN.v.tmp ? 'q' : AN.v.id) + r.at, v: Math.round(r.est.last * 1000) / 1000, rir: 10 - rpe });
    r.felt = rpe; r.est = estimateRir(AN.v.exId, r.reps); save(); haptic(); showResult(r);
  },
  vbtLift(el) { UI.vbtLift = el.dataset.v; for (const b of el.parentElement.children) { const on = b === el; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); } },
  vbtPick() {
    const M = sbdMains(), k = M[UI.vbtLift] ? UI.vbtLift : ['s', 'b', 'd'].find(x => M[x]); if (!k) return;
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'video/*';
    inp.onchange = () => { const f = inp.files[0]; if (f) openAnalyzer({ id: 'tmp', tmp: true, exId: M[k].id, blob: f }); };
    inp.click();
  },
  vbtStart() { vbtTrack(); },
  vbtStop() { if (AN) AN.stop = true; },
  vbtAgain() { AN.phase = 'pick'; AN.pts = []; AN.cx = 0; delete AN.v.analysis; drawFrame(); pickUI(); },
  vbtUse() {
    const f = setOfVideo(AN.v), est = AN.v.analysis?.est; if (!f || !est) return;
    if (f.e.et === 'off') f.e.et = 'RPE';
    f.s.e = String(f.e.et === 'RIR' ? est.rir : 10 - est.rir); save(); toast('Saved on the set'); showResult(AN.v.analysis);
  },
};
