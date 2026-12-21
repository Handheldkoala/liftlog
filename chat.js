'use strict';
/* 3.9: messages, program sharing, comments and the bell.
   Cloud layout: chats/{cid} = { members, names, group, name, by, last } · chats/{cid}/msgs/{mid} · chats/{cid}/imgs/{mid}
                 profiles/{uid}/comments/{id}
   A direct chat's id is the two user ids in order, so there is only ever one per pair.
   Everything read from the cloud was written by someone else: escape it, and rebuild programs field by field. */

const GROUP_MAX = 12, MSG_MAX = 2000;
const tsMs = t => t?.toMillis ? t.toMillis() : 0;
const str = (v, n) => typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, n) : '';
const MSG_IC = '<path d="M20.5 11.5c0 4-3.8 7-8.5 7-1 0-2-.1-2.9-.4L4.5 20l1.3-3.6A6.7 6.7 0 013.5 11.5c0-4 3.8-7 8.5-7s8.5 3 8.5 7z"/>';
const BELL_IC = '<path d="M6.2 10.3a5.8 5.8 0 0111.6 0c0 5 2 6.2 2 6.2H4.2s2-1.2 2-6.2zM10 19.5a2.2 2.2 0 004 0"/>';

// What friends publish ends up inside our own page, so numbers must be numbers and ids plain.
function cleanProfile(p) {
  const n = v => (isFinite(+v) ? +v : 0), id = v => str(v, 60).replace(/[^\w-]/g, '');
  return { name: str(p.name, 60), code: id(p.code), total: n(p.total), month: n(p.month), since: n(p.since),
    best: Object.fromEntries(['s', 'b', 'd'].filter(k => p.best?.[k]).map(k => [k, n(p.best[k])])),
    rank: p.rank ? { n: n(p.rank.n), name: str(p.rank.name, 40), total: n(p.rank.total) } : null,
    recent: (Array.isArray(p.recent) ? p.recent : []).slice(0, 15).map(r => ({ id: id(r.id), name: str(r.name, 80), start: n(r.start), dur: n(r.dur), sets: n(r.sets), vol: n(r.vol), prs: n(r.prs),
      lines: (Array.isArray(r.lines) ? r.lines : []).slice(0, 8).map(l => ({ n: str(l.n, 80), i: id(l.i), s: str(l.s, 60), pr: !!l.pr })) })) };
}

