'use strict';
/* 3.8: week plan on Train and month calendar in History. */

/* ---------- week plan ---------- */
const WD = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const dayAdd = (t, n) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
const mondayOf = t => { const d = new Date(t); return dayAdd(d, -((d.getDay() + 6) % 7)); };
// { days: { 0: programId, … } repeats every week; weeks: { monday: { 2: programId or '' } } holds changes to one week }
const planOf = () => (S.settings.plan = S.settings.plan || { days: {}, weeks: {} });
const progOf = id => S.programs.find(p => p.id === id) || null;
const hasPlan = () => { const p = S.settings.plan; return !!p && (Object.values(p.days).some(progOf) || Object.values(p.weeks[isoDay(mondayOf(Date.now()))] || {}).some(progOf)); };
function plannedOn(d, key) { const p = planOf(), o = p.weeks[key]?.[d]; return progOf(o !== undefined ? o : p.days[d]); }
function setWeekDay(d, id) {
  const p = planOf(), key = isoDay(mondayOf(Date.now()));
  for (const k of Object.keys(p.weeks)) if (k < key) delete p.weeks[k];   // old exceptions are no use any more
  const w = p.weeks[key] = p.weeks[key] || {};
  if ((p.days[d] || '') === id) delete w[d]; else w[d] = id;
  if (!Object.keys(w).length) delete p.weeks[key];
}
function weekState() {
  const mon = mondayOf(Date.now()), key = isoDay(mon), today = (new Date().getDay() + 6) % 7;
  return { key, today, days: WD.map((name, d) => {
    const iso = isoDay(dayAdd(mon, d));
    return { d, name, date: dayAdd(mon, d).getDate(), prog: plannedOn(d, key), done: S.workouts.filter(w => isoDay(w.start) === iso) };
  }) };
}
function weekCard() {
  if (!S.programs.length) return '';
  if (!hasPlan()) return `<button class="card plan-empty" data-a="openPlan"><span class="row-main"><span class="row-t">Plan your week</span><span class="row-s">Pick a program for each day</span></span>${I.chevR}</button>`;
  const W = weekState(), t = W.days[W.today];
  const cell = o => {
    const past = o.d < W.today, label = o.done.length ? o.done[0].name : o.prog?.name || '';
    return `<button class="wk-d ${o.d === W.today ? 'today' : ''} ${o.done.length ? 'trained' : o.prog ? past ? 'missed' : 'planned' : ''}" data-a="planDay" data-d="${o.d}" aria-label="${o.name}${o.done.length ? ', trained' : ''}${label ? ', ' + esc(label) : ', rest'}">
      <span class="wk-l">${o.name[0]}</span><span class="wk-c">${o.done.length ? I.check : o.date}</span><span class="wk-n">${esc(label)}</span></button>`;
  };
  const next = W.days.find(o => o.d > W.today && o.prog && !o.done.length);
  const later = next ? `Next: ${esc(next.prog.name)}, ${next.d === W.today + 1 ? 'tomorrow' : next.name}` : 'Nothing more planned this week';
  const line = t.done.length ? `<span class="row-main"><span class="row-t">Done for today</span><span class="row-s">${later}</span></span>`
    : t.prog ? `<span class="row-main"><span class="row-s">Today</span><span class="row-t">${esc(t.prog.name)}</span></span><button class="pill" data-a="startProgram" data-id="${t.prog.id}">Start</button>`
    : `<span class="row-main"><span class="row-t">Rest day</span><span class="row-s">${later}</span></span>`;
  return `<div class="card wk"><div class="wk-row">${W.days.map(cell).join('')}</div><div class="wk-now">${line}</div></div>`;
}
function openPlan() {
  const p = planOf();
  sheet(`<div class="sh-hd"><span></span><h3>Week plan</h3><button class="link strong" data-a="closeSheet">Done</button></div>
    <div class="sh-body"><p class="muted hint">Repeats every week. To move or skip a workout in just one week, tap the day on Train.</p>
    <div class="card list">${WD.map((n, d) => `<div class="row plan-row"><span class="row-main"><span class="row-t">${n}</span></span><select class="select inline" data-plan="${d}" aria-label="${n}"><option value="">Rest</option>${S.programs.map(g => `<option value="${g.id}" ${p.days[d] === g.id ? 'selected' : ''}>${esc(g.name || 'Untitled')}</option>`).join('')}</select></div>`).join('')}</div>
    ${Object.keys(p.days).length ? '<button class="big-btn ghost danger" data-a="clearPlan">Clear the plan</button>' : ''}</div>`, { onClose: () => { save(); render(); } });
}
document.addEventListener('change', e => {
  const d = e.target.dataset?.plan; if (d === undefined) return;
  const p = planOf(), key = isoDay(mondayOf(Date.now()));
  if (e.target.value) p.days[d] = e.target.value; else delete p.days[d];
  if (p.weeks[key]) { delete p.weeks[key][d]; if (!Object.keys(p.weeks[key]).length) delete p.weeks[key]; }
  save(); haptic();
});

