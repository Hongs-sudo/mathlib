// 교재 PDF의 글자층으로 '구역(단원·회차) · 문항 번호 · 쪽'과 해설지의 '빠른정답'을 읽습니다.
// AI를 쓰지 않아 비용이 들지 않습니다. 글자층이 없는 스캔본은 빈 결과를 돌려줍니다.

export const normNo = (s) => { const d = String(s ?? '').replace(/[^0-9]/g, ''); return d ? String(parseInt(d, 10)) : ''; };
export const normKey = (s) => String(s || '').replace(/\s+/g, '').replace(/[·•]/g, '');
// "시험지/1.1 유리수와 소수1.1 유리수와 소수"처럼 겹쳐 읽힌 제목 정리
export const cleanLabel = (s) => { s = String(s || '').replace(/\s+/g, ' ').trim(); const m = s.match(/^(.*?)(.{3,}?)\s?\2$/); return m ? (m[1] + m[2]).trim() : s; };
// 예) "1.1 삼각형의 성질 1회차 - 2레벨"
const HEAD = /(\d+(?:\.\d+)+)\s*([^\d\s][^\n]*?)\s*(\d+)\s*회차(?:\s*-\s*\d+\s*레벨)?/;

// 한 쪽의 글자 조각 → 줄(단 구분 포함)
export async function pageText(pdf, n) {
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const raw = tc.items.filter((it) => it.str && it.str.trim()).map((it) => ({
    s: it.str, x: it.transform[4], y: vp.height - it.transform[5], h: Math.abs(it.transform[3]) || it.height || 0, w: it.width || 0, f: it.fontName,
  }));
  // 굵게 보이려고 같은 글자를 같은 자리에 두 번 찍은 교재가 있어 겹친 조각은 하나만 남김
  const items = [];
  for (const it of raw) if (!items.some((o) => o.s === it.s && Math.abs(o.x - it.x) < 0.6 && Math.abs(o.y - it.y) < 0.6)) items.push(it);
  return { W: vp.width, H: vp.height, items };
}

export function lines(items, W, split = true) {
  const cols = split ? [items.filter((i) => i.x < W * 0.5), items.filter((i) => i.x >= W * 0.5)] : [items];
  const out = [];
  cols.forEach((arr, c) => {
    const sorted = [...arr].sort((a, b) => a.y - b.y || a.x - b.x);
    let cur = null;
    for (const it of sorted) {
      if (cur && Math.abs(it.y - cur.y) <= Math.max(2, (it.h || 8) * 0.45)) cur.items.push(it);
      else { cur = { y: it.y, col: c, items: [it] }; out.push(cur); }
    }
  });
  out.forEach((l) => { l.items.sort((a, b) => a.x - b.x); l.text = joinItems(l.items); });
  return out;
}
function joinItems(arr) {
  let s = '';
  arr.forEach((it, i) => { const prev = arr[i - 1]; if (prev && it.x - (prev.x + prev.w) > (it.h || 8) * 0.25) s += ' '; s += it.s; });
  return s.replace(/\s+/g, ' ').trim();
}

// 문제 PDF 한 쪽 → { head, nos }
export function readProblemPage({ W, H, items }) {
  const all = lines(items, W, false);
  const top = all.filter((l) => l.y < H * 0.12);
  const headLine = all.find((l) => HEAD.test(l.text));
  const head = headLine ? headLine.text.match(HEAD)[0] : (top[0]?.text || '');
  const hs = items.map((i) => i.h).filter(Boolean).sort((a, b) => a - b);
  const med = hs[Math.floor(hs.length / 2)] || 10;
  const nos = [];
  for (const l of lines(items, W, true)) {
    if (l.y < H * 0.07 || l.y > H * 0.93) continue;
    const first = l.items[0];
    const t = l.text.split(' ')[0]; // 숫자가 한 글자씩 쪼개져 있어도 줄로 합친 뒤 첫 덩어리를 봄
    if (/^\d{1,4}$/.test(t) && Number(t) > 0 && (first.h >= 12 || first.h >= med * 1.08 || l.text === t)) nos.push(t);
  }
  // 번호 순서 단원 나누기용: 줄 맨 앞 두 조각 안의 큰 글씨 숫자 (다른 글자와 붙어 읽힌 '08【주관식…', 앞에 ②가 낀 '②11 …'도 잡음)
  const seqNos = [];
  for (const l of lines(items, W, true)) {
    if (l.y < H * 0.07 || l.y > H * 0.93) continue;
    const it = l.items.slice(0, 2).find((x) => /^\d{1,3}$/.test(String(x.s).trim()) && x.h >= Math.max(12, med * 1.3));
    if (it) seqNos.push(String(it.s).trim());
  }
  return { head: cleanLabel(head), nos, seqNos };
}

