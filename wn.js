// 수학도서관 — 교재 오답 입력 · 1차 오답노트 (오답노트 앱 화면을 옮겨 옴)
// odap/wrong.js는 오답노트 앱 코드를 거의 그대로 쓰고, 여기서 저장 위치만 sudo-naesin으로 바꿔 준다.
//   catalogBooks → sources('ob_'+id)   bankItems → items('o_'+id)   analysisQueue → aiqueue('oq_'+id)
//   students → students (오답 기록은 학생 문서의 odap 칸: books · records · sheets · noted)
//   examScopes → scopes   aiUsage → meta/wnUsage
// 권한: 선생님은 자기 학생만(Firestore 규칙). AI(재타이핑·풀이·유사문항)는 [AI 연결] 뒤 버튼을 누를 때만.
//   선생님 AI: 오답노트 Worker 허용 목록이 필요 — 선생님이 [AI 연결]하면 참여 신청이 올라가고, 원장님이 앱을 열 때 자동 허용(선생님 관리에 등록된 이메일만).
import { createWrong } from './odap/wrong.js?v=11';
import { createSimilar } from './odap/similar.js?v=4';
import * as F from './odap/folders.js';
import { printDoc } from './odap/print/print.js';

const ODAP = { apiKey: 'AIzaSyBjsP047j1IHSmObLP8-sRrqWnZb81R2Bg', authDomain: 'sudo-odap.firebaseapp.com', projectId: 'sudo-odap', appId: '1:723497466991:web:15675e85baf3812f4f219a' };
const ODAP_API = 'https://odap-note-api.ilmvm66.workers.dev';
const V = 'https://www.gstatic.com/firebasejs/10.14.1/';
const OD_AID = 'd7C23AFmMwVMYWXmfyNT';   // 오답노트 학원
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Firestore 어댑터 (오답노트 모듈식 SDK 호출 → 내신분석 compat SDK) ----------
const MAP = {
  catalogBooks: { col: 'sources', pre: 'ob_' },
  bankItems: { col: 'items', pre: 'o_' },
  analysisQueue: { col: 'aiqueue', pre: 'oq_' },
  students: { col: 'students', pre: '' },
  examScopes: { col: 'scopes', pre: '' },
  aiUsage: { meta: 'wnUsage' }
};
const STU = { catalogIds: 'books', records: 'records', sheets: 'sheets', noted: 'noted', simUsed: 'simUsed' };

export function makeFs(db, opt) {
  const FV = firebase.firestore.FieldValue;
  const strip = (pre, id) => (pre && id.startsWith(pre) ? id.slice(pre.length) : id);
  const real = (r) => {
    const m = MAP[r.n]; if (!m) throw new Error('알 수 없는 칸: ' + r.n);
    if (m.meta) return db.collection('meta').doc(m.meta);
    return r.id ? db.collection(m.col).doc(m.pre + r.id) : db.collection(m.col);
  };
  // 학생: 오답노트 칸 이름 ↔ students.odap
  const fromStudent = (d) => { const o = (d && d.odap) || {}; return Object.assign({}, d, { catalogIds: (o.books || []).map((x) => strip('ob_', x)), records: o.records || [], sheets: o.sheets || [], noted: o.noted || {}, simUsed: o.simUsed || [] }); };
  const toStudent = (data) => {
    const out = { editedAt: new Date().toISOString() };
    Object.entries(data).forEach(([k, v]) => {
      const f = STU[k]; if (!f) return;
      out['odap.' + f] = k === 'catalogIds' && Array.isArray(v) ? v.map((x) => 'ob_' + x) : v;
    });
    return out;
  };
  // 문항 은행에 새로 넣는 오답노트 교재 문항: 통합 자료 표시를 같이 남김
  const toItem = (data) => (data && data.bookId ? Object.assign({ source: 'ob_' + data.bookId, from: '교재' }, data) : data);
  const conv = (r, data) => (r.n === 'bankItems' ? toItem(data) : r.n === 'aiUsage' ? { [r.id]: data } : data);
  // 원장·관리자가 아니면 자료·문항·대기열 쓰기는 '되면 좋고' (규칙에 막혀도 오답노트는 계속 만든다)
  const soft = (r, p) => (r.n !== 'students' && !opt.admin() ? p.catch((e) => { console.warn('[wn] 저장 건너뜀', r.n, e.message); }) : p);
  const snap = (r, s) => {
    const raw = s.exists ? s.data() : undefined;
    const d = raw && r.n === 'students' ? fromStudent(raw) : raw && r.n === 'aiUsage' ? raw[r.id] : raw;
    return { id: r.id, exists: () => !!d, data: () => d };
  };
  let auto = 0;
  return {
    collection: (_db, ...p) => ({ n: p[p.length - 1] }),
    query: (c, ...q) => ({ n: c.n, q }),
    where: (f, op, v) => ({ w: [f, op, v] }),
    limit: (n) => ({ lim: n }),
    doc: (a, ...p) => (a && a.n && !p.length ? { n: a.n, id: Date.now().toString(36) + (auto++).toString(36) + Math.random().toString(36).slice(2, 6) } : { n: p[p.length - 2], id: p[p.length - 1] }),
    async getDoc(r) { return snap(r, await real(r).get()); },
    async getDocs(c) {
      const m = MAP[c.n];
      let q = real(c);
      if (c.n === 'catalogBooks') q = q.where('origin.app', '==', 'odap');
      (c.q || []).forEach((x) => { if (x.w) q = q.where(x.w[0], x.w[1], x.w[2]); else if (x.lim) q = q.limit(x.lim); });
      let s;
      try { s = await q.get(); } catch (e) { if (c.n === 'examScopes') return { docs: [] }; throw e; }
      return { docs: s.docs.map((d) => { const id = strip(m.pre, d.id); const x = d.data(); return { id, ref: { n: c.n, id }, exists: () => true, data: () => (c.n === 'students' ? fromStudent(x) : x) }; }) };
    },
    setDoc: (r, data, o) => soft(r, real(r).set(r.n === 'students' ? toStudent(data) : conv(r, data), o || {})),
    updateDoc: (r, data) => soft(r, r.n === 'students' ? real(r).update(toStudent(data)) : real(r).update(conv(r, data))),
    deleteDoc: (r) => soft(r, real(r).delete()),
    writeBatch: () => {
      const b = db.batch(); let first = null;
      return { set(r, data, o) { first ||= r; b.set(real(r), r.n === 'students' ? toStudent(data) : conv(r, data), o || {}); return this; }, update(r, data) { first ||= r; b.update(real(r), r.n === 'students' ? toStudent(data) : conv(r, data)); return this; }, commit: () => (first ? soft(first, b.commit()) : Promise.resolve()) };
    },
    increment: (n) => FV.increment(n),
    arrayUnion: (...v) => FV.arrayUnion(...v)
  };
}

