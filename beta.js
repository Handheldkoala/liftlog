'use strict';
/* 3.7: beta features (Settings → Beta) and RPE/RIR per exercise or section. Everything in BETAS is off unless switched on. */
const BETAS = [
  ['workout', 'Sets first in History', 'An old workout opens with your sets. Stats and muscles sit under More.'],
  ['analyze', 'One Analyze page', 'Progress and Analyzer together, with your total on top.'],
  ['profile', 'Tidier Profile', 'Account on one line. Feedback moves to Settings.'],
  ['sort', 'Cleaner History', 'Sorting sits behind one button.'],
  ['effort', 'One-tap RPE', 'Pick RPE or RIR from buttons when you tick a set. Rest time shows in one place.'],
  ['newex', 'Shorter New exercise', 'Name, section and muscles first. The rest is under More.'],
];
const beta = k => !!S.settings.beta && S.settings.betaOff?.[k] !== true;
function betaBox() {
  const on = !!S.settings.beta;
  return `<div class="card list"><div class="row"><span class="row-main"><span class="row-t">Beta features</span><span class="row-s">Try new ideas before they're final</span></span>${sw(on, 'betaAll', '')}</div>
    ${on ? BETAS.map(([k, t, s]) => `<div class="row"><span class="row-main"><span class="row-t">${t}</span><span class="row-s wrap">${s}</span></span>${sw(beta(k), 'betaOne', k)}</div>`).join('') : ''}</div>
    <p class="muted hint">${on ? 'Switch each one on or off to compare. Your data is the same either way.' : 'Off by default. Switching it on only changes how things look, never your data.'}</p>`;
}

/* ---------- RPE or RIR: exercise, main lift, section, what you last used, then the default ---------- */
const ET_OPTS = [['', 'Default'], ['RPE', 'RPE'], ['RIR', 'RIR'], ['off', 'Off']];
const etName = t => t === 'off' ? 'Off' : t;
function lastEt(x) {
  for (const o of sessionsFor(x.id)) { const s = o.sets.find(y => y.e !== '' && y.e != null && y.et !== 'off'); if (s) return s.et; }
  return '';
}
function etFor(x) {
  if (isCardio(x)) return 'off';
  return x.et || (x.parent && ex(x.parent).et) || secOf(x)?.et || lastEt(x) || S.settings.effort;
}
// The running workout follows along, except where effort is already logged.
function refreshEts() { for (const e of S.active?.exercises || []) if (!e.sets.some(s => s.e)) e.et = etFor(ex(e.exId)); }
function effortBody() {
  const own = S.exercises.filter(x => !x.archived && x.et && !isCardio(x)).sort((a, b) => a.name.localeCompare(b.name));
  return `<p class="muted hint">Choose for a whole section. “Default” uses what you last logged on the exercise, or else ${etName(S.settings.effort)}.</p>
    ${S.sections.filter(s => S.exercises.some(x => x.sec === s.id && !x.archived && !isCardio(x) && !packOff(x))).map(s => `<p class="label">${esc(s.name)}</p><div class="seg" role="tablist">${ET_OPTS.map(([v, l]) => `<button role="tab" aria-selected="${(s.et || '') === v}" class="${(s.et || '') === v ? 'on' : ''}" data-a="secEt" data-id="${s.id}" data-v="${v}">${l}</button>`).join('')}</div>`).join('')}
    ${own.length ? `<p class="label">Exercises with their own choice</p><div class="card list">${own.map(x => `<button class="row" data-a="exEt" data-id="${x.id}"><span class="row-main"><span class="row-t">${esc(x.name)}</span></span><span class="row-v">${etName(x.et)}</span>${I.chevR}</button>`).join('')}</div>` : ''}
    <p class="muted hint">A choice on one exercise beats its section. Set it from the ⋯ menu in a workout, or by editing the exercise.</p>`;
}
function openEffort() {
  sheet(`<div class="sh-hd"><span></span><h3>RPE or RIR</h3><button class="link strong" data-a="settings">Done</button></div><div class="sh-body" id="eff-body">${effortBody()}</div>`, { cls: 'full', onClose: () => render() });
}