// 문제 PDF 전체 → 구역 목록
export async function readOutline(pdf, onProgress) {
  const raw = []; let textPages = 0;
  for (let p = 1; p <= pdf.numPages; p++) {
    const pt = await pageText(pdf, p);
    if (pt.items.length > 3) textPages++;
    const r = readProblemPage(pt);
    onProgress?.(p, pdf.numPages);
    if (r.nos.length || r.seqNos.length) raw.push({ p, ...r });
  }
  let sections = []; let where = {};
  for (const { p, head, nos } of raw) {
    const key = normKey(head) || 'p' + p;
    let sec = sections.find((s) => s.key === key);
    if (!sec) { sec = { key, label: head || `${p}쪽`, pages: [], nos: [], hits: [] }; sections.push(sec); }
    nos.forEach((no) => sec.hits.push([no, p]));
  }
  // "01"처럼 앞에 0을 붙이는 교재면 같은 자릿수만 문항 번호로 인정 (장 표지의 쪽 번호 등 제외)
  for (const sec of sections) {
    const z = sec.hits.find(([no]) => /^0\d/.test(no));
    for (const [no, p] of sec.hits) {
      if (z && no.length !== z[0].length) continue;
      if (!sec.nos.includes(no)) sec.nos.push(no);
      if (!sec.pages.includes(p)) sec.pages.push(p);
      where[sec.key + '|' + normNo(no)] ??= p;
    }
    delete sec.hits;
  }
  // 단원 제목이 그림이라 글자로 없는 교재(예: 기출문제 마스터): 쪽 맨 위 줄이 매번 달라 구역이 수십 개로 쪼개짐.
  // 이런 책은 문항 번호가 단원마다 01부터 다시 시작하므로, 번호가 처음으로 돌아가는 곳에서 단원을 나눈다. (11-30, 중1-2 기말대비 C)
  // 쪽 위 단원 제목이 한 박자 늦게 바뀌는 교재(예: 중2-2 내신대비D — 10쪽부터 '사각형의 성질' 1번인데 제목은 아직 '삼각형의 성질'):
  // 같은 제목 안에서 번호가 1로 돌아가면 다음 단원이 시작된 것으로 보고 넘김. 이렇게 읽어 문항이 더 많이(겹침 없이) 잡힐 때만 씀.
  const lag = byHeadLag(raw, sections);
  if (lag && Object.keys(lag.where).length > Object.keys(where).length) ({ sections, where } = lag);
  const anyHead = raw.some((r) => HEAD.test(r.head));
  const seq = bySequence(raw);
  if (!anyHead && seq.sections.length >= 2 && sections.filter((s) => s.nos.length).length > seq.sections.length * 2) ({ sections, where } = seq);
  return { sections: sections.filter((s) => s.nos.length), where, textPages, pages: pdf.numPages };
}