// ---------- 오답노트 AI (원장님만: 오답노트 Firebase 계정으로 Worker 호출) ----------
let odapP = null;
function odap() {
  odapP ||= Promise.all([import(V + 'firebase-app.js'), import(V + 'firebase-auth.js')]).then(([A, AU]) => {
    const app = A.getApps().find((a) => a.name === 'odap') || A.initializeApp(ODAP, 'odap');
    const auth = AU.getAuth(app);
    return new Promise((res) => { const u = AU.onAuthStateChanged(auth, () => { u(); res({ AU, auth }); }); setTimeout(() => res({ AU, auth }), 3000); });
  });
  return odapP;
}

window.SudoWN = function (H) {
  const { ctx, toast } = H;
  const me = (ctx && ctx.me) || { role: 'owner' };
  const owner = me.role === 'owner';
  const admin = () => ['owner', 'co', 'admin'].includes(me.role);
  const db = firebase.firestore();
  const fs = makeFs(db, { admin });

  // 창 (오답노트 화면 모양 그대로)
  let modal = document.getElementById('wnModal');
  if (!modal) {
    document.body.insertAdjacentHTML('beforeend', '<dialog id="wnModal"><div id="wnBody"></div></dialog>');
    modal = document.getElementById('wnModal');
    modal.addEventListener('click', (e) => { if (e.target.closest('[data-a="close"]')) modal.close(); });
    modal.addEventListener('close', () => { if (W.onClose) W.onClose(); });
  }
  const openModal = (html) => { document.getElementById('wnBody').innerHTML = html; if (!modal.open) modal.showModal(); };
  const closeModal = () => { if (modal.open) modal.close(); };

  const W = { onClose: null, aiUser: null };
  async function ai(path, body) {
    const o = await odap();
    const u = o.auth.currentUser;
    if (!u) throw new Error('먼저 학생 화면의 [AI 연결]을 눌러 주세요');
    if (!owner && W.aiOk === false) throw new Error('AI 허용을 기다리는 중입니다 — 원장님이 앱을 열면 자동으로 허용됩니다');
    const res = await fetch(ODAP_API + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await u.getIdToken() }, body: JSON.stringify(body) });
    const j = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
    if (!res.ok) throw new Error((j && j.error) || `요청 실패 (${res.status})`);
    return j;
  }
  const noAI = () => !W.aiUser || W.quiet || (!owner && !W.aiOk);

  // 풀이 기록: 교재 오답 입력도 문항 하나당 한 줄 (attempts) — 선생님은 자기 학생 것만
  const onRecord = async (stu, rec) => {
    const b = db.batch();
    (rec.wrongs || []).forEach((w, k) => b.set(db.collection('attempts').doc(`${stu.id}_${rec.id}_${k}`), { owner: stu.owner || ctx.user, sid: stu.id, key: `b|ob_${rec.bookId}|${w.sec}|${String(parseInt(String(w.no).replace(/[^0-9]/g, ''), 10) || '')}`, ok: false, cause: w.cause || '', at: rec.at || Date.now(), src: '교재', by: ctx.user }));
    await b.commit();
  };
  // 교재 세트 (오답노트에서 옮긴 meta/odapSets): [{ id, name, grade, ids(오답노트 교재 id) }]
  let setsP = null;
  const bookSets = () => (setsP ||= db.collection('meta').doc('odapSets').get().then((d) => ((d.exists && d.data().sets) || []).map((x) => ({ id: x.id, name: x.name, grade: x.grade, ids: [...new Set((x.groups || []).flatMap((g) => g.ids || []).map((i) => (String(i).startsWith('ob_') ? String(i).slice(3) : i)))] }))).catch(() => { setsP = null; return []; }));
  const wctx = { db, fs, aid: () => 'mathlib', ai, toast, openModal, closeModal, uid: () => ctx.user, noAI, onRecord, bookSets };
  const WR = createWrong(wctx);
  // 2차 유사문항 (1차 오답노트 → 같은 수준 유사1 · 한 단계 위 유사2)
  let simDone = null;
  const SI = createSimilar({ W: () => WR, fs, db, aid: () => 'mathlib', toast, openModal, closeModal, uid: () => ctx.user, role: () => (owner ? 'owner' : 'teacher'), students: () => [], onPrep: () => { if (simDone) simDone(); } });

  // 학생 문서(내신분석 모양) → 오답노트 모양
  const asStudent = (s) => { const o = s.odap || {}; return Object.assign({}, s, { catalogIds: (o.books || []).map((x) => (x.startsWith('ob_') ? x.slice(3) : x)), records: o.records || [], sheets: o.sheets || [], noted: o.noted || {} }); };
  async function fresh(id) { const s = await fs.getDoc(fs.doc(db, 'a', 'x', 'students', id)); return s.exists() ? Object.assign({ id }, s.data()) : null; }

  // AI 연결 상태 (원장님만)
  // 오답노트 저장소(sudo-odap) — AI 허용 확인 · 참여 신청 · 원장님 자동 허용
  let odfsP = null;
  const odfs = () => (odfsP ||= Promise.all([odap(), import(V + 'firebase-firestore.js')]).then(([o, FS]) => ({ o, FS, odb: FS.getFirestore(o.auth.app) })));
  async function teacherAccess(u) {
    const { FS, odb } = await odfs();
    const mem = await FS.getDoc(FS.doc(odb, 'academies', OD_AID, 'members', u.uid)).catch(() => null);
    if (mem && mem.exists()) { W.aiOk = true; FS.setDoc(FS.doc(odb, 'users', u.uid), { academyId: OD_AID }, { merge: true }).catch(() => {}); return true; }
    W.aiOk = false;
    const j = await db.collection('meta').doc('odapJoin').get().then((d) => (d.exists ? d.data() : null)).catch(() => null);
    if (j && j.code) {
      await FS.setDoc(FS.doc(odb, 'academies', OD_AID, 'joinRequests', u.uid), { code: j.code, name: me.name || ctx.user, email: u.email || '', at: Date.now(), via: 'mathlib' }).catch((e) => console.warn('[wn] 참여 신청', e.message));
      await FS.setDoc(FS.doc(odb, 'users', u.uid), { pendingAcademyId: OD_AID }, { merge: true }).catch(() => {});
    }
    return false;
  }
  async function aiState() {
    try { const o = await odap(); W.aiUser = o.auth.currentUser; } catch { W.aiUser = null; }
    if (W.aiUser && !owner && W.aiOk !== true) { try { await teacherAccess(W.aiUser); } catch { W.aiOk = false; } }
    return W.aiUser;
  }
  async function aiLogin() {
    const o = await odap();
    const p = new o.AU.GoogleAuthProvider(); p.setCustomParameters({ login_hint: ctx.user });
    const r = await o.AU.signInWithPopup(o.auth, p);
    W.aiUser = r.user; W.aiOk = undefined;
    if (!owner) await teacherAccess(r.user);
    return r.user;
  }
  // 원장님: 앱을 열 때 — 참여 코드를 새 앱에 알려 두고, 선생님 관리에 있는 선생님의 AI 신청을 자동 허용
  async function approveTeachers() {
    if (!owner) return 0;
    const o = await odap(); const u = o.auth.currentUser; if (!u) return 0;
    const { FS, odb } = await odfs();
    const ac = (await FS.getDoc(FS.doc(odb, 'academies', OD_AID))).data() || {};
    let code = ac.joinCode;
    if (!code) {
      code = Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('').replace(/^(.{4})/, '$1-');
      await FS.setDoc(FS.doc(odb, 'joinCodes', code), { aid: OD_AID, academyName: ac.name || '', by: u.uid, at: Date.now() });
      await FS.updateDoc(FS.doc(odb, 'academies', OD_AID), { joinCode: code });
    }
    await db.collection('meta').doc('odapJoin').set({ aid: OD_AID, code, at: Date.now() }, { merge: true });
    const reqs = (await FS.getDocs(FS.collection(odb, 'academies', OD_AID, 'joinRequests'))).docs;
    if (!reqs.length) return 0;
    const mem = {}; (await db.collection('members').get()).docs.forEach((d) => { if (d.data().active) mem[d.id.toLowerCase()] = d.data(); });
    let n = 0;
    for (const d of reqs) {
      const r = d.data(), m = mem[String(r.email || '').toLowerCase()]; if (!m) continue;
      try {
        await ai('/admin/allow', { uid: d.id, name: m.name || r.name, allow: true });
        await FS.setDoc(FS.doc(odb, 'academies', OD_AID, 'members', d.id), { role: 'teacher', name: m.name || r.name, email: r.email, joinedAt: FS.serverTimestamp(), via: 'mathlib' });
        await FS.deleteDoc(d.ref); n++;
      } catch (e) { console.warn('[wn] AI 허용 실패', r.email, e.message); }
    }
    if (n) toast(`선생님 ${n}명의 AI 사용을 허용했습니다`);
    return n;
  }

  // ---------- 입력 기록 (잘못 누른 것 지우기) ----------
  const dt = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  function recsHtml(s) {
    const rs = [...(s.records || [])].sort((a, b) => (b.at || 0) - (a.at || 0));
    if (!rs.length) return '';
    const show = W.showRecs ? rs.slice(0, 50) : [];
    return `<h3 class="wnh3">입력 기록 ${rs.length}개 <button type="button" class="linkbtn" id="wnRecT">${W.showRecs ? '접기' : '보기 · 지우기'}</button></h3>
      ${show.length ? `<div class="wnsheets">${show.map((r) => { const ws = r.wrongs || []; const nos = ws.map((w) => `${esc(w.label)} ${esc(w.no)}번`).join(', ');
        return `<div class="wns"><span>${esc(dt(r.at))} · ${esc(r.title)}<br><small class="dl">${ws.length ? `오답 ${ws.length}개: ${nos}` : '틀린 것 없음'}${(r.solved || []).length ? ` · 푼 구역 ${(r.solved || []).length}` : ''}${r.by ? ' · ' + esc(String(r.by).split('@')[0]) : ''}</small></span>
          <span class="wnsb"><button type="button" class="linkbtn danger" data-wr="${esc(r.id)}">지우기</button></span></div>`; }).join('')}${rs.length > 50 ? `<p class="dl">최근 50개만 보입니다.</p>` : ''}</div>` : ''}`;
  }

  // ---------- 학생 화면 안의 '교재 오답' 칸 ----------
  async function panel(box, st, refresh) {
    const s = asStudent(st);
    const pr = WR.progress(s);
    const sheets = [...(s.sheets || [])].sort((a, b) => (b.at || 0) - (a.at || 0));
    await aiState();
    box.innerHTML = `<div class="wnhead"><h2>교재 오답 <small>교재 고르기 → 틀린 번호 누르기 → 오답노트</small></h2>
      <div class="wnact">${W.aiUser && (owner || W.aiOk) ? '<span class="pill ok" title="오답노트 AI(재타이핑·풀이·유사문항)를 쓸 수 있습니다">AI 연결됨</span>' : W.aiUser ? '<span class="pill gold" title="원장님이 앱을 열면 자동으로 허용됩니다. 그 전에는 원본 그림으로 만듭니다">AI 허용 기다리는 중</span>' : '<button type="button" class="btn ghost" id="wnAI" title="스캔본 재타이핑·AI 풀이·유사문항에 필요합니다. 처음 한 번 Google 로그인">AI 연결</button>'}
        <button type="button" class="btn ghost" id="wnNote" ${pr.length ? '' : 'disabled'}>오답노트 만들기</button><button type="button" class="btn" id="wnIn">오답 입력</button></div></div>
      ${pr.length ? `<div class="wnprog">${pr.map((b) => `<div class="wnp"><b>${esc(b.title)}</b><span class="wnbar"><i style="width:${b.total ? Math.round((b.done / b.total) * 100) : 0}%"></i></span><small>오답 ${b.total} · 오답노트 ${b.done}${b.fixed ? ` · 해결 ${b.fixed}` : ''}${b.left.length ? ` · 남은 단원 ${esc(b.left.slice(0, 3).join(', '))}${b.left.length > 3 ? ' 외' : ''}` : ''}</small></div>`).join('')}</div>`
        : `<div class="empty">${(s.catalogIds || []).length ? `교재 ${(s.catalogIds || []).length}종이 있습니다. ` : ''}아직 입력한 오답이 없습니다. [오답 입력]에서 교재를 고르고 틀린 번호를 누르세요.</div>`}
      ${sheets.length ? `<h3 class="wnh3">만든 오답노트 ${sheets.length}개</h3><div class="wnsheets">${sheets.slice(0, 12).map((x) => `<div class="wns"><span>${esc(new Date(x.at).toLocaleDateString('ko-KR'))} · ${esc(x.kind || '1차')} · ${x.count || 0}문항${(x.pending || []).length ? ` <span class="pill gold" title="원장님 PC에서 문항 그림을 준비하면 자동으로 채워집니다">준비 중 ${x.pending.length}문항</span>` : ''}${x.scope ? ' · ' + esc(x.scope) : ''}<br><small class="dl">${esc((x.books || []).join(' · '))}</small></span>
        <span class="wnsb"><button type="button" class="linkbtn" data-wp="${esc(x.id)}" data-aud="student">학생용</button><button type="button" class="linkbtn" data-wp="${esc(x.id)}" data-aud="teacher">선생님용</button>${(!x.kind || x.kind === '1차') && x.items ? `<button type="button" class="linkbtn" data-ws="${esc(x.id)}" title="이 오답노트의 문항마다 같은 수준(유사1)·한 단계 위(유사2) 문항을 찾아 2차 오답노트를 만듭니다">${sheets.some((y) => y.from === x.id) ? '유사문항 다시' : '유사문항 만들기'}</button>` : ''}<button type="button" class="linkbtn" data-we="${esc(x.id)}">고치기</button><button type="button" class="linkbtn" data-wd="${esc(x.id)}">지우기</button></span></div>`).join('')}</div>` : ''}
      ${recsHtml(s)}
      ${owner ? `<p class="dl">유사문항 후보 미리 모으기 (시험 기간 시작 때 한 번): <button type="button" class="linkbtn" id="wnPrep">새 시험 준비</button> · <button type="button" class="linkbtn" id="wnPool">준비한 것 지금 모으기</button> <span id="wnPoolMsg"></span></p>` : ''}
      <p class="dl wnfoot">같은 구역을 다시 풀고 '다 맞음·풀었음'으로 입력할 때 그 번호가 오답에 없으면 맞힌 것으로 셉니다. 2번 연달아 맞히면 '해결'.${owner ? '' : ' AI(스캔본 타이핑·풀이·유사문항)는 [AI 연결]을 한 번 누르고, 원장님이 허용하면 쓸 수 있습니다.'}</p>`;
    const re = async () => { const f = await fresh(st.id); if (f) { Object.assign(st, { odap: f.odap }); refresh(); } };
    // 준비 중이던 문항이 원장님 PC에서 준비됐으면 오답노트에 채움
    if (sheets.some((x) => (x.pending || []).length) && !W.filling) {
      W.filling = true;
      WR.fillPending(s).then((n) => { if (n) { toast(`준비 중이던 ${n}문항이 오답노트에 채워졌습니다`); return re(); } }).catch((e) => console.warn('[wn] 채우기', e.message)).finally(() => { W.filling = false; });
    }
    W.onClose = () => { re().catch(() => {}); };
    const run = (fn) => async (ev) => { const b = ev.currentTarget; b.disabled = true; try { const f = await fresh(st.id); await fn(f || s); } catch (e) { toast(e.message); } b.disabled = false; };
    box.querySelector('#wnIn').onclick = run((f) => WR.entry(f));
    box.querySelector('#wnNote').onclick = run((f) => WR.noteSetup(f));
    const a = box.querySelector('#wnAI'); if (a) a.onclick = async () => { try { await aiLogin(); toast(owner || W.aiOk ? 'AI를 연결했습니다' : 'AI 사용을 신청했습니다 — 원장님이 앱을 열면 자동으로 허용됩니다'); panel(box, st, refresh); } catch (e) { if (!/popup-closed|cancelled/.test(e.code || '')) toast('AI 연결 실패: ' + e.message); } };
    box.querySelectorAll('[data-wp]').forEach((b) => b.onclick = () => { WR.printSheet(s, b.dataset.wp, b.dataset.aud); });
    box.querySelectorAll('[data-we]').forEach((b) => b.onclick = run((f) => WR.editSheet(f, b.dataset.we)));
    box.querySelectorAll('[data-ws]').forEach((b) => b.onclick = run(async (f) => {
      if (noAI()) { toast(W.aiUser ? 'AI 허용을 기다리는 중입니다 — 원장님이 앱을 열면 허용됩니다' : '먼저 [AI 연결]을 눌러 주세요 (유사문항은 AI로 고릅니다)'); return; }
      await WR.catalog(); await SI.make(Object.assign({ id: st.id }, f), b.dataset.ws); W.onClose = () => { re().catch(() => {}); };
    }));
    const pp = box.querySelector('#wnPrep'); if (pp) pp.onclick = () => { simDone = null; SI.newPrep().catch((e) => toast(e.message)); };
    const pl = box.querySelector('#wnPool'); if (pl) pl.onclick = async () => {
      const msg = box.querySelector('#wnPoolMsg'); pl.disabled = true;
      try { await WR.catalog(); const r = await SI.runQueued((t) => { msg.textContent = t; }); msg.textContent = r.tasks ? `끝: 일 ${r.tasks}개 · 문항 ${r.items}개 · AI $${r.usd.toFixed(2)}` : '모을 것이 없습니다 — 먼저 [새 시험 준비]를 하세요'; }
      catch (e) { msg.textContent = '멈춤: ' + e.message; } pl.disabled = false;
    };
    box.querySelectorAll('[data-wd]').forEach((b) => b.onclick = run(async (f) => { if (await WR.deleteSheet(f, b.dataset.wd)) await re(); }));
    const tg = box.querySelector('#wnRecT'); if (tg) tg.onclick = () => { W.showRecs = !W.showRecs; panel(box, st, refresh); };
    box.querySelectorAll('[data-wr]').forEach((b) => b.onclick = async () => {
      const id = b.dataset.wr; b.disabled = true;
      try {
        const f = await fresh(st.id); const o = (f && f.odap) || {};
        const r = (o.records || []).find((x) => x.id === id);
        if (!r) { toast('이미 지워진 기록입니다'); await re(); return; }
        const msg = `${dt(r.at)} 입력 기록을 지울까요?\n${r.title}\n오답 ${(r.wrongs || []).length}개: ${(r.wrongs || []).map((w) => `${w.label} ${w.no}번`).join(', ') || '없음'}\n\n지운 기록은 되살릴 수 없습니다. 이미 만든 오답노트(인쇄물)는 그대로 남습니다.`;
        if (!confirm(msg)) { b.disabled = false; return; }
        await db.collection('students').doc(st.id).update({ 'odap.records': (o.records || []).filter((x) => x.id !== id), editedAt: new Date().toISOString() });
        toast('입력 기록을 지웠습니다'); await re();
      } catch (e) { toast('지우지 못했습니다: ' + e.message); b.disabled = false; }
    });
  }

  // ---------- 자료함 ----------
  async function catalog() { return WR.catalog(); }
  // 폴더 목록 + 허락 상태 (브라우저가 답을 안 하면 기다리지 않음)
  const within = (p, ms, v) => Promise.race([p, new Promise((r) => setTimeout(() => r(v), ms))]);
  async function folders() {
    const rs = await within(F.listRoots().catch(() => []), 6000, null);
    if (rs === null) throw new Error('이 PC 브라우저에 저장된 폴더 정보를 읽지 못했습니다');
    return Promise.all(rs.map(async (r) => Object.assign(r, { perm: await within(F.permission(r), 2000, 'prompt') })));
  }
  async function reconnect() { const rs = await F.listRoots(); return F.reconnectAll(rs); }
  // 폴더 하나를 다시 고르기: 저장된 연결이 오래돼 허락 창이 안 뜰 때 — 이름(label)은 그대로 두고 연결만 바꿈
  async function repick(rec) {
    if (!F.supported()) throw new Error('이 브라우저는 폴더 연결을 지원하지 않습니다 (PC 크롬·엣지에서 해 주세요)');
    let h = 0; for (const ch of (rec.label || 'root')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    const handle = await window.showDirectoryPicker({ mode: 'read', id: 'odap-' + h.toString(36) });
    const want = String(rec.path || '').split(/[\\/]/).filter(Boolean).pop() || '';
    await F.updateRoot(Object.assign({}, rec, { handle, perm: undefined, repickedAt: Date.now() }));
    return { name: handle.name, want, same: !want || handle.name === want };
  }
  async function addFolder(def) { if (!F.supported()) throw new Error('이 브라우저는 폴더 연결을 지원하지 않습니다 (PC 크롬·엣지에서 해 주세요)'); return F.addRoot(def); }
  async function openFile(src, f) {
    const rs = await F.listRoots();
    const r = rs.find((x) => x.label === f.label);
    if (!r) throw new Error(`"${f.label}" 폴더가 이 PC에 연결되어 있지 않습니다`);
    if ((await F.permission(r)) !== 'granted') { const [[, p]] = await F.reconnectAll([r]); if (p !== 'granted') throw new Error('폴더 허락이 필요합니다'); }
    const file = await F.openFile(r, f.rel);
    const url = URL.createObjectURL(file); window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // 정리 대기열: 교재 문항 위치(구역·번호·해설지 정답) 읽기 — AI 없음
  // 6단계: 추천 문제지 · 테스트지 인쇄 — 교재 문제는 MYBOX에서 잘라 오고(AI 안 씀), 기출 문제는 문항 그림, AI 변형은 글
  async function printSet(student, set, audience, getImgs) {
    const win = window.open('', '_blank');
    if (!win) return toast('팝업이 막혀 있습니다. 주소창 오른쪽에서 팝업을 허용해 주세요.');
    win.document.write('<p style="font:15px sans-serif;padding:24px">문제지를 준비하는 중… (교재 문제는 MYBOX에서 잘라 옵니다)</p>');
    const its = set.items || [];
    const imgs = getImgs ? await getImgs(its.filter((x) => x.ik).map((x) => x.ik)) : {};
    let roots = null; try { roots = await F.listRoots(); } catch { /* 폴더 연결 없음 */ }
    W.quiet = true; const miss = [];
    const rows = [];
    try {
      await WR.catalog();
      for (let k = 0; k < its.length; k++) {
        const x = its[k], no = k + 1;
        win.document.body.innerHTML = `<p style="font:15px sans-serif;padding:24px">문제지를 준비하는 중… ${no}/${its.length}</p>`;
        const base = { no, tag: set.print && set.print.noTag ? '' : (x.tagShort || ''), src: `${x.label}${x.why ? ' · ' + x.why : ''}`, pts: x.pts || '' };
        try {
          if (x.kind === 'book') {
            const r = await WR.prepItem({ bookId: x.bookId, sec: x.sec, no: x.no, label: x.secLabel || x.label, title: x.title }, roots, { usd: 0, calls: 0 });
            const it = r.it;
            rows.push({ q: it.crop ? { ...base, stem: '', figure: { img: it.crop.img, w: it.crop.w, h: it.crop.h, crop: true } } : { ...base, stem: it.stem, choices: it.choices, figure: it.figure },
              ans: it.answer || it.answerAI || '', sol: it.sol ? `<img class="crop" src="${it.sol.img}" width="${it.sol.w}" height="${it.sol.h}" style="width:${(it.sol.w / 200 * 25.4).toFixed(1)}mm">` : '' });
          } else if (x.kind === 'exam' || x.kind === 'mat' || x.kind === 'print') {
            const im = imgs[x.ik];
            if (!im && !x.q) throw new Error('문항 그림 없음');
            rows.push({ q: im ? { ...base, stem: '', figure: { img: im, crop: true } } : { ...base, stem: x.q }, ans: x.ans || '', sol: x.sol || '' });
          } else rows.push({ q: { ...base, stem: x.q, choices: x.choices }, ans: x.ans || '', sol: x.sol || '' });
        } catch (e) { miss.push(`${no}번 ${x.label}: ${e.message}`); }
      }
    } finally { W.quiet = false; }
    if (!rows.length) { win.close(); return toast('문제를 하나도 준비하지 못했습니다: ' + (miss[0] || '')); }
    const date = new Date().toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
    const kick = set.kind === '테스트' ? 'TEST · 테스트지' : 'PRACTICE · 추천 문제지';
    const PO = set.print || {};   // 문제 제작소 모의고사: 제목·머리말을 따로
    const kick2 = PO.kick || kick;
    const doc = { meta: { title: PO.title || `${student.name} ${set.kind === '테스트' ? '테스트지' : '추천 문제지'}`, kick: kick2, grade: student.grade || '', student: student.name || '', school: student.school || '', footer: PO.footer || `${student.name} · ${set.kind === '테스트' ? '테스트지' : '추천 문제지'} · ${date}`, audience },
      sections: [{ type: 'sheet', chip: PO.chip || (set.kind === '테스트' ? '테스트' : '추천'), kick: kick2, title: set.title || (set.kind === '테스트' ? '테스트지' : '추천 문제지'), unit: PO.unit || `${date} · ${rows.length}문항`, perPage: Number(set.per || 4), items: rows.map((r) => r.q) },
        { type: 'answers', groups: [{ title: set.title || '', nos: rows.map((r) => r.q.no), rows: [{ label: '정답', vals: rows.map((r) => r.ans || '해설 참고') }] }] }] };
    const sols = rows.filter((r) => r.sol).map((r) => ({ no: r.q.no, answer: r.ans, tag: r.q.tag, text: r.sol }));
    if (sols.length) doc.sections.push({ type: 'solutions', items: sols });
    if (PO.sheetOnly) doc.sections = doc.sections.filter((x) => x.type === 'sheet');   // 학생용: 문제만
    await printDoc(doc, { autoPrint: false, win });
    if (miss.length) toast(`${miss.length}문항을 준비하지 못해 빠졌습니다 (${miss[0].slice(0, 60)})`);
  }
  // 정리 대기열: 교재 문제 그림 미리 잘라 두기 (AI 없음, 이미 잘라 둔 문항은 건너뜀)
  async function precrop(srcId, onProgress, stopped) {
    await WR.catalog();
    const b = WR.bookOf(srcId.replace(/^ob_/, '')); if (!b) throw new Error('교재 목록에서 찾지 못했습니다');
    const roots = await F.listRoots();
    const o = await WR.outlineOf(b, roots);
    const lab = Object.fromEntries((o.sections || []).map((x) => [x.key, x.label]));
    const keys = Object.keys(o.where || {}); let ok = 0, fail = 0;
    W.quiet = true;
    try {
      for (let i = 0; i < keys.length; i++) {
        if (stopped && stopped()) break;
        const k = keys[i], j = k.lastIndexOf('|'), sec = k.slice(0, j), no = k.slice(j + 1);
        if (onProgress) onProgress(i + 1, keys.length);
        try { const r = await WR.prepItem({ bookId: b.id, sec, no, label: lab[sec] || sec, title: b.title }, roots, { usd: 0, calls: 0 }); if (r.it && r.it.crop) ok++; else fail++; } catch { fail++; }
      }
    } finally { W.quiet = false; }
    return { ok, fail, n: keys.length };
  }
  async function readOutline(srcId, onProgress) {
    await WR.catalog();
    const b = WR.bookOf(srcId.replace(/^ob_/, ''));
    if (!b) throw new Error('교재 목록에서 찾지 못했습니다');
    const o = await WR.outlineOf(b, null, onProgress);
    return o;
  }
  // 문제 제작소: 교재 문제를 인쇄할 수 있는지(원본 그림이 잘려 저장돼 있는지) 확인하고, 없으면 이 PC의 MYBOX에서 잘라 둠 — AI 없음
  async function prepBook(x, roots) {
    await WR.catalog(); W.quiet = true;
    try { const r = await WR.prepItem({ bookId: x.bookId, sec: x.sec, no: x.no, label: x.secLabel || x.label, title: x.title }, roots, { usd: 0, calls: 0 }); return { ok: !!(r.it && (r.it.crop || r.it.stem)), ans: (r.it && (r.it.answer || '')) || '' }; }
    catch (e) { return { ok: false, err: e.message }; } finally { W.quiet = false; }
  }
  // ---------- 원장님 PC: 선생님이 기다리는 교재 문항 그림을 자동으로 잘라 두기 ----------
  // 기다리는 교재 = 오답노트에 '준비 중' 문항이 있는 교재 + 최근 30일 오답 기록이 있는데 그림이 없는 교재
  // 폴더 허락이 있으면 바로 시작, 없으면 화면 위 한 줄 알림의 [허락하고 시작]으로 (허락 창은 버튼을 눌러야 뜸)
  let autoRan = false;
  async function autoCrop() {
    if (!owner || autoRan || !F.supported()) return;
    autoRan = true;
    await WR.catalog();
    const [ss, ms] = await Promise.all([db.collection('students').get(), db.collection('members').get().catch(() => ({ docs: [] }))]);
    const names = {}; ms.docs.forEach((d) => { names[d.id.toLowerCase()] = d.data().name || d.id.split('@')[0]; });
    const need = new Map(); const since = Date.now() - 30 * 864e5;
    const add = (bid, who, n) => {
      const rid = WR.repOf(bid); const b = WR.bookOf(rid); if (!b || WR.isReady(b) || !(b.outline && b.outline.v === 2)) return;
      const e = need.get(rid) || { b, n: 0, who: new Set() }; e.n += n; if (who) e.who.add(who); need.set(rid, e);
    };
    ss.docs.forEach((d) => {
      const x = d.data(); if (x.status && x.status !== '재원') return; // 휴회·졸업 학생 빼고
      const o = x.odap || {}, who = names[String(x.owner || '').toLowerCase()] || '';
      (o.sheets || []).forEach((sh) => (sh.pending || []).forEach((w) => add(w.bookId, who, 1)));
      (o.records || []).filter((r) => (r.at || 0) > since).forEach((r) => add(r.bookId, who, 0));
    });
    if (!need.size) return;
    const list = [...need.values()].sort((a, b) => b.n - a.n);
    const bar = cropBar();
    const title = `선생님이 기다리는 교재 ${list.length}권`;
    const sub = list.map((e) => `${e.b.title}${e.n ? ` · 준비 중 ${e.n}문항` : ''}${e.who.size ? ` · ${[...e.who].join(', ')}` : ''}`).join(' / ');
    // 필요한 폴더 허락
    const roots = await F.listRoots().catch(() => []);
    const labelOf = (b) => (WR.internals.fileOf(b, 'q') || {}).label;
    const usable = (b) => { const r = roots.find((x) => x.label === labelOf(b)); return r ? within(F.permission(r), 2000, 'prompt').then((p) => (p === 'granted' ? r : { ask: r })) : null; };
    const plan = [];
    for (const e of list) {
      let pick = null, ask = null;
      for (const id of [e.b.id, ...(e.b.twins || [])]) { const b = WR.bookOf(id); const u = b && await usable(b); if (u && !u.ask) { pick = b; break; } if (u && u.ask && !ask) ask = { b, r: u.ask }; }
      plan.push({ e, pick, ask });
    }
    const asks = [...new Set(plan.filter((p) => !p.pick && p.ask).map((p) => p.ask.r))];
    const go = async () => {
      let stop = false, done = 0, filled = 0;
      for (const p of plan) {
        const b = p.pick || (p.ask && p.ask.b); if (!b) continue;
        if (stop) break;
        bar(`${title} — 문항 자르는 중`, `${p.e.b.title} · 시작`, [['멈춤', () => { stop = true; }]]);
        try {
          const res = await precrop('ob_' + b.id, (i, n) => bar(`${title} — 문항 자르는 중`, `${p.e.b.title} · ${i}/${n}문항`, [['멈춤', () => { stop = true; }]]), () => stop);
          if (!stop) { const at = new Date().toISOString(); await db.collection('sources').doc('ob_' + b.id).update({ cropsAt: at, cropsN: res.ok }); b.cropsAt = at; b.cropsN = res.ok; done++; }
        } catch (err) { console.warn('[wn] 자동 자르기', b.title, err.message); }
      }
      // 준비 중이던 오답노트 채우기
      bar(`${title} — 오답노트 채우는 중`, '잠시만요', []);
      for (const d of ss.docs) {
        if (!((d.data().odap || {}).sheets || []).some((x) => (x.pending || []).length)) continue;
        try { filled += await WR.fillPending({ id: d.id }); } catch (err) { console.warn('[wn] 채우기', err.message); }
      }
      bar(stop ? '문항 자르기를 멈췄습니다' : `교재 ${done}권 준비 완료`, filled ? `선생님 오답노트에 ${filled}문항을 채웠습니다` : '선생님들이 이제 MYBOX 없이 오답노트를 만들 수 있습니다', [['닫기', () => bar(null)]]);
      setTimeout(() => bar(null), 15000);
    };
    if (!plan.some((p) => p.pick || p.ask)) {
      bar(title, `${sub} — 이 PC에는 교재 폴더가 연결되어 있지 않습니다. 자료함 → [MYBOX 교재 폴더]가 연결된 원장님 PC에서 앱을 열면 자동으로 준비합니다.`, [['닫기', () => bar(null)]]);
      return;
    }
    if (asks.length && !plan.some((p) => p.pick)) {
      bar(title, `${sub} — MYBOX 폴더 허락이 필요합니다`, [['허락하고 시작', async () => { try { await F.reconnectAll(asks); } catch (_) {} go(); }], ['나중에', () => bar(null)]]);
    } else go();
  }
  function cropBar() {
    let el = document.getElementById('wnCropBar');
    if (!el) { document.body.insertAdjacentHTML('afterbegin', '<div id="wnCropBar" class="cropbar" hidden></div>'); el = document.getElementById('wnCropBar'); }
    return (head, sub, btns = []) => {
      if (head === null) { el.hidden = true; return; }
      el.hidden = false;
      el.innerHTML = `<div class="cbt"><b>${esc(head)}</b><span>${esc(sub)}</span></div><div class="cbb">${btns.map((b, i) => `<button type="button" class="btn ${i ? 'ghost' : ''}" data-cb="${i}">${esc(b[0])}</button>`).join('')}</div>`;
      el.querySelectorAll('[data-cb]').forEach((x) => x.onclick = () => btns[x.dataset.cb][1]());
    };
  }
  async function liveRoots() { try { const rs = await F.listRoots(); const ok = []; for (const r of rs) { if ((await F.permission(r)) === 'granted') ok.push(r); } return ok.length ? ok : null; } catch { return null; } }
  return { autoCrop, repick, approveTeachers, prepBook, liveRoots, panel, readOutline, precrop, printSet, catalog, folders, reconnect, addFolder, openFile, DEFAULT_ROOTS: F.DEFAULT_ROOTS, asStudent, progress: (s) => WR.progress(asStudent(s)) };
};
dispatchEvent(new Event('wn-ready'));