/* ---------- beta: one-tap effort ---------- */
const effortScale = et => et === 'RIR' ? ['0', '1', '2', '3', '4', '5'] : ['6', '7', '7.5', '8', '8.5', '9', '9.5', '10'];
function effortCell(e, s, ei, si) {
  return `<button class="eff-cell ${s.e ? '' : 'unset'}" data-a="effOpen" data-ei="${ei}" data-si="${si}" aria-label="${e.et}${s.e ? ' ' + esc(s.e) : ', not set'}">${s.e ? esc(s.e) : '–'}</button>`;
}
function effortChips(e, s, ei, si) {
  if (UI.effPick !== s.id) return '';
  return `<div class="eff-row" role="group" aria-label="${e.et}">${effortScale(e.et).map(v => `<button class="${num(s.e) === +v ? 'on' : ''}" data-a="effSet" data-ei="${ei}" data-si="${si}" data-v="${v}">${v}</button>`).join('')}</div>`;
}

/* ---------- beta: workout page, Analyze, Profile, History ---------- */
function workoutMore(w, stats) {
  const open = UI.moreW === w.id, prs = wPRs(w);
  return `<button class="card sum-line" data-a="betaMore" data-id="${w.id}" aria-expanded="${open}"><span>${fmtDur(w.end - w.start)} · ${fmtVol(wVolume(w))} · ${wSets(w)} sets${prs ? ` · ${prs} PR${prs > 1 ? 's' : ''}` : ''}</span><span class="sum-more ${open ? 'open' : ''}">${open ? 'Less' : 'More'}${I.chevD}</span></button>${open ? stats + workoutOverview(w) : ''}`;
}
function foldSec(k, title, body) {
  const open = UI.anaOpen?.[k];
  return `<button class="grp-t fold ${open ? 'open' : ''}" data-a="anaFold" data-k="${k}" aria-expanded="${!!open}"><span>${title}</span>${I.chevR}</button>${open ? body : ''}`;
}
function analyzeBeta(p) {
  const M = sbdMains(), b = {}; for (const k of ['s', 'b', 'd']) b[k] = M[k] ? bestRecent(M[k].id)?.v || 0 : 0;
  const tot = b.s + b.b + b.d, A = S.workouts.length < 3 ? null : analyzerParts();
  const total = tot ? `<button class="card sum-total" data-a="goRanks"><span class="row-main"><span class="k">Your total</span><span class="v">${fmtN(tot, 0)} kg</span><span class="row-s">${['s', 'b', 'd'].filter(k => b[k]).map(k => `${LIFT_NAMES[k].split(' ')[0]} ${fmtN(b[k], 0)}`).join(' · ')}</span></span>${I.chevR}</button>` : '';
  return `${total}${A ? A.dir + A.recov + A.next : ''}
    <div class="sec-hd"><h2>Progress</h2></div>${p.top}
    <div class="sec-hd"><h2>Details</h2></div>
    ${foldSec('muscles', 'Weekly sets per muscle', p.muscles)}
    ${A ? (A.bal ? foldSec('bal', 'Big three balance', A.bal) : '') + foldSec('cons', 'Consistency', A.cons) + foldSec('effort', 'Rep ranges and effort', A.effort) : ''}
    ${foldSec('video', 'Video', vbtCard())}
    ${p.events}`;
}
function accountLine() {
  const r = Sync.rec;
  if (!r) return `<button class="card acct-line" data-a="acctSheet"><span class="avatar">${I.person}</span><span class="row-main"><span class="row-t">Sign in to back up</span><span class="row-s">Your data is only on this phone</span></span>${I.chevR}</button>`;
  const who = r.name || r.email || 'Signed in';
  return `<button class="card acct-line" data-a="acctSheet"><span class="avatar">${esc(who.trim()[0].toUpperCase())}</span><span class="row-main"><span class="row-t">${esc(who)}</span><span class="row-s" data-sync-label>${esc(Sync.label())}</span></span>${I.chevR}</button>`;
}
const SORTS = [['new', 'Newest first'], ['old', 'Oldest first'], ['long', 'Longest first'], ['vol', 'Most volume first']];
function histTools() {
  return `<div class="hist-tools">${searchBox('histQ', UI.histQ, 'Search workouts or exercises')}<button class="icon-btn ${UI.histSort !== 'new' ? 'on' : ''}" data-a="sortMenu" aria-label="Sort workouts">${svgIcon('<path d="M7 5v14M3.8 15.8L7 19l3.2-3.2M13 7h7.5M13 12h5.5M13 17h3.5"/>', 22)}</button></div>
    ${UI.histSort !== 'new' ? `<p class="muted hint">${SORTS.find(s => s[0] === UI.histSort)[1]}</p>` : ''}`;
}

