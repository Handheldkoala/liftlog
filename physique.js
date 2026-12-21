'use strict';
/* 3.8: Physique. Private progress photos behind an optional four-digit code.
   Photos live in their own database on this phone. Sync, friends and the normal backup never touch it. */
const ANGLES = [['front', 'Front'], ['side', 'Side'], ['back', 'Back']];
const angleName = k => ANGLES.find(a => a[0] === k)?.[1] || '';
const PDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return this.p ||= new Promise((res, rej) => {
      const r = indexedDB.open('liftlog-photos', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('photos', { keyPath: 'id' }); r.result.createObjectStore('kv'); };
      r.onsuccess = () => { this.db = r.result; res(this.db); }; r.onerror = () => { this.p = null; rej(r.error); };
    });
  },
  async tx(store, mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => { const t = db.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => res(q?.result); t.onerror = t.onabort = () => rej(t.error); });
  },
};
const PH = { list: null, lock: null, open: false, picking: false, hidAt: 0, angle: 'all', mode: 'time', a: null, b: null, step: '', buf: '', first: '', busy: false };
const physHere = () => UI.stack[UI.tab]?.at(-1)?.v === 'physique';
async function physLoad() {
  try {
    PH.lock = await PDB.tx('kv', 'readonly', s => s.get('lock')) || null;
    PH.list = await PDB.tx('photos', 'readonly', s => s.getAll());
  } catch { PH.failed = true; PH.list = null; }
  if (!PH.lock) PH.open = true;
  if (physHere()) render();
}
const saveLock = () => PDB.tx('kv', 'readwrite', s => PH.lock ? s.put(PH.lock, 'lock') : s.delete('lock'));

/* ---------- page ---------- */
const photoList = () => PH.list.filter(p => PH.angle === 'all' || p.angle === PH.angle).sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
const pUrl = (p, big) => { const u = URL.createObjectURL(big ? p.blob : p.thumb || p.blob); UI.urls.push(u); return u; };
const pDay = p => new Date(p.date + 'T12:00');
const pDate = p => fmtDate(pDay(p), { day: 'numeric', month: 'short', year: 'numeric' });
function vPhysique() {
  const ok = PH.list && PH.open;
  const hd = header('Physique', { back: backLabel(), right: ok ? `<button class="icon-btn" data-a="physMenu" aria-label="Physique options">${I.more}</button>` : '' });
  if (PH.failed) { PH.failed = false; return hd + '<div class="pad"><div class="empty">Photos can’t be opened right now. Go back and try again.</div></div>'; }
  if (!PH.list) { setTimeout(physLoad, 0); return hd; }
  if (!PH.open) return hd;
  const L = photoList();
  const add = `<button class="big-btn" data-a="physAdd">${I.plus} Add photo</button>`;
  if (!PH.list.length) return hd + `<div class="pad">${add}<div class="empty">Follow how your body changes over time. Photos stay on this phone only. They are never shared, synced or part of the normal backup.</div></div>`;
  const top = `${seg('physMode', [['time', 'Timeline'], ['cmp', 'Compare']], PH.mode, 'top')}${seg('physAngle', [['all', 'All'], ...ANGLES], PH.angle)}`;
  let body = '';
  if (!L.length) body = `<div class="empty">No ${angleName(PH.angle).toLowerCase()} photos yet.</div>`;
  else if (PH.mode === 'cmp') {
    if (L.length < 2) body = '<div class="empty">Add one more photo to compare.</div>';
    else {
      // Newest on the right, and by default the oldest one from the same angle on the left.
      const b = L.find(p => p.id === PH.b) || L[0], a = L.find(p => p.id === PH.a) || [...L].reverse().find(p => p !== b && p.angle === b.angle) || [...L].reverse().find(p => p !== b);
      const days = Math.round(Math.abs(pDay(b) - pDay(a)) / DAY), kg = num(b.kg) - num(a.kg);
      const side = (p, k) => `<div class="cmp-s"><button data-a="physView" data-id="${p.id}" aria-label="Open photo"><img src="${pUrl(p, true)}" alt="${angleName(p.angle)}, ${pDate(p)}"></button>
        <select class="select inline" data-cmp="${k}" aria-label="${k === 'a' ? 'Left photo' : 'Right photo'}">${L.map(q => `<option value="${q.id}" ${q === p ? 'selected' : ''}>${pDate(q)}${PH.angle === 'all' ? ' · ' + angleName(q.angle) : ''}</option>`).join('')}</select><span class="muted">${num(p.kg) > 0 ? fmtN(num(p.kg)) + ' kg' : ''}</span></div>`;
      body = `<div class="cmp">${side(a, 'a')}${side(b, 'b')}</div><p class="cmp-d">${days ? days < 60 ? `${days} day${days > 1 ? 's' : ''} apart` : `${fmtN(days / 30.4, 0)} months apart` : 'Same day'}${isFinite(kg) ? ` · ${kg > 0 ? '+' : kg < 0 ? '−' : '±'}${fmtN(Math.abs(kg))} kg` : ''}</p>`;
    }
  } else {
    let m = '';
    for (const p of L) {
      const mm = fmtDate(pDay(p), { month: 'long', year: 'numeric' });
      if (mm !== m) { body += `${m ? '</div>' : ''}<p class="month">${mm}</p><div class="ph-g">`; m = mm; }
      body += `<button data-a="physView" data-id="${p.id}"><img src="${pUrl(p)}" alt="${angleName(p.angle)}, ${pDate(p)}" loading="lazy"><span>${fmtDate(pDay(p), { day: 'numeric', month: 'short' })}${num(p.kg) > 0 ? ` · ${fmtN(num(p.kg))} kg` : ''}</span></button>`;
    }
    body += '</div>';
  }
  return hd + `<div class="pad">${add}${top}${body}</div>`;
}