const Chat = {
  list: null, err: '', off: null, offMsgs: null,
  cid: '', to: '', msgs: [], limit: 50,
  get me() { return Sync.rec?.uid; },
  dmId(uid) { return [this.me, uid].sort().join('_'); },
  get(cid) { return this.list?.find(c => c.id === cid) || null; },
  // Live list of my chats, only while the app is on screen.
  async listen() {
    if (this.off || this.starting || !Social.on || document.hidden) return;
    this.starting = true;
    try {
      const { fs, db } = await Social.fb(), who = this.me;
      if (document.hidden || !Social.on) return;
      this.off = fs.onSnapshot(fs.query(fs.collection(db, 'chats'), fs.where('members', 'array-contains', who)), q => {
        this.err = '';
        this.list = q.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })).filter(c => Array.isArray(c.members)).sort((a, b) => tsMs(b.last?.ts) - tsMs(a.last?.ts));
        if (this.cid) { const c = this.get(this.cid); if (c) { this.seen(c); chatHead(); } else if (!this.to) chatClose(); }
        refreshSocial();
      }, e => { this.off = null; this.err = e.code === 'permission-denied' ? 'Messages aren’t switched on in the cloud yet' : 'Could not load messages'; refreshSocial(); });
    } catch (e) { this.err = e.message || 'Could not load messages'; }
    finally { this.starting = false; }
  },
  stop() { this.off?.(); this.off = null; this.offMsgs?.(); this.offMsgs = null; },
  reset() { this.stop(); this.list = null; this.err = ''; if (this.cid) chatClose(); },
  seen(c) {
    const t = tsMs(c.last?.ts), seen = S.settings.seen = S.settings.seen || {};
    if (document.hidden || !(t > (seen[c.id] || 0))) return;
    seen[c.id] = t; save();
  },
  unread(c) { return !!c.last && c.last.by !== this.me && tsMs(c.last.ts) > (S.settings.seen?.[c.id] || 0); },
  async listenMsgs() {
    this.offMsgs?.(); this.offMsgs = null;
    const cid = this.cid; if (!cid || !this.get(cid)) return;
    const { fs, db } = await Social.fb(); if (cid !== this.cid || document.hidden) return;
    this.offMsgs?.();
    this.offMsgs = fs.onSnapshot(fs.query(fs.collection(db, `chats/${cid}/msgs`), fs.orderBy('ts', 'desc'), fs.limit(this.limit)), q => {
      if (cid !== this.cid) return;
      this.full = q.docs.length >= this.limit;
      this.msgs = q.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })).reverse(); chatBody();
    }, () => { if (cid === this.cid) toast('Could not load this chat'); });
  },
  // A direct chat is created the first time something is sent in it.
  async ensure(cid, uid) {
    if (this.get(cid)) return;
    const { fs, db } = await Social.fb(), members = [this.me, uid].sort();
    try { await fs.setDoc(fs.doc(db, 'chats/' + cid), { members, names: { [this.me]: Social.name.slice(0, 60), [uid]: friendName(uid).slice(0, 60) }, group: false, name: '', by: this.me }); }
    catch (e) { if (e.code !== 'permission-denied') throw e; }   // already there: the send below decides
  },
  async send(cid, uid, m, img) {
    if (!navigator.onLine) throw new Error('You’re offline');
    if (uid) await this.ensure(cid, uid);
    const { fs, db } = await Social.fb(), ref = fs.doc(fs.collection(db, `chats/${cid}/msgs`)), b = fs.writeBatch(db), ts = fs.serverTimestamp();
    b.set(ref, { by: this.me, k: m.k, t: m.t || '', ...(m.d ? { d: m.d } : {}), ...(m.th ? { th: m.th } : {}), ts });
    if (img) b.set(fs.doc(db, `chats/${cid}/imgs/${ref.id}`), { by: this.me, data: img });
    b.update(fs.doc(db, 'chats/' + cid), { last: { by: this.me, k: m.k, t: (m.t || '').slice(0, 120), ts } });
    await b.commit();
  },
  async newGroup(name, uids) {
    const { fs, db } = await Social.fb(), ref = fs.doc(fs.collection(db, 'chats'));
    await fs.setDoc(ref, { members: [this.me], names: { [this.me]: Social.name.slice(0, 60) }, group: true, name: name.slice(0, 60), by: this.me, last: { by: this.me, k: 'new', t: '', ts: fs.serverTimestamp() } });
    const miss = [];
    for (const u of uids) { try { await this.add(ref.id, u); } catch { miss.push(friendName(u)); } }   // one at a time: the cloud checks each person is your friend
    if (miss.length) toast(`Could not add ${miss.join(', ')}`);
    return ref.id;
  },
  async add(cid, uid) { const { fs, db } = await Social.fb(); await fs.updateDoc(fs.doc(db, 'chats/' + cid), { members: fs.arrayUnion(uid), ['names.' + uid]: friendName(uid).slice(0, 60) }); },
};
const friendsOk = () => (Social.data?.friends || []).filter(f => f.ok);
const friendName = uid => uid === Chat.me ? 'You' : Social.data?.friends.find(f => f.uid === uid)?.name || str(Chat.list?.find(c => c.names?.[uid])?.names[uid], 60) || 'Someone';
const otherIn = c => c.members.find(u => u !== Chat.me) || '';
const chatName = c => c.group ? str(c.name, 60) || 'Group' : friendName(otherIn(c));
function lastLine(c) {
  const l = c.last; if (!l) return 'No messages yet';
  const who = l.by === Chat.me ? 'You' : c.group ? friendName(l.by) : '';
  const what = { prog: 'sent a program', split: 'sent a split', img: 'sent a photo', new: 'created the group', del: 'deleted a message' }[l.k];
  return what ? `${who ? who + ' ' + what : what[0].toUpperCase() + what.slice(1)}${l.t ? `: ${str(l.t, 60)}` : ''}` : `${who ? who + ': ' : ''}${str(l.t, 120)}`;
}

/* ---------- starting, and keeping badges fresh ---------- */
function socialWake() {
  if (!Social.on) { if (Chat.off || Chat.list) Chat.reset(); return; }
  Chat.listen(); if (Chat.cid && !Chat.offMsgs) Chat.listenMsgs();
  if (!Social.at || Date.now() - Social.at > 60000) Social.load();
}
document.addEventListener('visibilitychange', () => { if (!S) return; if (document.hidden) Chat.stop(); else socialWake(); });
// Redraws only the parts that changed, so typing or scrolling elsewhere is left alone.
function refreshSocial() {
  for (const el of $$('[data-bell]')) el.outerHTML = bellBtn();
  const m = $('#msg-list'); if (m) m.innerHTML = msgList();
}

