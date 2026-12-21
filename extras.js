'use strict';
/* 3.6: weight-and-time exercises, duplicate clean-up, library overview, tappable graphs and the plus/minus bar. */

/* ---------- exercises logged as weight and time ---------- */
const isHold = x => x.kind === 'hold';
const noReps = x => isCardio(x) || isHold(x);            // no 1RM or volume from these
const labelKind = x => isCardio(x) ? true : isHold(x) ? 'hold' : false;
const fmtSecs = s => { s = Math.round(num(s) || 0); return s < 60 ? s + ' s' : fmtClock(s); };
// A hold is a record when no earlier hold was at least as heavy and at least as long.
const beatsHolds = (s, prior) => prior.length > 0 && !prior.some(p => (num(p.w) || 0) >= (num(s.w) || 0) && num(p.r) >= num(s.r));
function holdPages(sess) {
  return [
    { key: 'hold', label: 'Longest hold', unit: 's', note: 'Longest set each session', pts: seriesOf(sess, ws => maxOf(ws, s => num(s.r) || 0)) },
    { key: 'top', label: 'Top weight', unit: 'kg', note: 'Heaviest weight held', pts: seriesOf(sess, ws => maxOf(ws, s => num(s.w) || 0)) },
    { key: 'dur', label: 'Total time', unit: 's', note: 'All working sets', pts: seriesOf(sess, ws => ws.reduce((a, s) => a + (num(s.r) || 0), 0)) }];
}
// Stopwatch on the next set that isn't done yet.
// It lives in the workout, so it survives a reload and can't outlive its set.
function curHold() {
  const h = S.active?.hold;
  return h && S.active.exercises.some(e => e.sets.some(s => s.id === h.sid && !s.done)) ? h : null;
}
function stopHold(s) { s.r = String(Math.max(1, Math.round((Date.now() - S.active.hold.t) / 1000))); delete S.active.hold; }
function holdTimer(e, s, ei, si) {
  const h = curHold();
  if (h?.sid === s.id) return `<button class="hold-btn on" data-a="holdStop" data-ei="${ei}" data-si="${si}">${I.timer}<span data-since="${h.t}">0:00</span>&nbsp;· Stop</button>`;
  if (h || e.sets.find(y => !y.done) !== s) return '';
  return `<button class="hold-btn" data-a="holdStart" data-ei="${ei}" data-si="${si}">${I.timer}Start stopwatch</button>`;
}