/* ---------- adding, viewing and changing photos ---------- */
async function shrink(file, max, q) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url; await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', q)); if (!b) throw new Error('blob');
    return b;
  } finally { URL.revokeObjectURL(url); }
}
// Bodyweight logged on or closest before a day.
const kgOn = iso => { const b = S.body.filter(x => isoDay(x.date) <= iso).sort((x, y) => y.date - x.date)[0]; return b ? String(b.kg) : ''; };
function photoForm(p, blob) {
  const u = URL.createObjectURL(blob);
  sheet(`<div class="sh-hd"><button class="link" data-a="closeSheet">Cancel</button><h3>${p.id ? 'Edit photo' : 'New photo'}</h3><button class="link strong" data-a="physSave">Save</button></div>
    <div class="sh-body"><img class="ph-prev" src="${u}" alt="">${seg('physFormAngle', ANGLES, p.angle)}
    <div class="card list"><div class="row plan-row"><span class="row-main"><span class="row-t">Date</span></span><input class="ph-inp" type="date" id="ph-date" value="${p.date}" max="${isoDay(Date.now())}" aria-label="Date"></div>
      <div class="row plan-row"><span class="row-main"><span class="row-t">Bodyweight</span></span><input class="mini" inputmode="decimal" id="ph-kg" value="${esc(p.kg)}" placeholder="–" aria-label="Bodyweight in kg"><span class="muted">kg</span></div></div></div>`, { cls: 'full', onClose: () => { URL.revokeObjectURL(u); PH.form = null; } });
  PH.form = { ...p, blob };
}
const fileInput = accept => { const i = Object.assign(document.createElement('input'), { type: 'file', accept, hidden: true }); document.body.appendChild(i); i.addEventListener('cancel', () => { PH.picking = false; }); return i; };
const phIn = fileInput('image/*'), zipIn = fileInput('.zip,application/zip');
const pickFile = i => { PH.picking = true; i.value = ''; i.click(); };
phIn.addEventListener('change', async () => {
  PH.picking = false; const f = phIn.files[0]; if (!f) return;
  try {
    const blob = await shrink(f, 1600, .86), date = isoDay(Math.min(Date.now(), f.lastModified || Date.now()));
    if (physHere() && PH.open) photoForm({ angle: PH.angle === 'all' ? 'front' : PH.angle, date, kg: kgOn(date) }, blob);
  } catch { toast('That picture couldn’t be read'); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'ph-date' && PH.form && !PH.form.id) $('#ph-kg').value = kgOn(e.target.value);
  const k = e.target.dataset?.cmp; if (k) { PH[k] = e.target.value; render(); }
});
async function sharePhotoFile(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    PH.picking = true;
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } finally { PH.picking = false; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- export and restore: a plain zip of jpg files ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c; } return t; })();
const crc32 = u8 => { let c = -1; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function zipRec(sig, fields) {
  const b = new DataView(new ArrayBuffer(4 + fields.reduce((a, f) => a + f[0], 0))); b.setUint32(0, sig, true); let o = 4;
  for (const [n, v] of fields) { if (n === 2) b.setUint16(o, v, true); else b.setUint32(o, v, true); o += n; }
  return new Uint8Array(b.buffer);
}
async function zipPhotos(list) {
  const parts = [], dir = []; let off = 0, dirLen = 0;
  for (const p of list) {
    const name = new TextEncoder().encode(`${p.date}_${p.angle}_${num(p.kg) > 0 ? num(p.kg) : 0}kg_${p.id}.jpg`), data = new Uint8Array(await p.blob.arrayBuffer()), crc = crc32(data);
    const [y, m, d] = p.date.split('-').map(Number), day = (Math.max(0, y - 1980) << 9) | (m << 5) | d;
    const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, day], [4, crc], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    const h = zipRec(0x04034b50, common), c = zipRec(0x02014b50, [[2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, off]]);
    parts.push(h, name, data); dir.push(c, name); off += h.length + name.length + data.length; dirLen += c.length + name.length;
  }
  return new Blob([...parts, ...dir, zipRec(0x06054b50, [[2, 0], [2, 0], [2, list.length], [2, list.length], [4, dirLen], [4, off], [2, 0]])], { type: 'application/zip' });
}
async function unzipPhotos(file) {
  const buf = await file.arrayBuffer(), v = new DataView(buf), out = []; let o = 0;
  while (o + 30 <= buf.byteLength && v.getUint32(o, true) === 0x04034b50) {
    if (v.getUint16(o + 8, true) !== 0) throw new Error('packed');
    const size = v.getUint32(o + 18, true), nl = v.getUint16(o + 26, true), at = o + 30 + nl + v.getUint16(o + 28, true);
    const m = new TextDecoder().decode(new Uint8Array(buf, o + 30, nl)).match(/^(\d{4}-\d\d-\d\d)_(front|side|back)_([\d.]+)kg_([\w-]+)\.jpg$/);
    if (m) out.push({ id: m[4], date: m[1], angle: m[2], kg: +m[3] ? m[3] : '', at: Date.now(), blob: new Blob([buf.slice(at, at + size)], { type: 'image/jpeg' }) });
    o = at + size;
  }
  return out;
}
async function restorePhotos(file) {
  const got = await unzipPhotos(file), have = new Set(PH.list.map(p => p.id)), add = got.filter(p => !have.has(p.id));
  if (!got.length) throw new Error('none');
  for (const p of add) { p.thumb = await shrink(p.blob, 420, .8); await PDB.tx('photos', 'readwrite', s => s.put(p)); PH.list.push(p); }
  return add.length;
}
zipIn.addEventListener('change', async () => {
  PH.picking = false; const f = zipIn.files[0]; if (!f || !PH.list) return;
  try { const n = await restorePhotos(f); render(); toast(n ? `${n} photo${n > 1 ? 's' : ''} restored` : 'You already have all of these'); }
  catch { toast('That isn’t a Physique export file'); }
});