/* ---------- the bell ---------- */
function activity() {
  const D = Social.data, me = Chat.me, seen = S.settings.seenAct || 0, out = [];
  for (const r of D?.requests || []) out.push({ k: 'req', ts: +r.ts || 0, isNew: true, who: str(r.name, 60) || 'Someone', t: 'wants to be friends' });
  for (const c of Chat.list || []) if (Chat.unread(c)) out.push({ k: 'chat', id: c.id, ts: tsMs(c.last.ts), isNew: true, who: chatName(c), line: lastLine(c) });
  const act = (x, k, t, own) => { const ts = tsMs(x.ts); if (ts > Date.now() - 30 * DAY) out.push({ k, ts, isNew: ts > seen, who: str(x.name, 60) || 'Someone', t, line: k === 'com' ? str(x.text, 200) : '', own, wid: x.wid, wname: x.wname }); };
  for (const l of D?.mine || []) act(l, 'like', `liked ${str(l.wname, 80) || 'your workout'}`, me);
  for (const c of D?.cmine || []) if (c.by !== me) act(c, 'com', `commented on ${str(c.wname, 80) || 'your workout'}`, me);
  // Replies under a friend's workout where you have commented.
  for (const f of D?.friends || []) for (const c of f.comments || []) if (c.by !== me && (f.comments || []).some(o => o.by === me && o.wid === c.wid && tsMs(o.ts) < tsMs(c.ts))) act(c, 'com', `also commented on ${str(c.wname, 80) || 'a workout'}`, f.uid);
  return out.sort((a, b) => b.ts - a.ts);
}
function bellBtn() {
  if (!Social.on) return '';
  const n = activity().filter(a => a.isNew).length;
  return `<button class="icon-btn bell" data-bell data-a="openBell" aria-label="Activity${n ? `, ${n} new` : ''}">${svgIcon(BELL_IC, 22)}${n ? `<i>${n > 99 ? '99+' : n}</i>` : ''}</button>`;
}
function openBell() {
  const list = activity().slice(0, 50);
  sheet(`<div class="sh-hd"><span></span><h3>Activity</h3><button class="link strong" data-a="closeSheet">Done</button></div>
    <div class="sh-body">${list.length ? `<div class="card list">${list.map((a, i) => `<button class="row act" data-a="bellGo" data-i="${i}">${avatar(a.who)}<span class="row-main"><span class="row-t">${esc(a.who)}${a.t ? ` <span class="act-t">${esc(a.t)}</span>` : ''}</span><span class="row-s">${a.line ? `<span class="act-l">${esc(a.line)}</span> · ` : ''}${a.ts ? ago(a.ts) : ''}</span></span>${a.isNew ? '<i class="dot" aria-label="New"></i>' : ''}</button>`).join('')}</div>` : '<div class="empty">Likes, comments, messages and friend requests show up here.</div>'}</div>`, { cls: 'full' });
  UI.bell = list;
  const top = Math.max(0, ...list.filter(a => a.k === 'like' || a.k === 'com').map(a => a.ts));
  if (top > (S.settings.seenAct || 0)) { S.settings.seenAct = top; save(); refreshSocial(); }
}

/* ---------- list of chats ---------- */
function msgList() {
  if (Chat.err) return `<p class="err">${esc(Chat.err)}</p>`;
  const L = Chat.list || [];
  if (!L.length) return `<div class="empty small">${Chat.list ? 'Write to a friend, or send them a program or a whole split.' : 'Loading…'}</div>`;
  return `<div class="card list">${L.map(c => `<button class="row" data-a="openChat" data-id="${esc(c.id)}">${avatar(chatName(c))}<span class="row-main"><span class="row-t">${esc(chatName(c))}</span><span class="row-s one">${esc(lastLine(c))}</span></span>${Chat.unread(c) ? '<i class="dot" aria-label="Unread"></i>' : `<span class="muted small">${c.last ? ago(tsMs(c.last.ts)) : ''}</span>`}</button>`).join('')}</div>`;
}