const BETA_ACTIONS = {
  betaAll() { S.settings.beta = !S.settings.beta; save(); haptic(); $('#beta-box').innerHTML = betaBox(); fbRow(); render(); },
  betaOne(el) { const k = el.dataset.k; S.settings.betaOff = Object.assign({}, S.settings.betaOff, { [k]: beta(k) }); save(); haptic(); $('#beta-box').innerHTML = betaBox(); fbRow(); render(); },
  openEffort,
  secEt(el) { const s = S.sections.find(y => y.id === el.dataset.id); if (el.dataset.v) s.et = el.dataset.v; else delete s.et; refreshEts(); save(); haptic(); $('#eff-body').innerHTML = effortBody(); },
  async exEt(el) {
    const x = ex(el.dataset.id), i = await actionSheet(ET_OPTS.map(([, l]) => ({ label: l === 'Default' ? 'Follow the section' : l })), { title: x.name });
    if (i >= 0) { if (ET_OPTS[i][0]) x.et = ET_OPTS[i][0]; else delete x.et; refreshEts(); save(); }
    openEffort();
  },
  editEt(el) { UI.edit.et = el.dataset.v; pickSeg(el); },
  effOpen(el) { const s = S.active.exercises[+el.dataset.ei].sets[+el.dataset.si]; UI.effPick = UI.effPick === s.id ? null : s.id; render(); },
  effSet(el) { const s = S.active.exercises[+el.dataset.ei].sets[+el.dataset.si], v = el.dataset.v; s.e = num(s.e) === +v ? '' : v; UI.effPick = null; haptic(); markActivePRs(); save(); render(); },
  betaMore(el) { UI.moreW = UI.moreW === el.dataset.id ? null : el.dataset.id; render(); },
  anaFold(el) { const k = el.dataset.k; UI.anaOpen = Object.assign({}, UI.anaOpen, { [k]: !UI.anaOpen?.[k] }); render(); },
  async sortMenu() { const i = await actionSheet(SORTS.map(([k, l]) => ({ label: (k === UI.histSort ? '✓ ' : '') + l })), { title: 'Sort workouts' }); if (i >= 0) { UI.histSort = SORTS[i][0]; render(); } },
  async acctSheet() {
    if (!Sync.rec) { sheet(`<div class="sh-hd"><span></span><h3>Sign in</h3><button class="link strong" data-a="closeSheet">Done</button></div><div class="sh-body"><p class="muted hint">Sign in to back up your training and see it on your PC. Videos stay on this phone.</p>${signInButtons()}</div>`); return; }
    const i = await actionSheet([{ label: 'Sync now' }, { label: 'Sign out', danger: true }], { title: Sync.rec.name || Sync.rec.email || 'Account', msg: Sync.rec.name ? Sync.rec.email || '' : '' });
    if (i === 0) A.syncNow(); else if (i === 1) A.signOut();
  },
  openFeedback() { sheet(`<div class="sh-hd"><span></span><h3>Feedback</h3><button class="link strong" data-a="closeSheet">Done</button></div><div class="sh-body fb-sheet">${feedbackCard()}</div>`); },
};
const pickSeg = el => { for (const b of el.parentElement.children) { const on = b === el; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); } };
const fbRowHtml = () => beta('profile') ? `<p class="label">Feedback</p><div class="card list"><button class="row" data-a="openFeedback"><span class="row-main"><span class="row-t">Send feedback</span><span class="row-s">An idea or a problem, straight to the developer</span></span>${I.chevR}</button></div>` : '';
const fbRow = () => { const el = $('#fb-row'); if (el) el.innerHTML = fbRowHtml(); };