/* ---------- duplicate exercises ---------- */
const nameKey = x => x.name.trim().toLowerCase().replace(/\s+/g, ' ') + '|' + (x.kind || '');
function useStats() {
  const c = {};
  for (const w of S.workouts) for (const id of new Set(w.exercises.filter(e => e.sets.some(performed)).map(e => e.exId))) {
    const u = c[id] = c[id] || { n: 0, last: 0 }; u.n++; u.last = Math.max(u.last, w.start);
  }
  return c;
}
function findDups() {
  const by = {}, use = useStats(), inProg = new Set(S.programs.flatMap(p => p.items.map(i => i.exId)));
  for (const x of S.exercises) if (!x.archived) (by[nameKey(x)] = by[nameKey(x)] || []).push(x);
  return Object.entries(by).filter(([, l]) => l.length > 1).map(([key, l]) => {
    const list = l.map(x => ({ x, n: use[x.id]?.n || 0, last: use[x.id]?.last || 0, prog: inProg.has(x.id) }))
      .sort((a, b) => b.n - a.n || b.prog - a.prog || b.last - a.last);
    const keep = list.find(o => o.x.id === UI.dupKeep?.[key])?.x.id || list[0].x.id;
    return { key, list, keep, simple: list.every(o => o.x.id === keep || !o.n) };
  }).sort((a, b) => a.list[0].x.name.localeCompare(b.list[0].x.name));
}
// Follow merged exercises to the one that was kept.
function aliasOf(id) {
  const seen = new Set(); let x = S.exercises.find(e => e.id === id);
  while (x?.into && !seen.has(x.id)) { seen.add(x.id); const n = S.exercises.find(e => e.id === x.into); if (!n) break; x = n; }
  return x ? x.id : id;
}
// Point everything at the kept exercise. Also run after a sync, since another device may still use the old one.
function applyAliases() {
  // Two devices merged the same pair in opposite directions: bring one copy back, the same one on every device.
  for (const x of S.exercises) {
    const ring = []; let y = x;
    while (y?.into && !ring.includes(y)) { ring.push(y); y = S.exercises.find(e => e.id === y.into); }
    if (!y?.into) continue;
    const keep = ring.slice(ring.indexOf(y)).sort((a, b) => a.id < b.id ? -1 : 1)[0];
    delete keep.into; keep.archived = false;
  }
  if (!S.exercises.some(x => x.into)) return false;
  let hit = false;
  const fix = (o, k) => { const n = aliasOf(o[k]); if (n !== o[k]) { o[k] = n; hit = true; } };
  for (const w of [...S.workouts, ...(S.active ? [S.active] : [])]) for (const e of w.exercises) fix(e, 'exId');
  for (const p of S.programs) for (const i of p.items) fix(i, 'exId');
  for (const e of S.events || []) if (e.scope === 'exercise' && e.ref) fix(e, 'ref');
  for (const x of S.exercises) if (x.parent && !x.into) { fix(x, 'parent'); if (x.parent === x.id) delete x.parent; }
  for (const v of VIDS) { const n = aliasOf(v.exId); if (n !== v.exId) { v.exId = n; DB.putVideo(v).catch(() => {}); } }
  return hit;
}
// The copies stay behind as hidden markers, so a sync can't bring them back.
function mergeInto(keepId, dropIds) {
  const keep = S.exercises.find(x => x.id === keepId); if (!keep) return;
  for (const id of dropIds) {
    const d = S.exercises.find(x => x.id === id); if (!d || id === keepId) continue;
    if (d.note && d.note !== keep.note) keep.note = keep.note ? keep.note + '\n' + d.note : d.note;
    if (!keep.et && d.et) keep.et = d.et;   // RPE or RIR
    if (!keep.parent && d.parent && d.parent !== keepId && !S.exercises.some(x => x.parent === keepId)) keep.parent = d.parent;
    if (!keep.m.p.length && !keep.m.s.length) keep.m = cloneM(d.m);
    const cal = S.settings.vbt;
    if (cal?.[id]) { cal[keepId] = (cal[keepId] || []).concat(cal[id]); delete cal[id]; }
    d.archived = true; d.into = keepId;
  }
  applyAliases();
}
// Both sides changed: keep everything, but a merged copy stays merged whichever side did it.
function mergeExercises(remote, local) {
  const r = new Map((remote || []).map(x => [x.id, x]));
  return mergeById(remote, local).map(x => { const o = r.get(x.id); return !x.into && o?.into ? o : x; });
}
// Two devices can each have made the same exercise with its own id. Fold them together instead of listing both.
function foldNewTwins(remote, localIds) {
  const rIds = new Set((remote || []).map(x => x.id)), fam = x => x.parent ? nameKey(ex(x.parent)) : '';   // same name under another lift is another exercise
  for (const x of S.exercises.filter(y => !y.archived && localIds.has(y.id) && !rIds.has(y.id))) {
    const twin = S.exercises.find(y => !y.archived && rIds.has(y.id) && !localIds.has(y.id) && nameKey(y) === nameKey(x) && fam(y) === fam(x));
    if (twin) mergeInto(twin.id, [x.id]);
  }
}
function dupBanner() {
  const n = findDups().length;
  return n ? `<button class="card dup-card" data-a="openDups"><span class="row-main"><span class="row-t">${n} exercise${n > 1 ? 's are' : ' is'} listed more than once</span><span class="row-s">See which to keep and clean up</span></span>${I.chevR}</button>` : '';
}
function dupBody() {
  const D = findDups(), easy = D.filter(d => d.simple), extra = easy.reduce((a, d) => a + d.list.length - 1, 0);
  if (!D.length) return '<div class="empty">No duplicates left.</div>';
  const card = d => `<div class="card list dup"><p class="dup-t">${esc(d.list[0].x.name)}</p>${d.list.map(o => `<button class="row" data-a="dupKeep" data-key="${esc(d.key)}" data-id="${o.x.id}" aria-pressed="${o.x.id === d.keep}">
      <span class="tick ${o.x.id === d.keep ? 'on' : ''}">${I.check}</span><span class="row-main"><span class="row-t">${o.n ? sessionsText(o.n) : 'Never logged'}</span>
      <span class="row-s">${[o.last ? 'Last ' + fmtDate(o.last, { day: 'numeric', month: 'short', year: 'numeric' }) : '', o.prog ? 'In a program' : '', o.x.parent ? 'Variation of ' + esc(ex(o.x.parent).name) : '', esc(secOf(o.x)?.name || '')].filter(Boolean).join(' · ')}</span></span>
      <span class="dup-s">${o.x.id === d.keep ? 'Keep' : o.n ? 'Merge' : 'Remove'}</span></button>`).join('')}
      ${d.simple ? '' : `<button class="add-set" data-a="dupMerge" data-key="${esc(d.key)}">Merge history into the one I keep</button>`}</div>`;
  const hard = D.filter(d => !d.simple);
  return `${easy.length ? `<button class="big-btn" data-a="dupClean">Remove ${extra} unused cop${extra > 1 ? 'ies' : 'y'}</button><p class="muted hint">Only copies you've never logged are removed. Programs that use them switch to the one you keep.</p>` : ''}
    ${hard.length ? `<div class="sec-hd"><h2>Logged on both</h2></div><p class="muted hint">Pick the one to keep. Its history will include the sessions from the other.</p>${hard.map(card).join('')}` : ''}
    ${easy.length ? `<div class="sec-hd"><h2>Unused copies</h2></div>${easy.map(card).join('')}` : ''}`;
}
function openDups() {
  sheet(`<div class="sh-hd"><span></span><h3>Duplicates</h3><button class="link strong" data-a="closeSheet">Done</button></div><div class="sh-body" id="dup-body">${dupBody()}</div>`, { cls: 'full' });
}
async function dupRun(list) {
  if (!UI.dupSafe) {
    const c = await actionSheet([{ label: 'Save a backup first' }, { label: 'Continue without' }], { title: 'Save a backup?', msg: 'Cleaning up changes your history and programs, and can’t be undone.' });
    if (c < 0) { openDups(); return; }
    if (c === 0 && !await exportData()) { openDups(); toast('No backup saved, nothing changed'); return; }
    UI.dupSafe = true;
    if (c === 0) { openDups(); toast('Tap again to clean up'); return; }
  }
  for (const d of list) mergeInto(d.keep, d.list.map(o => o.x.id).filter(id => id !== d.keep));
  recomputeAllPRs(); markActivePRs(); save(); render(); openDups();
  toast(`${list.length} exercise${list.length > 1 ? 's' : ''} cleaned up`);
}

/* ---------- library: folding and small graphs ---------- */
const libSecs = (() => { try { return new Set(JSON.parse(localStorage.getItem('libSecs')) || ['s-sbd']); } catch { return new Set(['s-sbd']); } })();
const keepLibSecs = () => { try { localStorage.setItem('libSecs', JSON.stringify([...libSecs])); } catch {} };
// Best result per session in the last 3 months, for every exercise at once.
function sparkData() {
  const from = Date.now() - 91 * DAY, out = {};
  for (const w of S.workouts) {
    if (w.start < from) continue;
    const best = {};
    for (const e of w.exercises) {
      const x = ex(e.exId);
      for (const s of e.sets) if (working(s)) { const v = noReps(x) ? num(s.r) : num(s.w) > 0 ? e1rm(num(s.w), num(s.r)) : num(s.r); if (v > (best[e.exId] || 0)) best[e.exId] = v; }
    }
    for (const id in best) (out[id] = out[id] || []).push([w.start, best[id]]);
  }
  for (const id in out) out[id].sort((a, b) => a[0] - b[0]);
  return out;
}
function spark(p) {
  if (!p || p.length < 2) return '';
  const W = 52, H = 22, t0 = p[0][0], t1 = p.at(-1)[0], vs = p.map(q => q[1]), lo = Math.min(...vs), hi = Math.max(...vs);
  const xy = p.map(([t, v]) => [2 + (t - t0) / (t1 - t0 || 1) * (W - 4), hi === lo ? H / 2 : 3 + (1 - (v - lo) / (hi - lo)) * (H - 6)].map(n => n.toFixed(1)).join(' '));
  return `<svg class="spark ${vs.at(-1) > vs[0] ? 'up' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Last 3 months"><path d="M${xy.join('L')}"/></svg>`;
}

/* ---------- graphs: tap a point ---------- */
function chartTap(svg, ev) {
  const data = JSON.parse(svg.dataset.pts), r = svg.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * CW;
  const d = data.reduce((a, b) => Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a);
  const card = svg.closest('.chart-card'), sel = $('.sel', svg);
  sel.setAttribute('cx', d[0]); sel.setAttribute('cy', d[1]); sel.style.opacity = 1;
  let box = $('.pt-info', card);
  if (!box) { box = document.createElement('div'); box.className = 'pt-info'; $('.chart-slot', card).after(box); }
  const val = card.dataset.vol ? fmtVol(d[3]) : `${fmtN(d[3])} ${card.dataset.unit}`;
  box.innerHTML = `<span class="row-main"><span class="row-t">${val}</span><span class="row-s">${fmtDate(d[2], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}${d[5] ? ' · ' + esc(d[5]) : ''}</span></span>${d[4] ? `<button class="link" data-a="openWorkout" data-id="${d[4]}">Open workout</button>` : ''}`;
  haptic();
}

/* ---------- plus and minus while logging weight ---------- */
// "50+2.5+1.25" → 53.75. Plain numbers are left exactly as typed.
function calcVal(v) {
  const s = String(v).replace(/,/g, '.').replace(/−/g, '-');
  if (!/[+-]/.test(s)) return v;
  const parts = s.match(/[+-]?\s*(\d+\.?\d*|\.\d+)/g); if (!parts) return '';
  return String(Math.max(0, Math.round(parts.reduce((a, p) => a + parseFloat(p.replace(/\s/g, '')), 0) * 1000) / 1000));
}
let calcIn = null, calcSet = null, calcWas = '';
const calcBar = document.createElement('div');
calcBar.id = 'calcbar'; calcBar.setAttribute('role', 'toolbar'); calcBar.setAttribute('aria-label', 'Add to the weight');
calcBar.innerHTML = `<div class="cb-out" aria-live="polite"></div><div class="cb-keys">${[['-', '−'], ['+', '+'], ['+1.25', '+1.25'], ['+2.5', '+2.5'], ['+5', '+5']].map(([k, l]) => `<button type="button" data-k="${k}">${l}</button>`).join('')}<button type="button" class="cb-done" data-k="done">Done</button></div>`;
document.body.appendChild(calcBar);
function placeCalc() {
  const vv = window.visualViewport;
  calcBar.style.bottom = (vv ? Math.max(0, innerHeight - vv.height - vv.offsetTop) : 0) + 'px';
}
function showCalc() {
  const v = calcIn.value, sum = /[+\-−]/.test(v);
  $('.cb-out', calcBar).textContent = sum ? `${v.replace(/-/g, '−').replace(/([+−])/g, ' $1 ')} = ${calcVal(v) || 0} kg` : '';
}
// The set's weight includes the gym pin, so a newly typed weight gets it added, unless the pin is already in the number.
function commitCalc() {
  let v = calcVal(calcIn.value);
  if (calcSet.pin && num(v) > 0 && v !== calcWas) {
    const p = pinKg(), q = (num(v) - p) * 4;
    if (Math.abs(q - Math.round(q)) > .01) { v = String(Math.round((num(v) + p) * 1000) / 1000); calcSet.w = v; save(); }
  }
  calcIn.value = calcWas = v;
}
// Ticking or finishing can happen while the field still has focus.
document.addEventListener('click', e => { if (calcIn?.isConnected && e.target !== calcIn && !calcBar.contains(e.target)) commitCalc(); }, true);
document.addEventListener('focusin', e => {
  if (!e.target.matches('.set-row input[data-bind$=":w"]') || !e.target.getAttribute('aria-label').startsWith('Weight')) return;
  calcIn = e.target; calcWas = calcIn.value; const p = calcIn.dataset.bind.split(':'); calcSet = getW(p[1]).exercises[+p[2]].sets[+p[3]]; placeCalc(); showCalc(); calcBar.classList.add('on');
});
document.addEventListener('focusout', e => {
  if (e.target !== calcIn) return;
  commitCalc(); calcIn = null; calcBar.classList.remove('on');
});
document.addEventListener('input', e => { if (e.target === calcIn) showCalc(); });
window.visualViewport?.addEventListener('resize', placeCalc);
window.visualViewport?.addEventListener('scroll', placeCalc);
calcBar.addEventListener('pointerdown', e => e.preventDefault());     // keep the keyboard open
calcBar.addEventListener('mousedown', e => e.preventDefault());
calcBar.addEventListener('click', e => {
  const k = e.target.closest('button')?.dataset.k; if (!k || !calcIn) return;
  if (k === 'done') { calcIn.blur(); return; }
  let v = calcIn.value.trim() || calcIn.placeholder || '';
  v = v.replace(/[+\-−]$/, '');
  calcIn.value = v ? v + k : k.replace(/^[+-]/, '');
  calcIn.dispatchEvent(new Event('input', { bubbles: true }));
  calcIn.focus(); calcIn.setSelectionRange(calcIn.value.length, calcIn.value.length); calcIn.scrollLeft = 9999; haptic();
});

// A redraw can take the field away without a focusout.
const dropCalc = () => { if (calcIn && !calcIn.isConnected) { calcIn = null; calcBar.classList.remove('on'); } };
document.addEventListener('click', () => setTimeout(dropCalc, 0));
setInterval(dropCalc, 1000);

/* ---------- actions ---------- */
function removeEx(k, ei) {
  const w = getW(k), [gone] = w.exercises.splice(ei, 1); if (!gone) return;
  const after = () => { if (k === 'a') { recomputeRests(w); markActivePRs(); } else { recomputeRests(w); recomputeAllPRs(); } save(); render(); };
  const left = gone.ss ? w.exercises.filter(y => y.ss === gone.ss) : [], alone = left.length === 1 ? left[0] : null;
  if (alone) delete alone.ss;
  after();
  toast(`${ex(gone.exId).name} removed from this workout`, () => { w.exercises.splice(ei, 0, gone); if (alone) alone.ss = gone.ss; after(); });
}
const EXTRA_ACTIONS = {
  openDups, chartTap,
  removeEx(el) { removeEx(el.dataset.w, +el.dataset.ei); },
  dupKeep(el) { UI.dupKeep = Object.assign({}, UI.dupKeep, { [el.dataset.key]: el.dataset.id }); $('#dup-body').innerHTML = dupBody(); },
  dupClean() { dupRun(findDups().filter(d => d.simple)); },
  dupMerge(el) { dupRun(findDups().filter(d => d.key === el.dataset.key)); },
  libSec(el) { const id = el.dataset.id; libSecs.has(id) ? libSecs.delete(id) : libSecs.add(id); keepLibSecs(); $('#lib-list').innerHTML = libList(); },
  libAll() { const any = S.sections.some(s => libSecs.has(s.id)); if (any) libSecs.clear(); else for (const s of S.sections) libSecs.add(s.id); keepLibSecs(); $('#lib-list').innerHTML = libList(); },
  holdStart(el) { S.active.hold = { sid: S.active.exercises[+el.dataset.ei].sets[+el.dataset.si].id, t: Date.now() }; haptic(); save(true); render(); },
  holdStop(el) { const s = S.active.exercises[+el.dataset.ei].sets[+el.dataset.si]; stopHold(s); haptic(); markActivePRs(); save(); render(); },
};