/* ---------- a chat: its own layer that follows the keyboard ---------- */
const chatEl = document.createElement('div');
chatEl.id = 'chat'; chatEl.setAttribute('role', 'dialog'); chatEl.setAttribute('aria-label', 'Chat');
document.body.appendChild(chatEl);
const chIn = fileInput('image/*');
function chatFit() {
  if (!Chat.cid) return;
  const vv = window.visualViewport, list = $('.ch-list'), end = list && list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  if (vv) { chatEl.style.height = vv.height + 'px'; chatEl.style.top = vv.offsetTop + 'px'; chatEl.classList.toggle('kb', innerHeight - vv.height > 120); }
  if (end) list.scrollTop = list.scrollHeight;
}
window.visualViewport?.addEventListener('resize', chatFit); window.visualViewport?.addEventListener('scroll', chatFit);
function openChat(cid, uid = '') {
  closeSheet(true);
  Chat.cid = cid; Chat.to = uid; Chat.msgs = []; Chat.limit = 50; Chat.full = false;
  chatEl.innerHTML = `<div class="ch-hd"><button class="back" data-a="chatBack" aria-label="Back">${I.chevL}</button><button class="ch-t" data-a="chatInfo"></button><span class="ch-r"></span></div>
    <div class="ch-list" aria-live="polite"></div>
    <div class="ch-bar"><button class="icon-btn" data-a="chatPlus" aria-label="Send a program or photo">${I.plus}</button><textarea id="ch-in" rows="1" maxlength="${MSG_MAX}" placeholder="Message" aria-label="Message"></textarea><button class="icon-btn send" data-a="chatSend" aria-label="Send">${I.up}</button></div>`;
  chatEl.className = 'on'; chatHead(); chatBody(); chatFit();
  const c = Chat.get(cid); if (c) { Chat.seen(c); refreshSocial(); Chat.listenMsgs().catch(e => toast(e.message)); }
}
function chatClose() { Chat.offMsgs?.(); Chat.offMsgs = null; Chat.cid = Chat.to = ''; chatEl.className = ''; chatEl.innerHTML = ''; refreshSocial(); }
function chatHead() {
  const c = Chat.get(Chat.cid), el = $('.ch-t'); if (!el) return;
  const name = c ? chatName(c) : friendName(Chat.to);
  el.innerHTML = `${avatar(name)}<span><b>${esc(name)}</b>${c?.group ? `<small>${c.members.length} ${c.members.length === 1 ? 'person' : 'people'}</small>` : ''}</span>`;
  if (c && !Chat.offMsgs) Chat.listenMsgs().catch(() => {});   // the first message has just created the chat
}
function chatBody() {
  const el = $('.ch-list'); if (!el) return;
  const c = Chat.get(Chat.cid), end = el.scrollHeight - el.scrollTop - el.clientHeight < 80, fromEnd = el.scrollHeight - el.scrollTop, more = el.dataset.n && Chat.msgs.length > +el.dataset.n + 1;
  let day = '', prev = null;
  el.innerHTML = (Chat.full ? '<button class="link block" data-a="chatOlder">Show earlier messages</button>' : '') + Chat.msgs.map(m => {
    const t = tsMs(m.ts), d = isoDay(t), mine = m.by === Chat.me, head = d !== day; day = d;
    const same = !head && prev?.by === m.by && t - tsMs(prev.ts) < 5 * 60000; prev = m;
    return `${head ? `<p class="ch-day">${isoDay(Date.now()) === d ? 'Today' : fmtDate(t, { weekday: 'short', day: 'numeric', month: 'short' })}</p>` : ''}
      <div class="msg ${mine ? 'mine' : ''} ${same ? 'same' : ''}">${c?.group && !mine && !same ? `<span class="who">${esc(friendName(m.by))}</span>` : ''}${bubble(m)}${same ? '' : `<time>${fmtTime(t)}</time>`}</div>`;
  }).join('') || `<div class="empty">Say hi, or tap + to send a program or a whole split.</div>`;
  el.dataset.n = Chat.msgs.length;
  el.scrollTop = end || !more ? el.scrollHeight : el.scrollHeight - fromEnd;
}
const okImg = s => typeof s === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s);
function bubble(m) {
  const id = esc(m.id);
  if (m.k === 'img') return okImg(m.th) ? `<button class="bub pic" data-a="chatPic" data-id="${id}"><img src="${m.th}" alt="Photo"></button>` : '<div class="bub">Photo</div>';
  if (m.k === 'prog' || m.k === 'split') {
    const p = readShared(m.d); if (!p) return '<div class="bub">This program can’t be opened. Update Lift Log and try again.</div>';
    const got = S.programs.some(x => x.from === m.id), n = p.days.reduce((a, d) => a + d.items.length, 0);
    return `<div class="bub plan"><button class="plan-t" data-a="chatPlan" data-id="${id}"><small>${p.split ? 'Split' : 'Program'}</small><b>${esc(p.name)}</b><span>${p.split ? `${p.days.length} day${p.days.length === 1 ? '' : 's'} · ${n} exercises` : esc(p.days[0].items.slice(0, 3).map(i => p.exs[i.x].name).join(' · ')) + (n > 3 ? ` +${n - 3}` : '')}</span></button>
      ${m.by === Chat.me ? '' : `<button class="plan-b" data-a="chatSave" data-id="${id}">${got ? 'Saved · Save again' : 'Save to my programs'}</button>`}</div>`;
  }
  return `<button class="bub" data-a="chatMsg" data-id="${id}">${esc(str(m.t, MSG_MAX))}</button>`;
}