function byHeadLag(raw, base) {
  const order = base.map((s) => s.key);
  if (order.length < 2) return null;
  const zero = raw.some((r) => r.nos.some((n) => /^0\d/.test(n)));
  const len = zero ? (raw.flatMap((r) => r.nos).find((n) => /^0\d/.test(n)) || '00').length : 0;
  const secs = base.map((s) => ({ key: s.key, label: s.label, pages: [], nos: [] }));
  const where = {}; let cur = -1, last = 0, moved = 0;
  for (const r of raw) {
    const hi = order.indexOf(normKey(r.head) || 'p' + r.p);
    if (hi > cur) { cur = hi; last = 0; }
    for (const no of r.nos) {
      if (len && no.length !== len) continue;
      const n = parseInt(no, 10);
      if (n === 1 && last > 1 && cur + 1 < secs.length) { cur++; last = 0; moved++; }
      const sc = secs[cur]; if (!sc) continue;
      const k = sc.key + '|' + normNo(no);
      if (k in where) continue;
      where[k] = r.p; sc.nos.push(no); if (!sc.pages.includes(r.p)) sc.pages.push(r.p);
      last = Math.max(last, n);
    }
  }
  if (!moved) return null;
  secs.forEach((sc) => sc.nos.sort((a, b) => parseInt(a, 10) - parseInt(b, 10)));
  return { sections: secs, where };
}

// 번호 순서로 단원 나누기: 번호가 1(또는 01)로 돌아가면 새 단원. 제목은 그 단원 쪽들의 '1.3 작도와 합동' 같은 줄에서, 없으면 'n단원'.
function bySequence(raw) {
  const all = (r) => (r.seqNos && r.seqNos.length ? r.seqNos : r.nos);
  const zero = raw.some((r) => all(r).some((n) => /^0\d/.test(n)));
  const len = zero ? (raw.flatMap(all).find((n) => /^0\d/.test(n)) || '00').length : 0;
  const sections = []; const where = {}; let cur = null; let last = 0;
  const TITLE = /^(\d+\.\d+)\s*([가-힣][가-힣\s·와과의]{1,24})$/;
  const cand = [];
  for (const r of raw) for (const no of all(r)) if (!len || no.length === len) cand.push({ p: r.p, head: r.head, no, n: parseInt(no, 10) });
  for (let i = 0; i < cand.length; i++) {
    const { p, head, no, n } = cand[i];
    {
      // 건너뛴 번호(예: 07 다음 10)는 그다음 번호가 이어질 때만 인정 — 사진 속 날짜 같은 큰 숫자 거르기
      if (cur && n > last + 1 && n <= last + 4) { const nx = cand[i + 1]; if (nx && nx.n !== n + 1 && nx.n !== 1) continue; }
      // 순서를 이어 가는 번호만 문항 번호로 봄 (표 안의 숫자 등 제외): 다음 번호(빠진 번호 몇 개까지 허용) 또는 01로 다시 시작
      if (cur && n === 1 && last > 1) { cur = null; }
      else if (cur && (n <= last || n > last + 4)) continue;
      if (!cur) { cur = { k: sections.length + 1, pages: [], nos: [], titles: {} }; sections.push(cur); }
      last = n;
      if (!cur.nos.includes(no)) cur.nos.push(no);
      if (!cur.pages.includes(p)) cur.pages.push(p);
      const t = String(head || '').trim().match(TITLE); if (t) { const lab = `${t[1]} ${t[2].trim()}`; cur.titles[lab] = (cur.titles[lab] || 0) + 1; }
      cur.where = cur.where || {}; cur.where[normNo(no)] ??= p;
    }
  }
  // 사이에 빠진 번호(글자층에 안 보이는 번호)는 바로 앞 번호의 쪽으로 채움 — 오답 입력 버튼이 빠지지 않게
  sections.forEach((sc) => {
    const ns = sc.nos.map((x) => parseInt(x, 10)); const w = len || 1; const fill = [];
    for (let k = 2; k <= Math.max(...ns); k++) if (!ns.includes(k) && ns.includes(k - 1)) { const no = String(k).padStart(w, '0'); fill.push(no); sc.where[String(k)] ??= sc.where[String(k - 1)]; ns.push(k); }
    if (fill.length) sc.nos = [...sc.nos, ...fill].sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  });
  const out = sections.map((sc) => {
    const best = Object.entries(sc.titles).sort((a, b) => b[1] - a[1])[0];
    const label = best ? best[0] : `${sc.k}단원 (${sc.pages[0]}쪽~)`;
    // 키는 제목 그대로(해설지의 '1.3 작도와 합동' 제목과 맞춰 정답을 찾음), 제목이 없거나 겹치면 'n단원'
    let key = best ? normKey(best[0]) : `${sc.k}단원`;
    if (sections.some((o) => o !== sc && o._key === key)) key = `${sc.k}단원${key}`;
    sc._key = key;
    Object.entries(sc.where).forEach(([no, p]) => { where[key + '|' + no] = p; });
    return { key, label, pages: sc.pages, nos: sc.nos, seq: true };
  });
  return { sections: out, where };
}