/* ---------- the code ---------- */
async function codeHash(code, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 150000 }, k, 256);
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const lockEl = document.createElement('div');
lockEl.id = 'lock'; lockEl.setAttribute('role', 'dialog'); lockEl.setAttribute('aria-label', 'Physique code');
document.body.appendChild(lockEl);
const LOCK_T = { enter: ['Physique', 'Enter your code'], new: ['New code', 'Choose four digits'], again: ['New code', 'Enter it once more'] };
const lockWait = () => Math.max(0, Math.ceil(((PH.lock?.until || 0) - Date.now()) / 1000));
function lockShow(step) {
  PH.step = step; PH.buf = ''; PH.busy = false;
  if ($('#sheet-root').classList.contains('open')) closeSheet(true);
  document.activeElement?.blur?.();
  lockEl.className = 'on';
  lockEl.innerHTML = `<button class="lk-x" data-a="lockLeave">${step === 'enter' ? I.chevL + '<span>Back</span>' : 'Cancel'}</button>
    <div class="lk-top"><svg class="lk-ic" viewBox="0 0 48 56" aria-hidden="true"><path class="lk-sh" d="M14 26V17a10 10 0 0120 0v9"/><rect x="8" y="25" width="32" height="25" rx="8"/><circle cx="24" cy="36" r="2.4"/><path d="M24 38.5v4"/></svg>
    <h2>${LOCK_T[step][0]}</h2><p id="lk-msg" aria-live="polite">${LOCK_T[step][1]}</p><div class="lk-dots">${'<i></i>'.repeat(4)}</div></div>
    <div class="lk-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button class="lk-key" data-n="${n}">${n}</button>`).join('')}
      ${step === 'enter' ? '<button class="lk-side" data-a="lockForgot">Forgot?</button>' : '<span></span>'}<button class="lk-key" data-n="0">0</button><button class="lk-side" data-n="del" aria-label="Delete">${svgIcon('<path d="M8.5 5.5h11a1.5 1.5 0 011.5 1.5v10a1.5 1.5 0 01-1.5 1.5h-11L3 12zM11.5 9.5l5 5M16.5 9.5l-5 5"/>', 26)}</button></div>`;
  if (step === 'enter') { lockTick(); if (Sync.on) Sync.sdk().catch(() => {}); }   // load early, so "Forgot?" can open sign-in straight from the tap
}
function lockHide() { lockEl.className = ''; lockEl.innerHTML = ''; PH.step = ''; PH.buf = PH.first = ''; }
function lockTick() {
  if (PH.step !== 'enter') return;
  const s = lockWait(), m = $('#lk-msg'); lockEl.classList.toggle('wait', s > 0);
  if (s > 0) { m.textContent = `Too many tries. Wait ${s < 60 ? s + ' s' : fmtClock(s)}`; clearTimeout(PH.t); PH.t = setTimeout(lockTick, 500); }
  else if (/^Too many/.test(m.textContent)) m.textContent = LOCK_T.enter[1];
}
const lockDots = () => $$('.lk-dots i', lockEl).forEach((d, i) => d.classList.toggle('on', i < PH.buf.length));
const lockAnim = (cls, ms) => new Promise(r => { lockEl.classList.add(cls); setTimeout(() => { lockEl.classList.remove(cls); r(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 80 : ms); });
async function lockKey(n) {
  if (PH.busy || !PH.step || (PH.step === 'enter' && lockWait())) return;
  if (n === 'del') { PH.buf = PH.buf.slice(0, -1); lockDots(); return; }
  if (PH.buf.length >= 4) return;
  PH.buf += n; haptic(); lockDots();
  if (PH.buf.length < 4) return;
  PH.busy = true; const code = PH.buf, step = PH.step;
  if (step === 'new') { await new Promise(r => setTimeout(r, 220)); if (PH.step !== step) return; PH.first = code; lockShow('again'); return; }
  const wrong = async msg => { $('#lk-msg').textContent = msg; await lockAnim('bad', 460); if (PH.step === step) { PH.buf = ''; lockDots(); PH.busy = false; } };
  if (step === 'again') {
    if (code !== PH.first) { await wrong('The codes didn’t match'); if (PH.step === step) lockShow('new'); return; }
    const salt = uid() + uid(); PH.lock = { salt, hash: await codeHash(code, salt), uid: Sync.rec.uid, fails: 0, until: 0 };
    await saveLock(); PH.open = true; await lockAnim('ok', 900); lockHide(); render(); toast('Code is on'); return;
  }
  const good = await codeHash(code, PH.lock.salt) === PH.lock.hash;
  if (PH.step !== step) return;
  if (good) { PH.lock.fails = 0; PH.lock.until = 0; saveLock(); PH.open = true; render(); await lockAnim('ok', 900); if (PH.open) lockHide(); return; }
  PH.lock.fails++; const over = PH.lock.fails - 5;
  if (over >= 0) PH.lock.until = Date.now() + Math.min(3600, 30 * 2 ** over) * 1000;   // 30 s, 1 min, 2 min …
  await saveLock();
  await wrong(over >= 0 ? 'Wrong code' : `Wrong code, ${-over} ${over === -1 ? 'try' : 'tries'} left`); lockTick();
}
lockEl.addEventListener('pointerdown', e => { const b = e.target.closest('[data-n]'); if (!b) return; e.preventDefault(); b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); lockKey(b.dataset.n); });
lockEl.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (b && e.detail === 0) lockKey(b.dataset.n); });   // keyboard and VoiceOver
document.addEventListener('keydown', e => { if (!PH.step || $('#sheet-root').classList.contains('open')) return; if (/^\d$/.test(e.key)) lockKey(e.key); else if (e.key === 'Backspace') lockKey('del'); });
// Runs after every redraw: the code is asked for whenever you come back to the page.
function physGuard() {
  if (!physHere()) { if (PH.lock) PH.open = false; if (PH.step) lockHide(); return; }
  if (PH.list && !PH.open && !PH.step) lockShow('enter');
}
function physClose() { PH.open = false; if (!physHere()) return; closeSheet(true); if (PH.step) lockHide(); render(); }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { PH.hidAt = Date.now(); if (PH.lock && PH.open && !PH.picking) physClose(); }
  else if (PH.picking && PH.lock && Date.now() - PH.hidAt > 18e4) { PH.picking = false; physClose(); }   // left from the camera and came back much later
});
// Forgotten code: prove it's you by signing in again to the account that set it. Photos are untouched.
async function lockReset(fn) {
  try {
    const { authM, auth } = await Sync.sdk(), u = auth.currentUser;
    if (!u || u.uid !== PH.lock.uid) { $('#lk-err').textContent = 'Sign in under Profile with the account that set the code'; return; }
    await fn(authM, u);
    PH.lock = null; PH.open = true; await saveLock(); lockShow('new'); toast('Now choose a new code');
  } catch (e) { const el = $('#lk-err'); if (el) el.textContent = e.code === 'auth/user-mismatch' ? 'That is a different account' : authMsg(e) || ''; }
}
async function physWipe() { try { await PDB.tx('photos', 'readwrite', s => s.clear()); await PDB.tx('kv', 'readwrite', s => s.clear()); } catch {} PH.list = null; PH.lock = null; PH.open = false; }

const PHYS_ACTIONS = {
  openPhysique() { PH.mode = 'time'; push({ v: 'physique', id: '' }); },
  physMode(el) { PH.mode = el.dataset.v; render(); },
  physAngle(el) { PH.angle = el.dataset.v; PH.a = PH.b = null; render(); },
  physAdd() { pickFile(phIn); },
  physFormAngle(el) { PH.form.angle = el.dataset.v; pickSeg(el); },
  async physSave() {
    const f = PH.form, date = $('#ph-date').value || isoDay(Date.now()), kg = num($('#ph-kg').value);
    try {
      const p = { id: f.id || uid(), angle: f.angle, date, kg: kg > 0 ? String(kg) : '', at: f.at || Date.now(), blob: f.blob, thumb: f.thumb || await shrink(f.blob, 420, .8) };
      await PDB.tx('photos', 'readwrite', s => s.put(p));
      PH.list = PH.list.filter(x => x.id !== p.id).concat(p); closeSheet(); render(); toast('Photo saved on this phone');
    } catch { toast('Couldn’t save. The phone may be out of space'); }
  },
  physView(el) {
    const p = PH.list.find(x => x.id === el.dataset.id), u = URL.createObjectURL(p.blob);
    sheet(`<div class="sh-hd"><button class="link" data-a="physEdit" data-id="${p.id}">Edit</button><h3>${pDate(p)}</h3><button class="link strong" data-a="closeSheet">Done</button></div>
      <div class="sh-body"><img class="ph-big" src="${u}" alt=""><p class="cmp-d">${angleName(p.angle)}${num(p.kg) > 0 ? ` · ${fmtN(num(p.kg))} kg` : ''}</p>
      <button class="big-btn ghost" data-a="physShare" data-id="${p.id}">Save to file</button><button class="big-btn ghost danger" data-a="physDel" data-id="${p.id}">Delete photo</button></div>`, { cls: 'full', onClose: () => URL.revokeObjectURL(u) });
  },
  physEdit(el) { const p = PH.list.find(x => x.id === el.dataset.id); photoForm(p, p.blob); },
  physShare(el) { const p = PH.list.find(x => x.id === el.dataset.id); sharePhotoFile(new File([p.blob], `physique-${p.date}-${p.angle}.jpg`, { type: 'image/jpeg' })); },
  async physDel(el) {
    const id = el.dataset.id; if (!await confirmSheet('Delete photo', { title: 'Delete this photo?', msg: 'It only exists on this phone, so it can’t be brought back.' })) return;
    await PDB.tx('photos', 'readwrite', s => s.delete(id)); PH.list = PH.list.filter(p => p.id !== id); render(); toast('Photo deleted');
  },
  async physMenu() {
    const items = PH.lock ? [{ label: 'Change code', run: PHYS_ACTIONS.physCode }, { label: 'Turn off code', run: async () => { PH.lock = null; await saveLock(); render(); toast('Code is off'); } }]
      : [{ label: 'Set a four-digit code', run: PHYS_ACTIONS.physCode }];
    if (PH.list.length) items.push({ label: 'Export all photos', run: PHYS_ACTIONS.physExport });
    items.push({ label: 'Restore from export', run: () => pickFile(zipIn) });
    const i = await actionSheet(items, { title: 'Physique', msg: 'Photos are only on this phone' }); if (i >= 0) items[i].run();
  },
  physCode() { if (!Sync.on) { toast('Sign in under Profile first, so you can get back in if you forget the code'); return; } lockShow('new'); },
  async physExport() {
    toast('Preparing…');
    const zip = new File([await zipPhotos(PH.list)], `physique-${isoDay(Date.now())}.zip`, { type: 'application/zip' });
    if (!physHere() || !PH.open) return;
    sheet(`<div class="sh-hd"><span></span><h3>Export photos</h3><button class="link strong" data-a="closeSheet">Done</button></div><div class="sh-body"><p class="muted hint">${PH.list.length} photo${PH.list.length > 1 ? 's' : ''}, ${fmtN(zip.size / 1e6)} MB. The file isn’t protected by your code, so keep it somewhere private.</p><button class="big-btn" data-a="physZip">Save file</button></div>`, { onClose: () => { PH.zip = null; } });
    PH.zip = zip;
  },
  physZip() { if (PH.zip) sharePhotoFile(PH.zip); },
  lockLeave() { const enter = PH.step === 'enter'; lockHide(); if (enter) back(); else render(); },
  lockForgot() {
    if (!Sync.on) { toast('Sign in under Profile with the account that set the code'); return; }
    const pr = Sync.fb?.auth.currentUser?.providerData.map(p => p.providerId) || [];
    sheet(`<div class="sh-hd"><button class="link" data-a="closeSheet">Cancel</button><h3>Forgot your code?</h3><span></span></div><div class="sh-body"><p class="muted hint">Sign in again as ${esc(Sync.rec.email || Sync.rec.name || 'yourself')} to choose a new code. Your photos are kept.</p>
      ${pr.includes('google.com') || !pr.length ? '<button class="big-btn" data-a="lockGoogle">Continue with Google</button>' : ''}
      ${pr.includes('password') || !pr.length ? `<div class="field"><input type="password" id="lk-pass" placeholder="Account password" autocomplete="current-password" aria-label="Account password"></div><button class="big-btn ghost" data-a="lockPass">Continue with password</button><button class="link block" data-a="lockMail">Email me a password reset</button>` : ''}
      <p class="err" id="lk-err"></p></div>`);
  },
  lockGoogle() { lockReset((M, u) => M.reauthenticateWithPopup(u, new M.GoogleAuthProvider())); },
  lockPass() { const v = $('#lk-pass').value; if (v) lockReset((M, u) => M.reauthenticateWithCredential(u, M.EmailAuthProvider.credential(u.email, v))); },
  async lockMail() { try { const { authM, auth } = await Sync.sdk(); await authM.sendPasswordResetEmail(auth, Sync.rec.email); $('#lk-err').textContent = ''; toast('Reset email sent'); } catch (e) { $('#lk-err').textContent = authMsg(e) || ''; } },
};