/* ---------- programs and splits ---------- */
// Only names, exercises, sets and reps leave the phone. No weights, history or notes.
function packShared(progs, split) {
  const exs = {};
  const days = progs.map(p => ({ name: p.name || 'Program', items: p.items.map(i => { const x = ex(i.exId); exs[x.id] = { name: x.name, icon: x.icon, kind: x.kind || '', p: x.m?.p || [], s: x.m?.s || [] }; return { x: x.id, sets: i.sets, reps: i.reps || '' }; }) }));
  return JSON.stringify({ v: 1, split: !!split, name: split || days[0].name, days, exs });
}
function readShared(d) {
  try {
    const j = JSON.parse(str(d, 60000)); if (j.v !== 1 || !Array.isArray(j.days) || !j.days.length) return null;
    const exs = {}, mus = a => (Array.isArray(a) ? a : []).filter(k => MNAME[k]);
    const days = j.days.slice(0, 14).map(day => ({ name: str(day.name, 60) || 'Program', items: (Array.isArray(day.items) ? day.items : []).slice(0, 40).flatMap(i => {
      const k = 'x' + str(i.x, 60), e = Object.hasOwn(j.exs || {}, i.x) ? j.exs[i.x] : null, name = str(e?.name, 80).trim(); if (!name) return [];
      exs[k] = { id: str(i.x, 60), name, icon: Object.hasOwn(EX_ICONS, e.icon) ? e.icon : 'barbell', kind: ['cardio', 'hold'].includes(e.kind) ? e.kind : '', m: { p: mus(e.p), s: mus(e.s) } };
      return [{ x: k, sets: Math.min(20, Math.max(1, Math.round(+i.sets) || 3)), reps: str(i.reps, 12) }];
    }) }));
    return { split: !!j.split, name: str(j.name, 60) || days[0].name, days, exs };
  } catch { return null; }
}
function saveShared(p, from) {
  const map = {};
  const local = e => {
    const byName = S.exercises.filter(x => x.name.toLowerCase() === e.name.toLowerCase());
    const x = byName.find(y => !y.archived) || (e.id.startsWith('d-') && S.exercises.find(y => y.id === e.id)) || byName[0];
    if (x) return x.id;
    const n = { id: uid(), name: e.name, sec: ensureOther(S), icon: e.icon, m: cloneM(e.m), note: '', ...(e.kind ? { kind: e.kind } : {}) };
    S.exercises.push(n); return n.id;
  };
  for (const [k, e] of Object.entries(p.exs)) map[k] = local(e);
  let split = '';
  if (p.split) { split = uid(); S.splits.push({ id: split, name: p.name }); }
  for (const d of p.days) S.programs.push({ id: uid(), name: d.name, items: d.items.map(i => ({ id: uid(), exId: map[i.x], sets: i.sets, reps: i.reps })), ...(split ? { split } : {}), from });
  save(); render();
}
function planSheet(m) {
  const p = readShared(m.d); if (!p) return;
  sheet(`<div class="sh-hd"><span></span><h3>${esc(p.name)}</h3><button class="link strong" data-a="closeSheet">Done</button></div>
    <div class="sh-body">${p.days.map(d => `${p.split ? `<div class="sec-hd"><h2>${esc(d.name)}</h2></div>` : ''}<div class="card list">${d.items.map(i => `<div class="row"><span class="row-ic">${icon(p.exs[i.x].icon)}</span><span class="row-main"><span class="row-t">${esc(p.exs[i.x].name)}</span><span class="row-s">${i.sets} sets${i.reps ? ` × ${esc(i.reps)}` : ''}</span></span></div>`).join('') || '<div class="empty small">No exercises</div>'}</div>`).join('')}
    <div class="sec-hd"></div>${m.by === Chat.me ? '' : `<button class="big-btn" data-a="chatSave" data-id="${esc(m.id)}">Save to my programs</button>`}
    ${m.by === Chat.me ? `<button class="big-btn ghost danger" data-a="chatDel" data-id="${esc(m.id)}">Delete message</button>` : ''}</div>`, { cls: 'full' });
}
function socialReady() {
  if (!Social.on) { toast('Turn on sharing under Profile → Friends first'); return false; }
  if (!Social.data) { Social.load(); toast('Loading your friends. Try again in a moment'); return false; }
  return true;
}
// Pick who to send to: existing chats first, then friends you haven't written to yet.
async function pickChat(title) {
  if (!socialReady()) return null;
  const L = Chat.list || [], rest = friendsOk().filter(f => !L.some(c => c.id === Chat.dmId(f.uid)));
  const to = [...L.map(c => ({ label: chatName(c), cid: c.id, uid: '' })), ...rest.map(f => ({ label: f.name || 'Friend', cid: Chat.dmId(f.uid), uid: f.uid }))];
  if (!to.length) { toast('Add a friend under Profile → Friends first'); return null; }
  const i = await actionSheet(to, { title }); return i >= 0 ? to[i] : null;
}
async function sendPlan(progs, split, to) {
  if (!progs.some(p => p.items.length)) { toast('Add some exercises first'); return; }
  const d = packShared(progs, split); if (d.length > 60000) { toast('That is too much to send at once'); return; }
  const name = split || progs[0].name || 'Program';
  to = to || await pickChat(`Send ${name} to`); if (!to) return;
  try { await Chat.send(to.cid, to.uid, { k: split ? 'split' : 'prog', t: name, d }); toast(Chat.cid ? 'Sent' : `Sent to ${to.label}`); } catch (e) { toast(sendErr(e)); }
}
const sendErr = e => e.code === 'permission-denied' ? 'Not sent. You can only write to people who are your friend on both sides' : e.message || 'Not sent. Try again';