// 해설 PDF → { ans: {구역키|번호: 정답}, sol: {구역키|번호: [잘라낼 영역…]} }
// 1) 빠른정답 표  2) 그래도 빠진 번호는 상세 해설의 "01 정답 ④" 줄에서 보충
// sol: 상세 해설에서 그 문항 해설이 차지하는 영역(다음 단·쪽으로 이어지면 여러 조각)
// keys: 문제 PDF에서 읽은 구역 키 목록 (제목 줄을 알아보는 데 씀)
export async function readAnswerBook(pdf, keys = []) {
  const known = new Set(keys);
  // 문제 PDF가 '1.3 작도와 합동'처럼 회차 없이 나뉜 교재: 해설지에 쪽마다 깔린 '…n회차 - n레벨' 글자는 틀(숨은 글자)이라 지우고, 아는 제목만 구역으로 봄
  const plain = keys.length > 0 && keys.every((k) => /^(\d+(\.\d+)+[^/]*|\d+단원.*)$/.test(k) && !/회차/.test(k));
  const JUNK = /\d+(?:\.\d+)+\s*[^\d\n]*?\s*\d+\s*회차(?:\s*-\s*\d+\s*레벨)?/g;
  const tidy = (t) => (plain ? t.replace(/[\u0000-\u001f]/g, ' ').replace(JUNK, ' ').replace(/\s+/g, ' ').trim() : t);
  const headOf = (t) => { if (plain) { const k = normKey(cleanLabel(t)); if (known.has(k)) return k; const k2 = k.replace(/^[^/]+\//, ''); return known.has(k2) ? k2 : null; } const m = t.match(HEAD); if (m) return normKey(m[0]); const k = normKey(cleanLabel(t)); if (known.has(k)) return k; if (/^\S+\/\S/.test(t) && !/\d\s*\/\s*\d/.test(t)) return k; return null; };
  const quick = {}, detail = {}, sol = {};
  let secQ = null, secD = null, open = null;
  const close = () => { if (open && open.segs.length) sol[open.k] = open.segs; open = null; };
  for (let p = 1; p <= pdf.numPages; p++) {
    const pt = await pageText(pdf, p);
    if (plain) { // 숨은 글자 층(다른 교재의 '…회차' 해설이 같은 자리에 깔림)은 그 글꼴째 뺌
      const ghost = new Set(pt.items.filter((i) => /회차/.test(i.s)).map((i) => i.f));
      if (ghost.size) pt.items = pt.items.filter((i) => !ghost.has(i.f));
    }
    const ls = lines(pt.items, pt.W, true);
    if (plain) for (const l of ls) l.text = tidy(l.text);
    const isQuick = ls.some((l) => /빠른\s*정답/.test(l.text));
    if (isQuick) {
      for (const l of ls) {
        if (/^(빠른\s*정답|정답과\s*해설)$/.test(l.text)) continue;
        const h = headOf(l.text); if (h) { secQ = h; continue; }
        if (!secQ) continue;
        parsePairs(l.items.map((i) => i.s.trim()).filter(Boolean)).forEach(([no, ans]) => { const k = secQ + '|' + normNo(no); if (!(k in quick)) quick[k] = ans; });
      }
      continue;
    }
    const { W, H } = pt;
    for (const c of [0, 1]) {
      const body = ls.filter((l) => l.col === c && l.y > H * 0.075 && l.y < H * 0.93);
      if (!body.length) continue;
      const its = body.flatMap((l) => l.items);
      const x0 = Math.min(...its.map((i) => i.x)) - 3;
      const other = ls.filter((l) => l.col === 1 && l.y > H * 0.075 && l.y < H * 0.93).flatMap((l) => l.items);
      const x1 = c === 0 ? (other.length ? Math.min(...other.map((i) => i.x)) - 6 : W / 2) : W - 12; // 수식이 그림으로 들어간 교재가 있어 글자 끝 대신 쪽 끝까지 (여백은 잘라 낼 때 정리)
      const top = Math.min(...body.map((l) => l.y - (l.items[0].h || 10))) - 2;
      const foot = ls.filter((l) => l.y >= H * 0.93).map((l) => l.y - (l.items[0].h || 10));
      const bottom = (foot.length ? Math.min(...foot) : H * 0.95) - 3;
      const marks = [];
      for (const l of body) {
        const h = headOf(l.text);
        if (h) { marks.push({ type: 'head', k: h, top: l.y - (l.items[0].h || 10) - 2 }); continue; }
        const m = l.text.match(/^(\d{1,3})\s*정답\s*(.*)$/);
        if (m) marks.push({ type: 'sol', no: m[1], ans: m[2], base: l.y, top: l.y - (l.items[0].h || 10) - 2 });
      }
      marks.sort((a, b) => a.top - b.top);
      // 앞 단·쪽에서 이어지는 해설
      const firstTop = marks.length ? marks[0].top : bottom;
      if (open && firstTop - top > 12 && open.segs.length < 3) open.segs.push({ p, x0, x1, y0: top, y1: firstTop - 2 });
      marks.forEach((mk, i) => {
        const next = marks[i + 1]?.top ?? bottom;
        if (mk.type === 'head') { close(); secD = mk.k; return; }
        close();
        if (!secD) return;
        const k = secD + '|' + normNo(mk.no);
        if (mk.ans && !(k in detail)) detail[k] = mk.ans.replace(/\s*\/\s*/g, '/').trim();
        open = { k, segs: [{ p, x0, x1, y0: mk.base + 2, y1: next - 2 }] };
      });
    }
  }
  close();
  return { ans: { ...detail, ...quick }, sol };
}
export async function readAnswers(pdf, keys = []) { return (await readAnswerBook(pdf, keys)).ans; }
// "1 28 2 115 3 ①, ③ 4 58 / 5" → [[1,'28'],[2,'115'],[3,'①, ③'],[4,'58 / 5']]
function parsePairs(toks) {
  const res = []; let i = 0;
  while (i < toks.length && !/^\d{1,2}$/.test(toks[i])) i++;
  while (i < toks.length) {
    const no = Number(toks[i]); let j = i + 1; const ans = [];
    while (j < toks.length) {
      if (ans.length && toks[j] === String(no + 1) && !/[\/,]$/.test(ans[ans.length - 1])) break;
      ans.push(toks[j]); j++;
    }
    if (ans.length) res.push([no, ans.join(' ').replace(/\s*,\s*/g, ', ').replace(/\s*\/\s*/g, '/')]);
    i = j;
  }
  return res;
}

// 해설지 단원 이름 앞에 '고난도/'·'시험지/' 같은 머리말이 붙어 문제집 단원과 이름이 어긋난 교재:
// 머리말을 뺀 이름이 문제집 단원과 같으면 그 이름으로도 찾을 수 있게 (저장된 것은 그대로, 읽은 뒤 메모리에서만)
export function alignKeys(o) {
  if (!o || o._aligned) return o;
  const secs = new Set((o.sections || []).map((s) => s.key));
  for (const f of ['ans', 'sol']) {
    const m = o[f]; if (!m) continue;
    for (const k of Object.keys(m)) {
      const j = k.lastIndexOf('|'), sec = k.slice(0, j);
      if (secs.has(sec)) continue;
      const bare = sec.replace(/^[^/]+\//, '');
      if (bare !== sec && secs.has(bare) && !(bare + k.slice(j) in m)) m[bare + k.slice(j)] = m[k];
    }
  }
  Object.defineProperty(o, '_aligned', { value: true, enumerable: false });
  return o;
}