/* ---------- calendar ---------- */
const CAL_IC = '<rect x="3.8" y="5" width="16.4" height="15" rx="3"/><path d="M3.8 9.8h16.4M8 3v4M16 3v4"/>';
const LIST_IC = '<path d="M8.5 6.5h12M8.5 12h12M8.5 17.5h12M4 6.5h.01M4 12h.01M4 17.5h.01"/>';
const histCal = () => { try { return localStorage.getItem('histCal') === '1'; } catch { return !!UI.histCal; } };
const calToggle = () => `<button class="icon-btn" data-a="histView" aria-label="${histCal() ? 'Show as list' : 'Show as calendar'}">${svgIcon(histCal() ? LIST_IC : CAL_IC, 22)}</button>`;
function monthCal() {
  const now = new Date(), off = UI.calOff || 0, first = new Date(now.getFullYear(), now.getMonth() + off, 1), n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const by = {}; for (const w of S.workouts) (by[isoDay(w.start)] = by[isoDay(w.start)] || []).push(w);
  const oldest = S.workouts.reduce((m, w) => Math.min(m, w.start), Date.now()), lead = (first.getDay() + 6) % 7;
  let cells = '', count = 0;
  for (let d = 1; d <= n; d++) {
    const iso = isoDay(new Date(first.getFullYear(), first.getMonth(), d)), ws = by[iso] || [], today = iso === isoDay(Date.now()) ? 'today' : '';
    count += ws.length;
    const pos = d === 1 ? ` style="grid-column:${lead + 1}"` : '';
    cells += ws.length ? `<button class="mc-d on ${today}"${pos} data-a="calDay" data-iso="${iso}" aria-label="${d}, ${esc(ws.map(w => w.name).join(', '))}"><b>${d}</b><span>${esc(ws[0].name)}</span>${ws.length > 1 ? `<i>+${ws.length - 1}</i>` : ''}</button>`
      : `<div class="mc-d ${today}"${pos}><b>${d}</b></div>`;
  }
  return `<div class="card mc"><div class="mc-hd"><button class="icon-btn sm" data-a="calMove" data-d="-1" aria-label="Previous month" ${first <= oldest ? 'disabled' : ''}>${I.chevL}</button>
      <div><b>${fmtDate(first, { month: 'long', year: 'numeric' })}</b><span>${count ? `${count} workout${count > 1 ? 's' : ''}` : 'No workouts'}</span></div>
      <button class="icon-btn sm" data-a="calMove" data-d="1" aria-label="Next month" ${off >= 0 ? 'disabled' : ''}>${I.chevR}</button></div>
    <div class="mc-wd">${WD.map(d => `<span>${d[0]}</span>`).join('')}</div><div class="mc-g">${cells}</div></div>
    ${off < 0 ? '<button class="link block" data-a="calMove" data-d="0">Back to this month</button>' : ''}`;
}

const PLAN_ACTIONS = {
  openPlan,
  async clearPlan() { if (!await confirmSheet('Clear', { title: 'Clear the week plan?', msg: 'Your programs and workouts are kept.' })) return; S.settings.plan = { days: {}, weeks: {} }; save(); render(); },
  async planDay(el) {
    const W = weekState(), o = W.days[+el.dataset.d], items = [];
    for (const w of o.done) items.push({ label: `Open ${w.name}`, run: () => push({ v: 'workout', id: w.id }) });
    if (o.prog && !o.done.length) {
      items.push({ label: `Start ${o.prog.name}${o.d === W.today ? '' : ' now'}`, run: () => startWorkout('', o.prog.id, o.prog.items) });
      items.push({ label: 'Move to another day this week', run: async () => {
        const to = W.days.filter(x => x.d !== o.d && !x.done.length && x.d >= W.today);
        if (!to.length) { toast('No free days left this week'); return; }
        const i = await actionSheet(to.map(x => ({ label: x.name + (x.prog ? ` (swap with ${x.prog.name})` : '') })), { title: `Move ${o.prog.name}` });
        if (i < 0) return;
        const other = to[i].prog?.id || ''; setWeekDay(to[i].d, o.prog.id); setWeekDay(o.d, other); save(); render(); toast(`Moved to ${to[i].name}, this week only`);
      } });
      items.push({ label: 'Skip this week', run: () => { setWeekDay(o.d, ''); save(); render(); toast(`${o.name} is a rest day this week`); } });
    } else if (!o.done.length && o.d >= W.today) items.push({ label: 'Add a program this week', run: async () => {
      const i = await actionSheet(S.programs.map(p => ({ label: p.name || 'Untitled' })), { title: o.name }); if (i >= 0) { setWeekDay(o.d, S.programs[i].id); save(); render(); }
    } });
    if (planOf().weeks[W.key]?.[o.d] !== undefined) items.push({ label: 'Back to the normal plan', run: () => { setWeekDay(o.d, planOf().days[o.d] || ''); save(); render(); } });
    items.push({ label: 'Edit the weekly plan', run: openPlan });
    const i = await actionSheet(items, { title: o.name }); if (i >= 0) items[i].run();
  },
  histView() { const v = !histCal(); UI.histCal = v; try { localStorage.setItem('histCal', v ? '1' : '0'); } catch {} UI.calOff = 0; render(); },
  calMove(el) { const d = +el.dataset.d; UI.calOff = d ? Math.min(0, (UI.calOff || 0) + d) : 0; render(); },
  async calDay(el) {
    const ws = S.workouts.filter(w => isoDay(w.start) === el.dataset.iso).sort((a, b) => a.start - b.start);
    const i = ws.length > 1 ? await actionSheet(ws.map(w => ({ label: `${w.name}, ${fmtTime(w.start)}` }))) : 0;
    if (ws[i]) push({ v: 'workout', id: ws[i].id });
  },
};