/* ---------- photos ---------- */
const dataUrl = b => new Promise((r, j) => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = j; f.readAsDataURL(b); });
async function fitImg(file, tries, max) {
  for (const [size, q] of tries) { const u = await dataUrl(await shrink(file, size, q)); if (u.length <= max) return u; }
  throw new Error('That picture is too large');
}
chIn.addEventListener('change', async () => {
  const f = chIn.files[0], to = { cid: Chat.cid, uid: Chat.to }; if (!f || !to.cid) return;
  toast('Sending photo…');
  try {
    const [full, th] = await Promise.all([fitImg(f, [[1280, .75], [1080, .65], [800, .55], [600, .5]], 700000), fitImg(f, [[360, .6], [280, .5], [200, .4]], 60000)]);
    await Chat.send(to.cid, to.uid, { k: 'img', th }, full); toast('Sent');
  } catch (e) { toast(e.code ? sendErr(e) : e.message || 'That picture couldn’t be read'); }
});

/* ---------- comments ---------- */
const commentsOn = (owner, wid) => ((owner === Chat.me ? Social.data?.cmine : Social.data?.friends.find(f => f.uid === owner)?.comments) || []).filter(c => c.wid === wid).sort((a, b) => tsMs(a.ts) - tsMs(b.ts));
const commentList = (owner, wid) => commentsOn(owner, wid).map(c => `<div class="com">${avatar(friendNameOr(c))}<div><p><b>${esc(friendNameOr(c))}</b> <span class="muted small">${c.ts ? ago(tsMs(c.ts)) : ''}</span></p><p class="com-t">${esc(str(c.text, 500))}</p></div>${c.by === Chat.me || owner === Chat.me ? `<button class="link small" data-a="comDel" data-o="${esc(owner)}" data-id="${esc(c.id)}">Delete</button>` : ''}</div>`).join('') || '<div class="empty small">No comments yet.</div>';
const friendNameOr = c => c.by === Chat.me ? 'You' : Social.data?.friends.find(f => f.uid === c.by)?.name || str(c.name, 60) || 'Someone';
function openComments(owner, wid, wname) {
  const likes = (owner === Chat.me ? Social.data?.mine : Social.data?.friends.find(f => f.uid === owner)?.likes || [])?.filter(l => l.wid === wid) || [];
  sheet(`<div class="sh-hd"><span></span><h3>${esc(wname || 'Workout')}</h3><button class="link strong" data-a="closeSheet">Done</button></div>
    <div class="sh-body">${likes.length ? `<p class="muted hint">Liked by ${esc(likes.map(l => l.by === Chat.me ? 'you' : str(l.name, 60)).join(', '))}</p>` : ''}<div id="com-list">${commentList(owner, wid)}</div>
    <div class="add-friend"><div class="field"><input id="com-in" maxlength="500" placeholder="Write a comment" aria-label="Comment" enterkeyhint="send"></div><button class="pill" data-a="comSend">Send</button></div></div>`, { cls: 'full' });
  UI.com = { owner, wid, wname: str(wname, 80) };
  $('#com-in').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('[data-a="comSend"]').click(); } };
}
const comBtn = (owner, r) => { const n = commentsOn(owner, r.id).length; return `<button class="like" data-a="openComments" data-o="${esc(owner)}" data-w="${esc(r.id)}" data-n="${esc(r.name)}" aria-label="Comments${n ? ', ' + n : ''}">${svgIcon(MSG_IC, 20)}<span>${n || ''}</span></button>`; };
// Likes and comments under your own workout.
function ownSocial(w) {
  if (!Social.on || !Social.data) return '';
  const l = Social.data.mine.filter(x => x.wid === w.id).length, c = commentsOn(Chat.me, w.id).length;
  return l || c ? `<button class="card own-soc" data-a="openComments" data-o="${esc(Chat.me)}" data-w="${esc(w.id)}" data-n="${esc(w.name)}"><span>${[l && `${l} like${l > 1 ? 's' : ''}`, c && `${c} comment${c > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</span>${I.chevR}</button>` : '';
}

/* ---------- people picker for groups ---------- */
function pickPeople(title, friends, ok, withName) {
  return new Promise(res => {
    let done = false; const fin = v => { if (!done) { done = true; res(v); } };
    sheet(`<div class="sh-hd"><button class="link" data-a="closeSheet">Cancel</button><h3>${title}</h3><button class="link strong" id="pp-ok">${ok}</button></div>
      <div class="sh-body">${withName ? '<div class="field"><input id="pp-name" maxlength="60" placeholder="Group name" aria-label="Group name"></div>' : ''}
      <div class="card list">${friends.map(f => `<label class="row">${avatar(f.name)}<span class="row-main"><span class="row-t">${esc(f.name || 'Friend')}</span></span><input type="checkbox" class="pp" value="${esc(f.uid)}"></label>`).join('')}</div><p class="err" id="pp-err"></p></div>`, { onClose: () => fin(null) });
    $('#pp-ok').onclick = () => {
      const uids = $$('.pp').filter(x => x.checked).map(x => x.value), name = $('#pp-name')?.value.trim() || '';
      if (withName && !name) { $('#pp-err').textContent = 'Give the group a name'; return; }
      if (!uids.length) { $('#pp-err').textContent = 'Choose at least one friend'; return; }
      fin({ uids, name }); closeSheet();
    };
  });
}

const curTo = () => ({ cid: Chat.cid, uid: Chat.to, label: '' });
const CHAT_ACTIONS = {
  openBell() { if (Social.on) openBell(); },
  bellGo(el) {
    const a = UI.bell[+el.dataset.i]; closeSheet(true);
    if (a.k === 'chat') openChat(a.id);
    else if (a.k === 'req') { UI.tab = 'profile'; UI.profSeg = 'friends'; UI.stack.profile = []; render(); scrollTo(0, 0); }
    else openComments(a.own, a.wid, a.wname);
  },
  openChat(el) { openChat(el.dataset.id); },
  openDm(el) { const id = Chat.dmId(el.dataset.id); openChat(id, el.dataset.id); },
  async newChat() {
    if (!socialReady()) return;
    const fr = friendsOk(); if (!fr.length) { toast('Add a friend first'); return; }
    const i = await actionSheet([...fr.map(f => ({ label: f.name || 'Friend' })), { label: 'New group…' }], { title: 'New message' });
    if (i < 0) return;
    if (i < fr.length) { openChat(Chat.dmId(fr[i].uid), fr[i].uid); return; }
    const r = await pickPeople('New group', fr, 'Create', true); if (!r) return;
    try { const id = await Chat.newGroup(r.name, r.uids.slice(0, GROUP_MAX - 1)); openChat(id); } catch (e) { toast(sendErr(e)); }
  },
  chatBack() { chatClose(); },
  async chatInfo() {
    const c = Chat.get(Chat.cid);
    if (!c?.group) { const u = c ? otherIn(c) : Chat.to; if (Social.data?.friends.some(f => f.uid === u)) openFriend(u); return; }
    const cid = c.id, can = friendsOk().filter(f => !c.members.includes(f.uid));
    const items = [];
    if (can.length && c.members.length < GROUP_MAX) items.push({ label: 'Add people', run: async () => {
      const r = await pickPeople('Add people', can, 'Add'); if (!r) return;
      for (const u of r.uids.slice(0, GROUP_MAX - c.members.length)) try { await Chat.add(cid, u); } catch (e) { toast(sendErr(e)); }
    } });
    items.push({ label: 'Rename group', run: async () => { const n = await inputSheet('Group name', c.name); if (n) try { const { fs, db } = await Social.fb(); await fs.updateDoc(fs.doc(db, 'chats/' + cid), { name: n.slice(0, 60) }); } catch (e) { toast(sendErr(e)); } } });
    items.push({ label: 'Leave group', danger: true, run: async () => {
      if (!await confirmSheet('Leave group', { title: `Leave ${c.name}?`, msg: 'You stop getting its messages. Someone in the group has to add you again.' })) return;
      try { const { fs, db } = await Social.fb(); await fs.updateDoc(fs.doc(db, 'chats/' + cid), { members: fs.arrayRemove(Chat.me) }); if (Chat.cid === cid) chatClose(); } catch (e) { toast(sendErr(e)); }
    } });
    const i = await actionSheet(items, { title: c.name, msg: c.members.map(friendName).join(', ') }); if (i >= 0) items[i].run();
  },
  async chatSend() {
    const inp = $('#ch-in'), t = inp.value.trim(), to = curTo(); if (!t || Chat.sending) return;
    Chat.sending = true; inp.value = ''; inp.style.height = ''; inp.focus();
    try { await Chat.send(to.cid, to.uid, { k: 'text', t }); const l = $('.ch-list'); if (l) l.scrollTop = l.scrollHeight; }
    catch (e) { if (Chat.cid === to.cid && !inp.value) inp.value = t; toast(sendErr(e)); }
    Chat.sending = false;
  },
  async chatPlus() {
    const i = await actionSheet([{ label: 'Program' }, { label: 'Whole split' }, { label: 'Photo' }, { label: 'Video' }], { title: 'Send' }), to = curTo();
    if (i === 0) {
      if (!S.programs.length) { toast('You have no programs yet'); return; }
      const j = await actionSheet(S.programs.map(p => ({ label: p.name || 'Untitled' })), { title: 'Send a program' }); if (j >= 0) sendPlan([S.programs[j]], '', to);
    } else if (i === 1) {
      const sp = (S.splits || []).filter(s => S.programs.some(p => p.split === s.id)); if (!sp.length) { toast('You have no splits yet'); return; }
      const j = await actionSheet(sp.map(s => ({ label: s.name })), { title: 'Send a split' }); if (j >= 0) sendPlan(S.programs.filter(p => p.split === sp[j].id), sp[j].name, to);
    } else if (i === 2) { chIn.value = ''; chIn.click(); }
    else if (i === 3) toast('Open the video in Lift Log and tap Share');
  },
  sendProgram(el) { const p = S.programs.find(x => x.id === el.dataset.id); if (p) sendPlan([p], ''); },
  chatOlder() { Chat.limit += 50; Chat.listenMsgs().catch(() => {}); },
  chatPlan(el) { const m = Chat.msgs.find(x => x.id === el.dataset.id); if (m) planSheet(m); },
  chatSave(el) {
    const m = Chat.msgs.find(x => x.id === el.dataset.id), p = m && readShared(m.d); if (!p) return;
    saveShared(p, m.id); closeSheet(); haptic(); chatBody(); toast(p.split ? 'Split saved under Train' : 'Program saved under Train');
  },
  async chatMsg(el) {
    const m = Chat.msgs.find(x => x.id === el.dataset.id); if (!m) return;
    const i = await actionSheet([{ label: 'Copy' }, ...(m.by === Chat.me ? [{ label: 'Delete message', danger: true }] : [])]);
    if (i === 0) navigator.clipboard?.writeText(str(m.t, MSG_MAX)).then(() => toast('Copied'), () => toast('Could not copy'));
    if (i === 1) CHAT_ACTIONS.chatDel(el);
  },
  async chatDel(el) {
    const m = Chat.msgs.find(x => x.id === el.dataset.id), cid = Chat.cid; closeSheet(); if (!m || m.by !== Chat.me) return;
    try {
      const { fs, db } = await Social.fb(), b = fs.writeBatch(db);
      b.delete(fs.doc(db, `chats/${cid}/msgs/${m.id}`)); if (m.k === 'img') b.delete(fs.doc(db, `chats/${cid}/imgs/${m.id}`));
      if (Chat.msgs.at(-1) === m) b.update(fs.doc(db, 'chats/' + cid), { last: { by: Chat.me, k: 'del', t: '', ts: fs.serverTimestamp() } });
      await b.commit();
    } catch (e) { toast('Could not delete it'); }
  },
  async chatPic(el) {
    const m = Chat.msgs.find(x => x.id === el.dataset.id), cid = Chat.cid; if (!m) return;
    sheet(`<div class="sh-hd"><span>${m.by === Chat.me ? `<button class="link danger" data-a="chatDel" data-id="${esc(m.id)}">Delete</button>` : ''}</span><h3>Photo</h3><button class="link strong" data-a="closeSheet">Done</button></div><div class="sh-body"><img class="ph-big" id="ch-full" src="${okImg(m.th) ? m.th : ''}" alt="Photo"></div>`, { cls: 'full' });
    try { const { fs, db } = await Social.fb(), d = await fs.getDoc(fs.doc(db, `chats/${cid}/imgs/${m.id}`)), u = d.exists() && d.data().data, i = $('#ch-full'); if (i && okImg(u)) i.src = u; } catch { toast('Could not load the full photo'); }
  },
  openComments(el) { openComments(el.dataset.o, el.dataset.w, el.dataset.n); },
  async comSend(el) {
    const { owner, wid, wname } = UI.com, inp = $('#com-in'), text = inp.value.trim(); if (!text) return;
    el.disabled = true;
    try {
      const { fs, db } = await Social.fb(), c = { by: Chat.me, name: Social.name.slice(0, 60), wid, wname, text }, ref = fs.doc(fs.collection(db, `profiles/${owner}/comments`));
      await fs.setDoc(ref, { ...c, ts: fs.serverTimestamp() });
      const now = Date.now(), k = { id: ref.id, ...c, ts: { toMillis: () => now } }, f = Social.data.friends.find(x => x.uid === owner);
      if (owner === Chat.me) Social.data.cmine.push(k); else (f.comments = f.comments || []).push(k);
      inp.value = ''; comRefresh();
    } catch (e) { toast(e.code === 'permission-denied' ? 'The cloud refused that comment' : e.message); }
    el.disabled = false;
  },
  async comDel(el) {
    const o = el.dataset.o, id = el.dataset.id;
    try {
      const { fs, db } = await Social.fb(); await fs.deleteDoc(fs.doc(db, `profiles/${o}/comments/${id}`));
      if (o === Chat.me) Social.data.cmine = Social.data.cmine.filter(c => c.id !== id); else { const f = Social.data.friends.find(x => x.uid === o); f.comments = f.comments.filter(c => c.id !== id); }
      comRefresh();
    } catch { toast('Could not delete it'); }
  },
};
function comRefresh() { const l = $('#com-list'); if (l && UI.com) l.innerHTML = commentList(UI.com.owner, UI.com.wid); render(); }
chatEl.addEventListener('input', e => { if (e.target.id === 'ch-in') { const t = e.target; t.style.height = 'auto'; t.style.height = Math.min(120, t.scrollHeight) + 'px'; } });
// Keep the keyboard open when the send button is tapped.
chatEl.addEventListener('pointerdown', e => { if (e.target.closest('.send')) e.preventDefault(); });
