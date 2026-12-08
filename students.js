// 수학도서관 — 학생: 등록 · 교재 오답 입력 → 오답노트 · 시험마다 틀린 번호 입력 → 학생 분석지
window.SudoStudents = function (H) {
  const { D, ctx, byId, esc, toast, $, $$, DIFF, short } = H;
  D.students = D.students || {}; D.results = D.results || {};
  const store = { get(k, d) { try { const v = localStorage.getItem('mathlib.' + k); return v ? JSON.parse(v) : d; } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem('mathlib.' + k, JSON.stringify(v)); } catch (_) {} } };
  const S = Object.assign({ school: '', grade: '', q: '', sel: null, exam: null, pickOn: false, avgOn: true, tab: 'book', own: '', by: 'owner', off: false }, store.get('students', {}));
  S.form = null; S.pickFor = null; S.work = null;
  const keep = () => store.set('students', { school: S.school, grade: S.grade, sel: S.sel, pickOn: S.pickOn, avgOn: S.avgOn, tab: S.tab, own: S.own, by: S.by, off: S.off });
  const PICKS = ['①', '②', '③', '④', '⑤'];
  const now = () => new Date().toISOString();
  const order = (a, b) => b.y - a.y || b.g - a.g || b.t - a.t || (b.x === '기말') - (a.x === '기말');
  const label = e => `${e.s} ${e.y} ${e.g}학년 ${e.t}학기 ${e.x}`;
  const rid = (sid, eid) => `${sid}_${eid}`;
  const studs = () => Object.values(D.students).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  // 학생 상태: 재원 · 휴회 · 졸업 (휴회·졸업은 목록에서 빼고 기록은 그대로 둠)
  const STATUS = ['재원', '휴회', '졸업'];
  const stOf = s => (s && STATUS.includes(s.status) ? s.status : '재원');
  const isOn = s => stOf(s) === '재원';
  const md = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getMonth() + 1}. ${d.getDate()}.`; };
  const resultsOf = sid => Object.values(D.results).filter(r => r.student === sid);
  const examsFor = st => D.exams.filter(e => e.an && e.s === st.school).sort(order);
  // 같은 시험을 넣은 학원생 평균
  function average(eid) {
    const e = byId[eid], rs = Object.values(D.results).filter(r => r.exam === eid && D.students[r.student]);
    if (!e || !e.an || !rs.length) return null;
    const cs = rs.map(r => window.SudoReport.studentCalc(e, r));
    const avg = a => Math.round(a.reduce((s, v) => s + v, 0) / a.length * 10) / 10;
    const rate = [0, 1, 2, 3, 4].map(d => { const v = cs.map(c => c.rate[d]).filter(x => x !== null); return v.length ? Math.round(avg(v)) : null; });
    const beh = {}; ['U', 'C', 'R', 'P'].forEach(k => { const v = cs.map(c => c.beh[k] && c.beh[k].r).filter(x => x !== null && x !== undefined); if (v.length) beh[k] = Math.round(avg(v)); });
    return { score: avg(cs.map(c => c.score)), n: rs.length, rate, beh };
  }
  // 분석지에 쓰는 학생 자료
  function reportData(sid, eid, avgOn) {
    const st = D.students[sid], r = D.results[rid(sid, eid)], e = byId[eid];
    if (!st || !r || !e || !e.an) return null;
    const hist = resultsOf(sid).map(x => ({ x, e: byId[x.exam] })).filter(o => o.e && o.e.an)
      .sort((a, b) => order(b.e, a.e)).map(o => { const sc = window.SudoReport.studentCalc(o.e, o.x).score; return { label: `${o.e.g}-${o.e.t} ${o.e.x}`, score: sc, me: o.e.id === eid, d: o.e.st && +o.e.st.avg > 0 ? Math.round((sc - o.e.st.avg) * 10) / 10 : null, o2: hubOrd(o.e.y, o.e.t, o.e.x) }; });
    // [HUB 연동] HUB "내신 결과"에서 보낸 점수 중, 이 앱에 문항 분석이 없는 시험을 점수 흐름에 더한다
    const seen = new Set(hist.map(h => h.o2));
    hubScores(st).forEach(h => { const o2 = hubOrd(h.y, h.t, h.x); if (seen.has(o2)) return; seen.add(o2); hist.push({ label: `${h.g || st.grade}-${h.t} ${h.x}`, score: h.score, me: false, d: +h.avg > 0 ? Math.round((h.score - h.avg) * 10) / 10 : null, o2, hub: true }); });
    hist.sort((a, b) => a.o2 - b.o2);
    const upto = hist.findIndex(h => h.me);
    return { name: st.name, res: r, avg: avgOn ? average(eid) : null, hist: upto >= 0 ? hist.slice(0, upto + 1) : hist };
  }

  // ---------- 담당 선생님별 보기 (원장님 · 관리자) ----------
  const OWNER = 'ilmvm66@gmail.com';
  const seeAll = () => !(ctx && ctx.me && ctx.me.role === 'teacher');
  function ownerName(email, all) {
    if (!email) return '담당 없음';
    if (email === OWNER) return '원장님';
    const m = (S.mem || []).find(x => x.email === email); if (m && m.name) return m.name + ' 선생님';
    // 관리자 화면(선생님 목록을 못 읽음): 그 선생님 학생들의 '담당 선생님' 이름 칸에서
    const names = {}; all.filter(x => x.owner === email && x.teacher).forEach(x => { names[x.teacher] = (names[x.teacher] || 0) + 1; });
    const best = Object.entries(names).sort((a, b) => b[1] - a[1])[0];
    return best ? best[0].replace(/\s*선생님$/, '') + ' 선생님' : email.split('@')[0];
  }
  function ownChips(all) {
    const cnt = {}; all.forEach(x => { const k = x.owner || ''; cnt[k] = (cnt[k] || 0) + 1; });
    const keys = Object.keys(cnt).filter(k => k).sort((a, b) => (a === OWNER ? -1 : b === OWNER ? 1 : ownerName(a, all).localeCompare(ownerName(b, all), 'ko')));
    const chip = (k, t, n) => `<button type="button" class="chip" data-own="${esc(k)}" aria-pressed="${S.own === k}">${esc(t)} ${n}</button>`;
    return `<div class="stown"><span class="dl">담당 선생님별로 보기</span><div class="punits">${chip('', '전체', all.length)}${keys.map(k => chip(k, ownerName(k, all).replace(/ 선생님$/, ''), cnt[k])).join('')}${cnt[''] ? chip('-', '담당 없음', cnt['']) : ''}</div></div>`;
  }
  function rowHtml(s) {
    const rs = resultsOf(s.id).map(r => ({ r, e: byId[r.exam] })).filter(o => o.e && o.e.an).sort((a, b) => order(a.e, b.e));
    const last = rs[0];
    const nrec = ((s.odap && s.odap.records) || []).length;
    const off = !isOn(s);
    return `<button type="button" class="srow ${s.id === S.sel ? 'on' : ''} ${off ? 'off' : ''}" data-st="${esc(s.id)}"><b>${esc(s.name)}${off ? ` <span class="pill stoff">${esc(stOf(s))}${s.statusAt ? ' ' + esc(md(s.statusAt)) + '~' : ''}</span>` : ''}</b><small>${esc(short(s.school))}중 ${s.grade}학년${s.cls ? ' · ' + esc(s.cls) : ''}${last ? ` · ${last.e.g}-${last.e.t} ${last.e.x} ${window.SudoReport.studentCalc(last.e, last.r).score}점` : ''}</small>
      <span class="spills"><span class="pill ${last ? 'ok' : 'mute'}" title="학교 시험의 틀린 번호를 넣으면 학생 분석지를 만들 수 있습니다">${last ? `시험 ${rs.length}개` : '시험 결과 없음'}</span><span class="pill ${nrec ? 'ok' : 'gold'}" title="교재 오답 입력 횟수">${nrec ? `교재 오답 ${nrec}번 입력` : '교재 오답 없음'}</span></span></button>`;
  }
  function groupsHtml(list, all) {
    const by = seeAll() ? S.by : (S.by === 'owner' ? 'none' : S.by);
    if (by === 'none') return list.map(rowHtml).join('');
    const key = s => (by === 'owner' ? s.owner || '' : by === 'school' ? s.school || '' : String(s.grade || ''));
    const name = k => (by === 'owner' ? ownerName(k, all) : by === 'school' ? k || '학교 없음' : `${k}학년`);
    const ks = [...new Set(list.map(key))].sort((a, b) => (by === 'owner' ? (a === OWNER ? -1 : b === OWNER ? 1 : !a ? 1 : !b ? -1 : name(a).localeCompare(name(b), 'ko')) : String(a).localeCompare(String(b), 'ko')));
    return ks.map(k => { const xs = list.filter(s => key(s) === k); return `<div class="sgh"><span>${esc(name(k))}</span><small>${xs.length}명</small></div>${xs.map(rowHtml).join('')}`; }).join('');
  }

  // ---------- 화면 ----------
  function render() {
    const every = studs();
    const all = every.filter(isOn), offs = every.filter(s => !isOn(s));
    if (seeAll() && !S.mem && ctx && ctx.me && (ctx.me.role === 'owner' || ctx.me.role === 'co')) ownOpts('');   // 선생님 이름 불러오기
    const schools = [...new Set(all.map(s => s.school))].sort((a, b) => a.localeCompare(b, 'ko'));
    const qq = (S.q || '').replace(/\s+/g, '');
    // 이름으로 찾을 때는 학교·학년 조건과 상관없이 모든 학생에서 찾는다
    const ownOk = s => !seeAll() || !S.own || (S.own === '-' ? !s.owner : s.owner === S.own);
    const list = qq ? every.filter(s => String(s.name).replace(/\s+/g, '').includes(qq)) : all.filter(s => ownOk(s) && (!S.school || s.school === S.school) && (!S.grade || String(s.grade) === String(S.grade)));
    const qNote = qq && (S.school || S.grade) ? `<p class="dl">이름으로 찾을 때는 학교·학년 조건과 상관없이 모든 학생에서 찾습니다.</p>` : '';
    if (S.sel && !D.students[S.sel]) S.sel = null;
    const st = S.sel ? D.students[S.sel] : null;
    $('#main').innerHTML = `
      <div class="head"><div><div class="kicker">교재 오답을 넣어 오답노트를 만들고, 시험 결과를 넣어 학생 분석지를 만듭니다</div><h1>학생</h1></div>
        <button type="button" class="btn" id="stNew">학생 등록</button></div>
      <div class="stgrid">
        <section class="card stlist" aria-label="학생 목록">
          ${seeAll() ? ownChips(all) : ''}
          <div class="row2"><label class="sel"><span>학교</span><select id="stSchool"><option value="">전체</option>${schools.map(s => `<option ${s === S.school ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
            <label class="sel"><span>학년</span><select id="stGrade"><option value="">전체</option>${[1, 2, 3].map(g => `<option value="${g}" ${String(g) === String(S.grade) ? 'selected' : ''}>${g}학년</option>`).join('')}</select></label>
            <label class="sel"><span>묶기</span><select id="stBy">${(seeAll() ? [['owner', '담당 선생님'], ['school', '학교'], ['grade', '학년'], ['none', '묶지 않기']] : [['none', '묶지 않기'], ['school', '학교'], ['grade', '학년']]).map(([v, t]) => `<option value="${v}" ${(seeAll() ? S.by : (S.by === 'owner' ? 'none' : S.by)) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
          <input type="search" id="stQ" class="bigsearch" placeholder="이름으로 찾기 (모든 학교에서)" value="${esc(S.q)}" aria-label="학생 찾기">${qNote}
          <div class="slist">${list.length ? groupsHtml(list, all) : ''
            || `<div class="empty">${all.length ? '조건에 맞는 학생이 없습니다.' : '아직 등록한 학생이 없습니다. 오른쪽 위 ‘학생 등록’을 눌러 주세요.'}</div>`}</div>
          ${!qq && offs.length ? `<button type="button" class="linkbtn stoffbtn" id="stOff">${S.off ? '쉬는 학생 접기' : `쉬는 학생 ${offs.length}명 보기 (휴회 ${offs.filter(s => stOf(s) === '휴회').length} · 졸업 ${offs.filter(s => stOf(s) === '졸업').length})`}</button>
            ${S.off ? `<div class="slist offlist">${['휴회', '졸업'].map(k => { const xs = offs.filter(s => stOf(s) === k && ownOk(s)); return xs.length ? `<div class="sgh"><span>${k}</span><small>${xs.length}명</small></div>${xs.map(rowHtml).join('')}` : ''; }).join('')}</div>` : ''}` : ''}
          <p class="dl">${ctx && ctx.me && ctx.me.role === 'teacher' ? '선생님이 등록한 학생만 보입니다.' : '원장님·관리자는 모든 학생을, 선생님은 본인이 등록한 학생만 봅니다.'}</p>
        </section>
        <section class="card" aria-label="학생 기록">${S.form ? formHtml() : st ? tabsHtml(st) + (S.tab === 'book' && H.WN && H.WN() ? '<div id="wnBox"><p class="dl">교재 오답을 불러오는 중…</p></div>' : S.tab === 'prac' && H.PR ? '<div id="prBox"></div>' : entryHtml(st)) : '<div class="empty">왼쪽에서 학생을 고르면 교재 오답과 시험 결과를 넣을 수 있습니다.</div>'}</section>
      </div>`;
    bind();
    if (st && !S.form && S.tab === 'prac' && H.PR) H.PR.panel($('#prBox'), st);
    if (st && !S.form && S.tab === 'book' && H.WN && H.WN()) H.WN().panel($('#wnBox'), st, render).catch(e => { const b = $('#wnBox'); if (b) b.innerHTML = `<div class="callout">교재 오답을 불러오지 못했습니다: ${esc(e.message)}</div>`; });
  }
  // [HUB 연동] HUB "내신 결과"에서 보낸 점수 (student.hub.scores) — 읽기만 한다
  const hubOrd = (y, t, x) => (+y || 0) * 100 + (+t || 0) * 10 + (String(x).indexOf('기말') >= 0 ? 1 : 0);
  const hubScores = st => (((st || {}).hub || {}).scores || []).filter(h => h && h.score != null && isFinite(+h.score)).map(h => Object.assign({}, h, { score: +h.score })).sort((a, b) => hubOrd(a.y, a.t, a.x) - hubOrd(b.y, b.t, b.x));
  function hubLine(st) {
    const a = hubScores(st).slice(-5); if (!a.length) return '';
    return `<p class="dl" style="margin:6px 0 2px" title="수학도서관 HUB의 내신 결과에서 보낸 점수입니다. HUB에서 고칩니다.">HUB 내신 결과 · ${a.map(h => `${h.y % 100}년 ${h.t}학기 ${esc(h.x)} <b>${h.score}</b>${h.fin ? '' : '<small>(가채점)</small>'}${+h.avg > 0 ? ` <small>평균 ${h.avg}</small>` : ''}`).join(' → ')}</p>`;
  }
  function tabsHtml(st) {
    const has = H.WN && H.WN();
    return hubTop(st) + hubLine(st);
  }
  function hubTop(st) {
    const has = H.WN && H.WN();
    return `<div class="sttop"><div><b class="stname">${esc(st.name)}</b> <span class="dl">${esc(st.school)} ${st.grade}학년${st.cls ? ' · ' + esc(st.cls) : ''}${st.teacher ? ' · 담당 ' + esc(st.teacher) : ''}${(S.tab === 'book' || S.tab === 'prac') && has ? ' <button type="button" class="linkbtn" id="stEdit2">정보 고치기</button>' : ''}</span></div>
      ${has ? `<div class="segx sm" role="tablist"><button type="button" role="tab" data-tab="book" aria-selected="${S.tab === 'book'}">교재 오답</button><button type="button" role="tab" data-tab="exam" aria-selected="${S.tab === 'exam'}">시험 결과</button>${H.PR ? `<button type="button" role="tab" data-tab="prac" aria-selected="${S.tab === 'prac'}">추천 · 테스트</button>` : ''}</div>` : ''}</div>`;
  }
  // 담당 바꾸기 (원장 · 원장 공동): 학생 · 시험 결과 · 문제지 · 풀이 기록을 새 담당에게 함께 넘김
  const canOwn = () => ctx && ctx.me && (ctx.me.role === 'owner' || ctx.me.role === 'co');
  function ownOpts(cur) {
    if (!S.mem) { S.mem = []; firebase.firestore().collection('members').get().then(q => { S.mem = q.docs.map(d => ({ email: d.id, name: d.data().name || d.id, role: d.data().role, active: d.data().active })).filter(m => m.active); if (!H.curView || H.curView === 'students') render(); }).catch(() => {}); }
    const list = [{ email: 'ilmvm66@gmail.com', name: '원장님' }].concat(S.mem);
    if (cur && !list.some(m => m.email === cur)) list.push({ email: cur, name: cur });
    return list.map(m => `<option value="${esc(m.email)}" ${m.email === cur ? 'selected' : ''}>${esc(m.name)}${m.email === 'ilmvm66@gmail.com' ? '' : ` (${esc(m.email.split('@')[0])})`}</option>`).join('');
  }
  async function moveOwner(id, to) {
    const db = firebase.firestore();
    for (const [c, f] of [['results', 'student'], ['sets', 'sid'], ['attempts', 'sid']]) {
      const q = await db.collection(c).where(f, '==', id).get();
      for (let i = 0; i < q.docs.length; i += 400) { const b = db.batch(); q.docs.slice(i, i + 400).forEach(d => b.update(d.ref, { owner: to })); await b.commit(); }
      q.docs.forEach(d => { if (c === 'results' && D.results[d.id]) D.results[d.id].owner = to; });
    }
  }
  function formHtml() {
    const f = S.form;
    return `<div class="head"><h2>${f.id ? '학생 정보 고치기' : '학생 등록'}</h2><button type="button" class="linkbtn" id="fX">닫기</button></div>
      <div class="addform">
        ${f.id ? '' : `<div class="segx sm" role="tablist"><button type="button" role="tab" data-fm="one" aria-selected="${!f.many}">한 명</button><button type="button" role="tab" data-fm="many" aria-selected="${!!f.many}">여러 명 한꺼번에</button></div>`}
        ${f.many ? `<label class="sel"><span>이름 <small>한 줄에 한 명</small></span><textarea id="fNames" rows="6" placeholder="김민준\n이서연">${esc(f.names || '')}</textarea></label>`
          : `<label class="sel"><span>이름</span><input id="fName" value="${esc(f.name || '')}" placeholder="예: 김민준"></label>`}
        <div class="row2"><label class="sel"><span>학교</span><input id="fSchool" list="fSchools" value="${esc(f.school || '')}" placeholder="예: 월촌중"><datalist id="fSchools">${H.schools.map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>
          <label class="sel"><span>학년</span><select id="fGrade">${[1, 2, 3].map(g => `<option value="${g}" ${+f.grade === g ? 'selected' : ''}>${g}학년</option>`).join('')}</select></label></div>
        <div class="row2"><label class="sel"><span>반 <small>선택</small></span><input id="fCls" value="${esc(f.cls || '')}" placeholder="예: 화목 A반"></label>
          <label class="sel"><span>담당 선생님 <small>선택</small></span><input id="fTeacher" value="${esc(f.teacher || '')}" placeholder="예: 홍길동"></label></div>
        ${f.id ? `<label class="sel"><span>상태 <small>휴회·졸업은 목록에서 빠지고 기록은 그대로 남습니다</small></span><select id="fStatus">${STATUS.map(x => `<option ${stOf(f) === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>` : ''}
        ${f.id && canOwn() ? `<label class="sel"><span>담당 계정 <small>이 학생이 보이는 선생님</small></span><select id="fOwner">${ownOpts(f.owner)}</select></label>` : ''}
        <div class="row2"><button type="button" class="btn" id="fSave">${f.id ? '저장' : '등록'}</button>${f.id && !isOn(f) ? '<button type="button" class="btn ghost danger" id="fDel">학생 지우기</button>' : ''}</div>
        ${f.id && isOn(f) ? '<p class="dl">학생 지우기는 상태가 휴회·졸업인 학생에게만 보입니다. 지우면 시험 결과·오답 기록까지 모두 사라집니다.</p>' : ''}</div>`;
  }
  function work(st, e) {
    const id = rid(st.id, e.id);
    if (!S.work || S.work.id !== id) {
      const r = D.results[id];
      S.work = { id, wrong: r ? r.wrong.slice() : [], picks: Object.assign({}, r ? r.picks : {}), partial: Object.assign({}, r ? r.partial : {}), saved: !!r };
    }
    return S.work;
  }
  function entryHtml(st) {
    const exs = examsFor(st);
    if (!S.exam || !exs.some(e => e.id === S.exam)) {
      const done = new Set(resultsOf(st.id).map(r => r.exam));
      S.exam = (exs.find(e => e.g === +st.grade && !done.has(e.id)) || exs.find(e => e.g === +st.grade) || exs[0] || {}).id || null;
    }
    const e = S.exam ? byId[S.exam] : null;
    const head = `<div class="head stHead"><div><span class="dl">${esc(st.school)} ${st.grade}학년${st.cls ? ' · ' + esc(st.cls) : ''}${st.teacher ? ' · 담당 ' + esc(st.teacher) : ''} <button type="button" class="linkbtn" id="stEdit">정보 고치기</button></span><h2 class="h2big">${esc(st.name)} 학생</h2></div>
      <label class="sel"><span>시험</span><select id="stExam">${exs.map(x => `<option value="${esc(x.id)}" ${x.id === S.exam ? 'selected' : ''}>${esc(label(x))}${D.results[rid(st.id, x.id)] ? ' ✓' : ''}${x.an.status === 'ai' ? ' · 검수 전' : ''}</option>`).join('')}</select></label></div>`;
    if (!e) return head + `<div class="empty">${esc(st.school)}에 분석된 시험이 아직 없습니다. 시험 등록에서 먼저 분석해 주세요.</div>`;
    const W = work(st, e), it = e.an.items;
    const res = { wrong: W.wrong, picks: W.picks, partial: W.partial, pickOn: S.pickOn };
    const C = window.SudoReport.studentCalc(e, res);
    const A = average(e.id);
    const cols = Math.min(12, it.length);
    const essays = it.filter(i => i[9]);
    const u = C.units[0];
    return head + `
      ${e.an.status === 'ai' ? '<p class="callout">이 시험은 AI가 분석했고 아직 검수 전입니다. 결과는 넣을 수 있고, 검수하면 분석지가 자동으로 바뀝니다.</p>' : ''}
      <div class="head"><b>틀린 번호를 누르세요</b><label class="chk"><input type="checkbox" id="stPickOn" ${S.pickOn ? 'checked' : ''}> 고른 답도 입력 <small>(선택 · 함정 분석용)</small></label></div>
      <div class="numgrid" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${it.map(i => { const w = C.lost[i[0]] > 0;
        return `<button type="button" class="nbtn ${i[9] ? 'es' : ''} ${w ? 'on' : ''}" data-no="${i[0]}" aria-pressed="${w}" aria-label="${i[0]}번${i[9] ? ' 서답형' : ''}${w ? ' 틀림' : ''}"><b>${i[0]}</b><small>${i[9] ? (w ? '-' + C.lost[i[0]] : '서답') : (W.picks[i[0]] || '')}</small></button>`; }).join('')}</div>
      ${S.pickFor ? `<div class="pickrow2"><span>${S.pickFor}번에서 고른 답</span>${PICKS.map(p => `<button type="button" class="chip" data-pick="${p}" aria-pressed="${W.picks[S.pickFor] === p}">${p}</button>`).join('')}<button type="button" class="linkbtn" data-pick="">모름</button></div>` : ''}
      <span class="dl">금색 = 틀림${S.pickOn ? ' · 아래 작은 글자 = 고른 답' : ''}${essays.length ? ` · ${essays.map(i => i[0]).join('·')}번은 서답형 (받은 점수를 아래에)` : ''}</span>
      ${essays.length ? `<div class="essays">${essays.map(i => `<label class="sel"><span>서답 ${i[0]}번</span><span class="einp"><input type="number" step="0.1" min="0" max="${i[1]}" data-ess="${i[0]}" value="${W.partial[i[0]] !== undefined ? esc(W.partial[i[0]]) : ''}" placeholder="${i[1]}"> / ${i[1]}점</span></label>`).join('')}</div>` : ''}
      <div class="kpis4">
        <div class="kpi dark"><span>점수</span><b>${C.score}점</b><small>${C.total}점 만점 · 자동 계산</small></div>
        <div class="kpi"><span>틀린 문항</span><b>${C.wrongNos.length}개</b><small>${C.wrongNos.length ? C.wrongNos.join('·') + '번' : '없음'}</small></div>
        <div class="kpi gold"><span>잃은 점수 1위</span><b class="sm2">${u ? esc(u[0].replace(/^\d+\./, '')) : '—'}</b><small>${u ? Math.round(u[1] * 10) / 10 + '점' : ''}</small></div>
        <div class="kpi"><span>학원생 평균</span><b>${A ? A.score + '점' : '—'}</b><small>${A ? A.n + '명 기준' : '같은 시험 입력 없음'}</small></div></div>
      <div class="stfoot"><label class="chk"><input type="checkbox" id="stAvg" ${S.avgOn ? 'checked' : ''}> 분석지에 학원생 평균 비교 넣기 <small>(같은 시험 입력한 학원생 ${A ? A.n : 0}명)</small></label>
        <div class="row2">${W.saved ? '<button type="button" class="btn ghost sm danger" id="stDelRes">이 시험 결과 지우기</button>' : ''}<button type="button" class="btn ghost" id="stSave">저장</button><button type="button" class="btn gold" id="stReport">저장하고 학생 분석지 만들기</button></div></div>`;
  }

  function bind() {
    $('#stNew').onclick = () => { const me = ctx && ctx.me; S.form = { school: S.school || (S.sel && D.students[S.sel] ? D.students[S.sel].school : '') || (me && me.schools && me.schools[0]) || '', grade: S.grade || (me && me.grades && me.grades[0]) || 2, teacher: me && me.role !== 'owner' ? me.name || '' : '' }; render(); };
    $('#stSchool').onchange = ev => { S.school = ev.target.value; keep(); render(); };
    $('#stGrade').onchange = ev => { S.grade = ev.target.value; keep(); render(); };
    const sb = $('#stBy'); if (sb) sb.onchange = ev => { S.by = ev.target.value; keep(); render(); };
    const so = $('#stOff'); if (so) so.onclick = () => { S.off = !S.off; keep(); render(); };
    $$('[data-own]').forEach(c => c.onclick = () => { S.own = S.own === c.dataset.own ? '' : c.dataset.own; keep(); render(); });
    let t; $('#stQ').oninput = ev => { clearTimeout(t); t = setTimeout(() => { S.q = ev.target.value; render(); const n = $('#stQ'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
    $$('[data-st]').forEach(b => b.onclick = () => { S.sel = b.dataset.st; S.form = null; S.exam = null; S.work = null; S.pickFor = null; keep(); render(); });
    if (S.form) return bindForm();
    const st = S.sel && D.students[S.sel]; if (!st) return;
    $$('[data-tab]').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; keep(); render(); });
    if (S.tab === 'prac' && H.PR) { const e2 = $('#stEdit2'); if (e2) e2.onclick = () => { S.form = Object.assign({}, st); render(); }; return; }
    if (S.tab === 'book' && H.WN && H.WN()) { const e2 = $('#stEdit2'); if (e2) e2.onclick = () => { S.form = Object.assign({}, st); render(); }; return; }
    $('#stEdit').onclick = () => { S.form = Object.assign({}, st); render(); };
    const ex = $('#stExam'); if (ex) ex.onchange = () => { S.exam = ex.value; S.work = null; S.pickFor = null; render(); };
    const e = S.exam && byId[S.exam]; if (!e) return;
    const W = S.work;
    $('#stPickOn').onchange = ev => { S.pickOn = ev.target.checked; S.pickFor = null; keep(); render(); };
    $('#stAvg').onchange = ev => { S.avgOn = ev.target.checked; keep(); };
    $$('.nbtn').forEach(b => b.onclick = () => {
      const no = +b.dataset.no, i = e.an.items.find(x => x[0] === no);
      if (i[9]) { // 서답형: 누르면 0점 ↔ 만점
        if (W.partial[no] !== undefined && W.partial[no] !== '' && +W.partial[no] < i[1]) delete W.partial[no]; else W.partial[no] = 0;
        S.pickFor = null; render(); return;
      }
      const k = W.wrong.indexOf(no);
      if (k >= 0) { W.wrong.splice(k, 1); delete W.picks[no]; S.pickFor = null; }
      else { W.wrong.push(no); W.wrong.sort((a, b) => a - b); S.pickFor = S.pickOn ? no : null; }
      render();
    });
    $$('[data-pick]').forEach(b => b.onclick = () => { if (b.dataset.pick) W.picks[S.pickFor] = b.dataset.pick; else delete W.picks[S.pickFor]; S.pickFor = null; render(); });
    $$('[data-ess]').forEach(inp => inp.onchange = () => {
      const no = +inp.dataset.ess, i = e.an.items.find(x => x[0] === no);
      if (inp.value === '' || +inp.value >= i[1]) delete W.partial[no]; else W.partial[no] = Math.max(0, +inp.value);
      render();
    });
    const save = async () => {
      const res = { wrong: W.wrong, picks: W.picks, partial: W.partial, pickOn: S.pickOn };
      const C = window.SudoReport.studentCalc(e, res);
      const doc = { owner: st.owner || (ctx && ctx.me ? ctx.me.email : ''), student: st.id, exam: e.id, wrong: W.wrong.slice(), picks: Object.assign({}, W.picks), partial: Object.assign({}, W.partial), pickOn: S.pickOn, score: C.score, total: C.total, at: now() };
      const old = D.results[W.id]; if (old && old.note) doc.note = old.note;
      if (ctx) await ctx.saveResult(W.id, doc);
      D.results[W.id] = Object.assign({ id: W.id }, doc); W.saved = true;
      return doc;
    };
    $('#stSave').onclick = async ev => { ev.currentTarget.disabled = true; try { await save(); toast('저장했습니다'); render(); } catch (er) { toast('저장하지 못했습니다: ' + er.message); ev.currentTarget.disabled = false; } };
    $('#stReport').onclick = async ev => { ev.currentTarget.disabled = true; try { await save(); H.openStudentReport(st.id, e.id, S.avgOn); } catch (er) { toast('저장하지 못했습니다: ' + er.message); ev.currentTarget.disabled = false; } };
    const dr = $('#stDelRes'); if (dr) dr.onclick = async () => {
      if (!confirm(`${st.name} 학생의 ${label(e)} 결과를 지울까요?`)) return;
      try { if (ctx) await ctx.deleteResult(W.id); delete D.results[W.id]; S.work = null; toast('지웠습니다'); render(); } catch (er) { toast('지우지 못했습니다: ' + er.message); }
    };
  }
  function bindForm() {
    const f = S.form;
    $('#fX').onclick = () => { S.form = null; render(); };
    $$('[data-fm]').forEach(b => b.onclick = () => { read(); f.many = b.dataset.fm === 'many'; render(); });
    function read() {
      if ($('#fName')) f.name = $('#fName').value.trim(); if ($('#fNames')) f.names = $('#fNames').value;
      f.school = $('#fSchool').value.trim(); f.grade = +$('#fGrade').value; f.cls = $('#fCls').value.trim(); f.teacher = $('#fTeacher').value.trim();
    }
    $('#fSave').onclick = async ev => {
      read();
      if (f.school && !/중$/.test(f.school)) f.school += '중';
      const names = f.many ? (f.names || '').split(/\n|,/).map(x => x.trim()).filter(Boolean) : [f.name].filter(Boolean);
      if (!names.length) { toast('이름을 넣어 주세요'); return; }
      if (!f.school) { toast('학교를 넣어 주세요'); return; }
      ev.currentTarget.disabled = true;
      try {
        let last = null;
        for (const name of names) {
          const id = f.id || ('s' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
          const fo = $('#fOwner'), newOwner = fo ? fo.value : '';
          const doc = { name, school: f.school, grade: f.grade, cls: f.cls || '', teacher: f.teacher || '', addedAt: f.addedAt || now(), editedAt: now(), owner: newOwner || f.owner || (ctx && ctx.me ? ctx.me.email : '') };
          const fs2 = $('#fStatus');
          if (f.id && fs2) { const v = fs2.value; doc.status = v; doc.statusAt = v !== stOf(f) ? now() : (f.statusAt || ''); }
          if (newOwner && f.owner && newOwner !== f.owner) {
            const m = (S.mem || []).find(x => x.email === newOwner); if (!f.teacher || f.teacher === '원장' || (S.mem || []).some(x => x.name === f.teacher)) doc.teacher = m ? m.name : '원장';
            if (ctx) await ctx.saveStudent(id, doc);
            await moveOwner(id, newOwner);
          } else if (ctx) await ctx.saveStudent(id, doc);
          D.students[id] = Object.assign({ id }, D.students[id] || {}, doc); last = id;
        }
        toast(f.id ? '저장했습니다' : `${names.length}명을 등록했습니다`);
        S.form = null; S.sel = last; S.school = f.school; S.grade = String(f.grade); S.exam = null; S.work = null; keep(); render();
      } catch (er) { toast('저장하지 못했습니다: ' + er.message); ev.currentTarget.disabled = false; }
    };
    const fd = $('#fDel'); if (fd) fd.onclick = async () => {
      const rs = resultsOf(f.id).map(r => r.id);
      if (!confirm(`${f.name} 학생과 시험 결과 ${rs.length}건을 지울까요?`)) return;
      try { if (ctx) await ctx.deleteStudent(f.id, rs); rs.forEach(r => delete D.results[r]); delete D.students[f.id]; S.form = null; S.sel = null; keep(); toast('지웠습니다'); render(); }
      catch (er) { toast('지우지 못했습니다: ' + er.message); }
    };
  }
  const select = id => { if (!D.students[id]) return; S.sel = id; S.form = null; S.exam = null; S.work = null; S.pickFor = null; S.tab = 'book'; S.school = ''; S.grade = ''; S.q = ''; keep(); };
  return { render, reportData, average, studs, resultsOf, label, select };
};
