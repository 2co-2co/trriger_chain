/* ui.js
 * 탭 전환, 설계 폼, 연쇄 분석, 기본 점검 화면
 *
 * 폼 규칙
 *   data-k="vars.0.name"  → 입력값을 프로젝트(P)의 그 경로에 바로 저장
 *   data-t="num|numn|bool|list" → 저장 전에 값 종류 변환
 *   select·체크박스·data-r이 붙은 입력은 바뀌면 화면을 다시 그림
 *   일반 글자 입력은 다시 그리지 않음 (입력 중 커서가 튀지 않게)
 */
(function () {
  const TCL = window.TCL;
  const L = TCL.L;
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ent = (o) => Object.entries(o);
  const TABS = ['home', 'design', 'graph', 'chain', 'sim', 'check'];

  let P; // 현재 프로젝트
  const defaultG = () => ({ mode: 'flow', sel: null, key: null, hide: [], edges: {}, zoom: null });
  const ui = { tab: 'home', sub: 'vars', npc: null, trig: null, chain: null, force: false, chainBase: 'start', simAll: false, g: defaultG() };
  const SIM_KEY = 'trigger-chain-sim-v1';
  let SIM = null; // { s: 현재 상태, log: [기록], hist: [이전 상태들] }
  let lastG = null, lastZ = 1;

  /* ---------- 경로로 읽고 쓰기 ---------- */
  function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
  }
  function setPath(obj, path, val) {
    const ks = path.split('.');
    let o = obj;
    for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    o[ks[ks.length - 1]] = val;
  }
  function coerce(el) {
    const t = el.dataset.t;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    if (t === 'num') return v === '' ? 0 : Number(v);
    if (t === 'numn') return v === '' ? null : Number(v);
    if (t === 'bool') return v === true || v === 'true';
    if (t === 'list') return String(v).split(',').map((x) => x.trim()).filter(Boolean);
    return v;
  }

  /* ---------- 입력 요소 만들기 ---------- */
  function opts(list, cur) {
    const has = list.some(([v]) => String(v) === String(cur));
    const all = !has && cur !== '' && cur != null ? [[cur, '(삭제된 항목)']].concat(list) : list;
    return all.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`).join('');
  }
  function S(k, cur, list, o) {
    o = o || {};
    return `<select data-k="${k}"${o.t ? ` data-t="${o.t}"` : ''}${o.cls ? ` class="${o.cls}"` : ''} aria-label="${esc(o.label || '')}">${opts(list, cur)}</select>`;
  }
  function I(k, val, o) {
    o = o || {};
    return `<input data-k="${k}"${o.t ? ` data-t="${o.t}"` : ''}${o.type ? ` type="${o.type}" step="any"` : ''} value="${esc(val ?? '')}" placeholder="${esc(o.ph || '')}"${o.cls ? ` class="${o.cls}"` : ''} aria-label="${esc(o.label || o.ph || '')}"${o.r ? ' data-r' : ''}>`;
  }
  const N = (k, val, o) => I(k, val, Object.assign({}, o, { type: 'number', t: (o && o.t) || 'num' }));
  const B = (k, val, o) => S(k, String(!!val), [['true', 'True'], ['false', 'False']], Object.assign({}, o, { t: 'bool' }));
  function VAL(k, def, val, o) {
    if (!def) return I(k, val, o);
    if (def.type === 'bool') return B(k, val, o);
    if (def.type === 'choice') return S(k, val, def.options.map((x) => [x, x]), o);
    return N(k, val, o);
  }

  const varOpts = () => (P.vars.length ? P.vars.map((v) => [v.id, `${v.name} (${L.scope[v.scope]})`]) : [['', '(변수 없음)']]);
  const attrOpts = () => P.attrs.map((a) => [a.id, a.name]);
  const npcOpts = (specials) => (specials || []).map((s) => [s, TCL.SPECIAL[s]]).concat(P.npcs.map((n) => [n.id, n.name]));
  const trigOpts = () => (P.triggers.length ? P.triggers.map((t) => [t.id, (t.group ? `[${t.group}] ` : '') + t.name]) : [['', '(트리거 없음)']]);
  function opsFor(def, allowIn) {
    if (def && def.type === 'number') {
      const o = TCL.NUM_OPS.slice();
      if (allowIn && def.levels && def.levels.length) o.push('in');
      return o.map((x) => [x, L.op[x]]);
    }
    return TCL.EQ_OPS.map((x) => [x, L.op[x]]);
  }
  const signCls = (s) => (s === '+' ? 'p' : s === '-' ? 'm' : 'q');
  const signTxt = (s) => (s === '+' ? '+' : s === '-' ? '−' : '?');

  function initialState() {
    const s = TCL.initState(P);
    TCL.settle(P, s);
    return s;
  }

  /* ---------- 공통 ---------- */
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.h);
    toast.h = setTimeout(() => t.classList.remove('show'), 2200);
  }
  function saveUi() {
    try { sessionStorage.setItem('trigger-chain-ui', JSON.stringify(ui)); } catch (e) { /* 무시 */ }
  }
  function renderHeader() {
    $('#projName').textContent = P.meta.name || '';
    const n = TCL.validate(P).length;
    $('#badge').textContent = n ? String(n) : '';
  }
  function commit(full) {
    TCL.normalize(P);
    TCL.store.save(P);
    if (full) render();
    else { renderHeader(); refreshSide(); }
  }
  function confirmReplace() {
    if (!P.triggers.length && !P.npcs.length && !P.vars.length) return true;
    return confirm('지금 프로젝트를 다른 것으로 바꿔요. 저장하지 않은 내용은 사라집니다.\n먼저 JSON으로 저장하려면 취소를 누르세요. 계속할까요?');
  }

  /* ---------- 라우팅 ---------- */
  function route() {
    const h = location.hash.replace('#', '');
    ui.tab = TABS.includes(h) ? h : 'home';
    TABS.forEach((t) => { $('#v-' + t).hidden = t !== ui.tab; });
    document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === ui.tab));
    render();
    saveUi();
  }

  function render() {
    renderHeader();
    if (ui.tab === 'home') renderHome();
    if (ui.tab === 'design') renderDesign();
    if (ui.tab === 'graph') renderGraph();
    if (ui.tab === 'chain') renderChain();
    if (ui.tab === 'sim') renderSim();
    if (ui.tab === 'check') renderCheck();
  }

  /* =========================================================
   * ① 홈
   * ========================================================= */
  function renderHome() {
    $('#home-meta').innerHTML = `<div class="form">
      <label class="fld"><span>프로젝트 이름</span>${I('meta.name', P.meta.name)}</label>
      <label class="fld"><span>설명</span><textarea data-k="meta.desc">${esc(P.meta.desc)}</textarea></label></div>`;
    const rels = P.npcs.reduce((n, x) => n + x.rels.length, 0);
    const iss = TCL.validate(P);
    $('#home-summary').innerHTML = `<div class="stats">
        <div><b>${P.npcs.length}</b><span>NPC</span></div>
        <div><b>${P.triggers.length}</b><span>트리거</span></div>
        <div><b>${P.vars.length}</b><span>변수</span></div>
        <div><b>${rels}</b><span>관계</span></div></div>
      <p class="dim">${iss.length ? `설계 점검에서 확인할 항목이 ${iss.length}개 있어요.` : '기본 점검을 통과했어요.'}</p>
      <div class="btns"><a class="chip" href="#design">설계 열기</a><a class="chip" href="#chain">연쇄 분석 열기</a></div>`;
  }

  /* =========================================================
   * ② 설계
   * ========================================================= */
  function renderDesign() {
    document.querySelectorAll('#subnav button').forEach((b) => b.classList.toggle('on', b.dataset.sub === ui.sub));
    const f = { vars: dVars, npcs: dNpcs, attrs: dAttrs, trigs: dTrigs }[ui.sub] || dVars;
    $('#design-body').innerHTML = f();
  }

  function refreshSide() {
    const side = $('#side');
    if (!side || ui.tab !== 'design') return;
    if (ui.sub === 'npcs') side.innerHTML = sideNpcs();
    if (ui.sub === 'trigs') side.innerHTML = sideTrigs();
  }

  /* ---- 변수 ---- */
  function dVars() {
    const rows = P.vars.map((v, i) => {
      const k = `vars.${i}`;
      const dash = '<span class="dim">—</span>';
      return `<tr>
        <td>${I(k + '.name', v.name, { ph: '이름' })}</td>
        <td>${S(k + '.scope', v.scope, ent(L.scope), { label: '범위' })}</td>
        <td>${S(k + '.type', v.type, ent(L.vtype), { label: '종류' })}</td>
        <td>${VAL(k + '.init', v, v.init, { label: '초기값' })}</td>
        <td>${v.type === 'number' ? N(k + '.min', v.min, { t: 'numn', label: '최소' }) : dash}</td>
        <td>${v.type === 'number' ? N(k + '.max', v.max, { t: 'numn', label: '최대' }) : dash}</td>
        <td>${v.type === 'choice' ? I(k + '.options', v.options.join(', '), { t: 'list', r: true, ph: '쉼표로 구분', label: '선택지' }) : S(k + '.good', v.good, ent(L.good), { label: '좋은 방향' })}</td>
        <td>${I(k + '.memo', v.memo, { ph: '메모' })}</td>
        <td><button class="x" data-act="del-var" data-i="${i}" aria-label="${esc(v.name)} 삭제">×</button></td></tr>`;
    }).join('');
    return `<div class="head"><h2>변수 <span class="dim">${P.vars.length}</span></h2><button class="pri" data-act="add-var">+ 변수 추가</button></div>
      <p class="help">게임 전체의 상태값이에요. 월드(환경), 플레이어(능력·상태이상), 기록(횟수 세기)으로 나눠 두면 구조도에서 구분돼요. 좋은 방향을 정하면 분석 화면에서 변화가 초록(좋아짐)과 빨강(나빠짐)으로 표시돼요.</p>
      ${P.vars.length ? `<div class="scroll"><table class="vtable"><thead><tr><th>이름</th><th>범위</th><th>종류</th><th>초기값</th><th>최소</th><th>최대</th><th>선택지 / 좋은 방향</th><th>메모</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : '<div class="empty">아직 변수가 없어요. "+ 변수 추가"로 시작하세요.</div>'}`;
  }

  /* ---- NPC·관계 ---- */
  function sideNpcs() {
    return P.npcs.map((n) => `<button class="item${n.id === ui.npc ? ' on' : ''}" data-act="sel-npc" data-id="${n.id}">
        <span>${esc(n.name || '(이름 없음)')}</span><small>트리거 ${P.triggers.filter((t) => t.npc === n.id).length}</small></button>`).join('')
      || '<div class="empty">NPC가 없어요.</div>';
  }
  function dNpcs() {
    if (!ui.npc || !TCL.findNpc(P, ui.npc)) ui.npc = P.npcs[0] ? P.npcs[0].id : null;
    const i = P.npcs.findIndex((n) => n.id === ui.npc);
    const n = P.npcs[i];
    let ed = '<div class="empty">NPC를 추가하거나 왼쪽 목록에서 고르세요.</div>';
    if (n) {
      const k = `npcs.${i}`;
      const attrs = P.attrs.map((a) => `<label class="fld"><span>${esc(a.name)}</span>${VAL(`${k}.attrs.${a.id}`, a, n.attrs[a.id], { label: a.name })}</label>`).join('');
      const targets = npcOpts(['*others', '@player']).filter((o) => o[0] !== n.id);
      const rels = n.rels.map((r, j) => `<div class="row">
          ${S(`${k}.rels.${j}.to`, r.to, targets, { label: '대상' })}
          ${S(`${k}.rels.${j}.kind`, r.kind, ent(L.rel), { label: '관계' })}
          <button class="x" data-act="del" data-arr="${k}.rels" data-j="${j}" aria-label="관계 삭제">×</button></div>`).join('');
      const trigs = P.triggers.filter((t) => t.npc === n.id).map((t) => `<a class="chip" href="#design" data-act="goto-trig" data-id="${t.id}">${esc(t.name)}</a>`).join('');
      const pa = TCL.attrName(P, P.propagation.attr);
      ed = `<div class="card form">
        <div class="grid2">
          <label class="fld"><span>이름</span>${I(k + '.name', n.name)}</label>
          <div class="fld"><span>작업</span><div class="btns"><button data-act="new-trig-for" data-id="${n.id}">+ 이 NPC의 트리거</button><button class="danger" data-act="del-npc" data-id="${n.id}">NPC 삭제</button></div></div>
        </div>
        <label class="fld"><span>메모</span><textarea data-k="${k}.memo">${esc(n.memo)}</textarea></label>
        <div class="block"><h3>속성 시작값</h3><div class="grid4">${attrs || '<span class="dim">NPC 속성이 없어요.</span>'}</div></div>
        <div class="block">
          <div class="head"><h3>관계: ${esc(n.name)}이(가) 대상을</h3><button data-act="add-rel" data-i="${i}">+ 관계 추가</button></div>
          <p class="help">관계는 전파 규칙에 쓰여요. 이 NPC가 싫어하는 대상의 트리거가 발동하면 이 NPC의 ${esc(pa)}이(가) 함께 바뀝니다.</p>
          <div class="rows">${rels || '<div class="empty">관계가 없어요.</div>'}</div>
        </div>
        <div class="block"><h3>이 NPC의 트리거</h3><div class="chipline">${trigs || '<span class="dim">없음</span>'}</div></div>
      </div>`;
    }
    return `<div class="head"><h2>NPC·관계 <span class="dim">${P.npcs.length}</span></h2><button class="pri" data-act="add-npc">+ NPC 추가</button></div>
      <div class="split"><div class="side" id="side">${sideNpcs()}</div><div id="editor">${ed}</div></div>`;
  }

  /* ---- NPC 속성·전파 규칙·공통 조건 ---- */
  function dAttrs() {
    const cards = P.attrs.map((a, i) => {
      const k = `attrs.${i}`;
      const levels = a.type === 'number' ? `<div class="block">
          <div class="head"><h3>단계 (값이 상한 이하이면 그 단계)</h3><button data-act="add-level" data-i="${i}">+ 단계</button></div>
          <div class="rows">${a.levels.map((l, j) => `<div class="row">
              <span class="dim small">상한</span>${N(`${k}.levels.${j}.max`, l.max, { label: '상한', r: true })}
              <span class="dim small">이름</span>${I(`${k}.levels.${j}.label`, l.label, { ph: '예: 호감', label: '단계 이름', r: true })}
              <button class="x" data-act="del" data-arr="${k}.levels" data-j="${j}" aria-label="단계 삭제">×</button></div>`).join('')
            || '<div class="empty">단계가 없으면 숫자만 비교해요.</div>'}</div></div>` : '';
      return `<div class="card form">
        <div class="grid4">
          <label class="fld"><span>이름</span>${I(k + '.name', a.name)}</label>
          <label class="fld"><span>종류</span>${S(k + '.type', a.type, ent(L.atype))}</label>
          ${a.type === 'number' ? `<label class="fld"><span>최소</span>${N(k + '.min', a.min, { t: 'numn' })}</label><label class="fld"><span>최대</span>${N(k + '.max', a.max, { t: 'numn' })}</label>` : ''}
          <label class="fld"><span>기본 시작값</span>${VAL(k + '.init', a, a.init)}</label>
          <label class="fld"><span>좋은 방향</span>${S(k + '.good', a.good, ent(L.good))}</label>
        </div>${levels}
        <div class="btns"><button class="danger" data-act="del-attr" data-i="${i}">속성 삭제</button></div></div>`;
    }).join('');

    const pr = P.propagation;
    const numAttrs = P.attrs.filter((a) => a.type === 'number').map((a) => [a.id, a.name]);
    const prop = `<div class="card form">
      <div class="head"><h2>관계 전파 규칙</h2><label class="chk"><input type="checkbox" data-k="propagation.enabled"${pr.enabled ? ' checked' : ''}> 사용</label></div>
      <p class="help">NPC에 소속된 트리거가 발동하면, 관계를 타고 다른 NPC의 속성이 함께 바뀌어요. 예: 계약 당사자 +2, 그를 좋아하는 NPC +1, 그를 싫어하는 NPC −2.</p>
      <div class="grid4">
        <label class="fld"><span>바뀌는 속성</span>${S('propagation.attr', pr.attr, numAttrs.length ? numAttrs : [['', '(숫자 속성 없음)']])}</label>
        <label class="fld"><span>트리거 소속 NPC</span>${N('propagation.self', pr.self)}</label>
        <label class="fld"><span>그를 좋아하는 NPC</span>${N('propagation.like', pr.like)}</label>
        <label class="fld"><span>그를 싫어하는 NPC</span>${N('propagation.dislike', pr.dislike)}</label>
      </div></div>`;

    const common = `<div class="card form">
      <div class="head"><h2>공통 조건</h2><button data-act="add-cond" data-arr="common" data-owner="1">+ 조건 추가</button></div>
      <p class="help">NPC에 소속된 모든 트리거에 자동으로 붙는 조건이에요. 예: "소속 NPC의 방문함 = True". 트리거마다 정한 조건과 별개로 항상 모두 만족해야 해요.</p>
      <div class="rows">${P.common.map((c, j) => condRow('common', c, j, { owner: true })).join('') || '<div class="empty">공통 조건이 없어요.</div>'}</div></div>`;

    return `<div class="head"><h2>NPC 속성 <span class="dim">${P.attrs.length}</span></h2><button class="pri" data-act="add-attr">+ 속성 추가</button></div>
      <p class="help">모든 NPC가 공통으로 가지는 값이에요. 호감도처럼 숫자에 단계 이름을 붙이면 "호감도 단계가 중립·호감" 같은 조건을 쓸 수 있어요.</p>
      ${cards}<h2 class="sec" style="margin-top:28px">규칙</h2>${prop}${common}`;
  }

  /* ---- 트리거 ---- */
  function sideTrigs() {
    const groups = {};
    P.triggers.forEach((t) => { const g = t.group || '그룹 없음'; (groups[g] = groups[g] || []).push(t); });
    return Object.entries(groups).map(([g, ts]) => `<h3>${esc(g)}</h3>` + ts.map((t) => `<button class="item${t.id === ui.trig ? ' on' : ''}" data-act="sel-trig" data-id="${t.id}">
        <span>${esc(t.name || '(이름 없음)')}</span><small>${t.npc ? esc(TCL.npcLabel(P, t.npc)) : t.mode === 'auto' ? '자동' : ''}</small></button>`).join('')).join('')
      || '<div class="empty">트리거가 없어요.</div>';
  }

  function condRow(base, c, j, ctx) {
    const k = `${base}.${j}`;
    let f = '';
    if (c.type === 'var') {
      const d = TCL.findVar(P, c.var);
      f = S(k + '.var', c.var, varOpts(), { label: '변수' }) + S(k + '.op', c.op, opsFor(d), { label: '비교' }) + VAL(k + '.value', d, c.value, { label: '값' });
    } else if (c.type === 'attr') {
      const d = TCL.findAttr(P, c.attr);
      f = S(k + '.npc', c.npc, npcOpts(ctx.owner ? ['@owner', '*all'] : ['*all']), { label: 'NPC' }) +
        S(k + '.attr', c.attr, attrOpts(), { label: '속성' }) +
        S(k + '.op', c.op, opsFor(d, true), { label: '비교' }) +
        (c.op === 'in' ? levelChecks(k + '.value', d, c.value) : VAL(k + '.value', d, c.value, { label: '값' }));
    } else if (c.type === 'fired') {
      f = S(k + '.trigger', c.trigger, trigOpts(), { label: '트리거' }) +
        S(k + '.not', String(!!c.not), [['false', '발동됨'], ['true', '발동 전']], { t: 'bool', label: '발동 여부' });
    }
    return `<div class="row">${S(k + '.type', c.type, ent(L.condType), { label: '조건 종류' })}${f}
      <button class="x" data-act="del" data-arr="${base}" data-j="${j}" aria-label="조건 삭제">×</button></div>`;
  }
  function levelChecks(k, d, val) {
    return `<span class="lvls">${((d && d.levels) || []).map((l) => `<label class="chk"><input type="checkbox" data-arr="${k}" data-val="${esc(l.label)}"${(val || []).includes(l.label) ? ' checked' : ''}> ${esc(l.label)}</label>`).join('')}</span>`;
  }

  function effRow(base, e, j, ctx) {
    const k = `${base}.${j}`;
    let f = '';
    const who = ctx.owner ? ['@owner', '*all', '*others'] : ['*all'];
    const opList = (d) => (d && d.type === 'number' ? [['set', '값으로 바꾸기'], ['add', '더하기']] : [['set', '값으로 바꾸기']]);
    if (e.type === 'var') {
      const d = TCL.findVar(P, e.var);
      f = S(k + '.var', e.var, varOpts(), { label: '변수' }) + S(k + '.op', e.op, opList(d), { label: '방식' }) +
        (e.op === 'add' ? N(k + '.value', e.value, { label: '더할 값' }) : VAL(k + '.value', d, e.value, { label: '값' }));
    } else if (e.type === 'attr') {
      const d = TCL.findAttr(P, e.attr);
      f = S(k + '.npc', e.npc, npcOpts(who), { label: '대상 NPC' }) + S(k + '.attr', e.attr, attrOpts(), { label: '속성' }) +
        S(k + '.op', e.op, opList(d), { label: '방식' }) +
        (e.op === 'add' ? N(k + '.value', e.value, { label: '더할 값' }) : VAL(k + '.value', d, e.value, { label: '값' }));
    } else if (e.type === 'rel') {
      f = S(k + '.npc', e.npc, npcOpts(ctx.owner ? ['@owner'] : []), { label: '누가' }) +
        S(k + '.to', e.to, npcOpts(ctx.owner ? ['@owner', '*others', '@player'] : ['*others', '@player']), { label: '대상' }) +
        S(k + '.kind', e.kind, [['like', '좋아하게'], ['dislike', '싫어하게'], ['none', '관계 해제']], { label: '관계' });
    } else if (e.type === 'lock' || e.type === 'fire') {
      f = S(k + '.trigger', e.trigger, trigOpts(), { label: '트리거' });
    }
    const ph = e.type === 'note' ? '메모 내용' : '설명 (비우면 자동: ' + TCL.effAuto(P, e) + ')';
    return `<div class="row">
      ${S(k + '.sign', e.sign, [['+', '+ 긍정'], ['-', '− 부정'], ['?', '? 중립']], { cls: 'sgn', label: '부호' })}
      ${S(k + '.type', e.type, ent(L.effType), { label: '효과 종류' })}${f}
      <button class="x" data-act="del" data-arr="${base}" data-j="${j}" aria-label="효과 삭제">×</button>
      ${I(k + '.text', e.text, { cls: 'txt', ph, label: '설명' })}</div>`;
  }

  function dTrigs() {
    if (!ui.trig || !TCL.findTrig(P, ui.trig)) ui.trig = P.triggers[0] ? P.triggers[0].id : null;
    const i = P.triggers.findIndex((t) => t.id === ui.trig);
    const t = P.triggers[i];
    let ed = '<div class="empty">트리거를 추가하거나 왼쪽 목록에서 고르세요.</div>';
    if (t) {
      const k = `triggers.${i}`;
      const ctx = { owner: !!t.npc, self: t.id };
      const own = t.npc ? ' data-owner="1"' : '';
      const groups = [...new Set(P.triggers.map((x) => x.group).filter(Boolean))];
      const modeHelp = t.mode === 'auto'
        ? '자동형: 조건이 맞으면 다른 트리거가 발동된 직후 저절로 발동돼요. 여러 번 발동 가능으로 두면 실제로 값이 바뀔 때만 다시 발동해요.'
        : '선택형: 플레이어가 직접 고르는 트리거예요. 계약, 대화 선택지, 행동 등.';
      ed = `<div class="card form">
        <div class="grid2">
          <label class="fld"><span>이름</span>${I(k + '.name', t.name)}</label>
          <label class="fld"><span>그룹</span><input data-k="${k}.group" value="${esc(t.group)}" list="groupList" placeholder="예: 계약, 행동, 규칙" aria-label="그룹"><datalist id="groupList">${groups.map((g) => `<option value="${esc(g)}">`).join('')}</datalist></label>
        </div>
        <div class="grid4">
          <label class="fld"><span>소속 NPC</span>${S(k + '.npc', t.npc, [['', '없음']].concat(P.npcs.map((n) => [n.id, n.name])), { label: '소속 NPC' })}</label>
          <label class="fld"><span>종류</span>${S(k + '.mode', t.mode, ent(L.mode), { label: '종류' })}</label>
          <label class="chk"><input type="checkbox" data-k="${k}.repeat"${t.repeat ? ' checked' : ''}> 여러 번 발동 가능</label>
        </div>
        <p class="help">${modeHelp}${t.npc ? ` 소속 NPC가 있어서 공통 조건 ${P.common.length}개와 관계 전파 규칙이 함께 적용돼요.` : ''}</p>
        <div class="block">
          <div class="head"><h3>조건</h3><div class="inline">${S(k + '.condMode', t.condMode, [['all', '모두 만족'], ['any', '하나 이상 만족']], { label: '조건 결합' })}<button data-act="add-cond" data-arr="${k}.conds"${own} data-self="${t.id}">+ 조건</button></div></div>
          <div class="rows">${t.conds.map((c, j) => condRow(k + '.conds', c, j, ctx)).join('') || '<div class="empty">조건이 없으면 언제나 발동할 수 있어요.</div>'}</div>
        </div>
        <div class="block">
          <div class="head"><h3>효과</h3><button data-act="add-eff" data-arr="${k}.effs"${own} data-self="${t.id}">+ 효과</button></div>
          <div class="rows">${t.effs.map((e, j) => effRow(k + '.effs', e, j, ctx)).join('') || '<div class="empty">효과가 없어요.</div>'}</div>
        </div>
        <label class="fld"><span>메모</span><textarea data-k="${k}.memo">${esc(t.memo)}</textarea></label>
        <div class="btns"><button class="pri" data-act="to-chain" data-id="${t.id}">연쇄 분석에서 보기</button><button data-act="dup-trig" data-id="${t.id}">복제</button><button class="danger" data-act="del-trig" data-id="${t.id}">삭제</button></div>
      </div>`;
    }
    return `<div class="head"><h2>트리거 <span class="dim">${P.triggers.length}</span></h2><button class="pri" data-act="add-trig">+ 트리거 추가</button></div>
      <div class="split"><div class="side" id="side">${sideTrigs()}</div><div id="editor">${ed}</div></div>`;
  }

  /* 조건·효과의 종류를 바꾸면 그 줄을 새 기본값으로 */
  function resetRow(arrPath, j, type) {
    const list = getPath(P, arrPath);
    const old = list[j];
    const m = arrPath.match(/^triggers\.(\d+)/);
    const t = m ? P.triggers[+m[1]] : null;
    const ctx = { owner: arrPath === 'common' || !!(t && t.npc), self: t ? t.id : null };
    if (/effs$/.test(arrPath)) {
      const e = TCL.newEff(P, type, ctx);
      e.sign = old.sign;
      e.text = old.text;
      list[j] = e;
    } else list[j] = TCL.newCond(P, type, ctx);
  }

  /* =========================================================
   * ③ 구조도
   * ========================================================= */
  const GHELP = {
    flow: '원인은 왼쪽, 결과는 오른쪽에 오도록 트리거를 배치했어요. 노드를 누르면 연결된 트리거만 강조되고, 선에 마우스를 올리면 무엇을 통해 이어졌는지 보여요. 점선 테두리는 자동형이에요.',
    rel: 'NPC끼리 누가 누구를 좋아하고 싫어하는지 보여줘요. 화살표는 감정을 가진 쪽에서 대상 쪽으로 향해요. 노드 아래 값은 전파 규칙 속성의 시작값이에요.',
    vars: '값 하나를 골라, 그 값을 바꾸는 트리거(왼쪽)와 조건으로 보는 트리거(오른쪽)를 보여줘요. 아래 요약표에서 아무 데도 연결되지 않은 값도 찾을 수 있어요.',
  };
  const lineSample = (type, extra) => `<svg viewBox="0 0 30 10" aria-hidden="true"><line x1="1" y1="5" x2="29" y2="5" class="edge e-${type}${extra || ''}"/></svg>`;
  const hintCard = (txt) => `<div class="card"><p class="dim" style="margin:0">${txt}</p></div>`;

  function renderGraph() {
    const g = ui.g;
    document.querySelectorAll('#gmode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === g.mode));
    $('#ghelp').textContent = GHELP[g.mode];
    let ctl = '', res, panel = '', emptyMsg = '';
    if (g.mode === 'flow') {
      const groups = [...new Set(P.triggers.map((t) => t.group || '그룹 없음'))];
      res = TCL.graph.flow(P, { hide: g.hide, edges: g.edges, sel: g.sel });
      const counts = {};
      (res.all || []).forEach((e) => (counts[e.type] = (counts[e.type] || 0) + 1));
      ctl = `<span class="lbl">그룹</span>${groups.map((x) => `<button class="tog${g.hide.includes(x) ? ' off' : ''}" data-act="gtog" data-kind="group" data-v="${esc(x)}" aria-pressed="${!g.hide.includes(x)}"><span>${esc(x)}</span></button>`).join('')}
        <span class="sep"></span><span class="lbl">연결</span>${Object.entries(TCL.EDGE).map(([k, m]) => `<button class="tog${g.edges[k] === false ? ' off' : ''}" data-act="gtog" data-kind="edge" data-v="${k}" title="${esc(m.hint)}" aria-pressed="${g.edges[k] !== false}">${lineSample(k)}<span>${m.name} ${counts[k] || 0}</span></button>`).join('')}`;
      emptyMsg = P.triggers.length ? '보이는 그룹이 없어요. 위에서 그룹을 켜 주세요.' : '트리거가 없어요. 설계 탭에서 먼저 만들어 주세요.';
      panel = flowPanel(res);
    } else if (g.mode === 'rel') {
      res = TCL.graph.rel(P, { sel: g.sel });
      ctl = `<span class="tog">${lineSample('like')}<span>좋아함</span></span><span class="tog">${lineSample('dislike')}<span>싫어함</span></span><span class="tog">${lineSample('dislike', ' e-all')}<span>"다른 모든 NPC" 대상</span></span>`;
      emptyMsg = 'NPC가 없어요. 설계 탭에서 먼저 만들어 주세요.';
      panel = relPanel();
    } else {
      const vk = TCL.valueKeys(P);
      const keys = vk.vars.concat(vk.attrs);
      if (!g.key || !keys.includes(g.key)) g.key = keys[0] || null;
      const o = (k) => `<option value="${esc(k)}"${k === g.key ? ' selected' : ''}>${esc(TCL.keyLabel(P, k))}</option>`;
      ctl = `<label class="inline"><span class="lbl">보고 싶은 값</span><select id="gkey" aria-label="보고 싶은 값">
        ${vk.vars.length ? `<optgroup label="변수">${vk.vars.map(o).join('')}</optgroup>` : ''}
        ${vk.attrs.length ? `<optgroup label="NPC 속성">${vk.attrs.map(o).join('')}</optgroup>` : ''}</select></label>`;
      res = TCL.graph.vars(P, { key: g.key, sel: g.sel });
      emptyMsg = '변수나 NPC 속성이 없어요. 설계 탭에서 먼저 만들어 주세요.';
      panel = varsPanel(vk);
    }
    $('#gctl').innerHTML = ctl;
    $('#gscroll').innerHTML = res.empty ? `<div class="empty">${emptyMsg}</div>` : res.svg;
    $('#gpanel').innerHTML = panel;
    lastG = res.empty ? null : res;
    applyZoom();
  }

  function applyZoom() {
    const svg = $('#gscroll svg');
    if (!svg || !lastG) return;
    const fit = Math.max(0.2, Math.min(1.6, ($('#gscroll').clientWidth - 16) / lastG.w));
    let z = ui.g.zoom;
    if (z == null) z = Math.max(0.8, Math.min(1, fit));
    lastZ = z;
    svg.setAttribute('width', Math.round(lastG.w * z));
    svg.setAttribute('height', Math.round(lastG.h * z));
  }

  function flowPanel(res) {
    const t = ui.g.sel && TCL.findTrig(P, ui.g.sel);
    if (!t) return hintCard('노드를 누르면 연결된 트리거만 강조되고, 어떤 조건과 효과로 이어졌는지 여기에 나와요.');
    const li = (e, other) => `<li><span class="ty ${e.type}">${TCL.EDGE[e.type].name}</span>
      <button class="ghost" data-act="gsel" data-id="${other}">${esc(TCL.trigName(P, other))}</button>
      <span class="lab">${esc(e.labels.join(' · '))}</span></li>`;
    const ins = res.edges.filter((e) => e.to === t.id), outs = res.edges.filter((e) => e.from === t.id);
    return `<div class="card"><div class="head"><h2>${esc(t.name)}</h2><div class="btns">
        <button class="pri" data-act="to-chain" data-id="${t.id}">연쇄 분석</button>
        <button data-act="gopen" data-kind="trig" data-id="${t.id}">설계에서 열기</button></div></div>
      <p class="dim small">${t.npc ? esc(TCL.npcLabel(P, t.npc)) + ' · ' : ''}${L.mode[t.mode]}${t.group ? ' · ' + esc(t.group) : ''}</p>
      <div class="panelgrid">
        <div><h3>이 트리거에 영향을 주는 것 ${ins.length}</h3><ul class="links">${ins.map((e) => li(e, e.from)).join('') || '<li class="dim">없음</li>'}</ul></div>
        <div><h3>이 트리거가 영향을 주는 것 ${outs.length}</h3><ul class="links">${outs.map((e) => li(e, e.to)).join('') || '<li class="dim">없음</li>'}</ul></div>
      </div></div>`;
  }

  function relPanel() {
    const n = ui.g.sel && TCL.findNpc(P, ui.g.sel);
    if (!n) return hintCard('NPC를 누르면 그 NPC가 주고받는 감정과, 그 NPC의 트리거가 발동할 때 다른 NPC에게 번지는 변화가 여기에 나와요.');
    const ty = (k) => (k === 'like' ? 'need' : 'lock');
    const out = n.rels.map((r) => `<li><span class="ty ${ty(r.kind)}">${L.rel[r.kind]}</span>${TCL.findNpc(P, r.to) ? `<button class="ghost" data-act="gsel" data-id="${r.to}">${esc(TCL.npcLabel(P, r.to))}</button>` : `<span>${esc(TCL.npcLabel(P, r.to))}</span>`}</li>`).join('');
    const inc = P.npcs.filter((m) => m.id !== n.id).flatMap((m) => m.rels.filter((r) => r.to === n.id || r.to === '*others').map((r) => ({ m, r })))
      .map(({ m, r }) => `<li><span class="ty ${ty(r.kind)}">${L.rel[r.kind]}</span><button class="ghost" data-act="gsel" data-id="${m.id}">${esc(m.name)}</button>${r.to === '*others' ? '<span class="lab">다른 모든 NPC를 대상으로</span>' : ''}</li>`).join('');
    const pr = P.propagation, pa = TCL.findAttr(P, pr.attr);
    let prop = '';
    if (pr.enabled && pa) {
      const rows = [];
      if (Number(pr.self)) rows.push([n.name, Number(pr.self)]);
      P.npcs.forEach((m) => {
        if (m.id === n.id) return;
        const hit = (k) => m.rels.some((r) => r.kind === k && (r.to === n.id || r.to === '*others'));
        if (hit('like') && Number(pr.like)) rows.push([m.name, Number(pr.like)]);
        if (hit('dislike') && Number(pr.dislike)) rows.push([m.name, Number(pr.dislike)]);
      });
      const cls = (v) => ((v > 0) === (pa.good !== 'down') ? 'pos' : 'neg');
      prop = `<div class="block"><h3>${esc(n.name)}의 트리거가 발동하면 (관계 전파)</h3>
        ${rows.length ? `<ul class="chg">${rows.map(([nm, v]) => `<li><span class="lb">${esc(nm)}의 ${esc(pa.name)}</span><b class="${cls(v)}">${v > 0 ? '+' : ''}${v}</b></li>`).join('')}</ul>` : '<p class="dim small">바뀌는 NPC 없음</p>'}</div>`;
    }
    const trigs = P.triggers.filter((t) => t.npc === n.id).map((t) => `<button class="chip" data-act="to-chain" data-id="${t.id}">${esc(t.name)}</button>`).join('');
    return `<div class="card form"><div class="head"><h2>${esc(n.name)}</h2><button data-act="gopen" data-kind="npc" data-id="${n.id}">설계에서 열기</button></div>
      ${n.memo ? `<p class="dim">${esc(n.memo)}</p>` : ''}
      <div class="panelgrid">
        <div><h3>${esc(n.name)}이(가) 보내는 감정</h3><ul class="links">${out || '<li class="dim">없음</li>'}</ul></div>
        <div><h3>${esc(n.name)}을(를) 향한 감정</h3><ul class="links">${inc || '<li class="dim">없음</li>'}</ul></div>
      </div>${prop}
      <div class="block"><h3>이 NPC의 트리거 (누르면 연쇄 분석)</h3><div class="chipline">${trigs || '<span class="dim">없음</span>'}</div></div></div>`;
  }

  function varsPanel(vk) {
    let top = '';
    const t = ui.g.sel && TCL.findTrig(P, ui.g.sel);
    if (t) top = `<div class="card"><div class="head"><h2>${esc(t.name)}</h2><div class="btns"><button class="pri" data-act="to-chain" data-id="${t.id}">연쇄 분석</button><button data-act="gopen" data-kind="trig" data-id="${t.id}">설계에서 열기</button></div></div></div>`;
    const rows = vk.vars.concat(vk.attrs).map((k) => {
      let w = 0, r = 0;
      P.triggers.forEach((x) => { if (vk.W[x.id].some((y) => y.k === k)) w++; if (vk.R[x.id].some((y) => y.k === k)) r++; });
      const warn = !r ? '조건으로 쓰는 곳 없음' : !w ? '바뀌는 곳 없음 (항상 시작값)' : '';
      const d = k[0] === 'v' ? TCL.findVar(P, k.split('|')[1]) : null;
      return `<tr class="${k === ui.g.key ? 'on' : ''}"><td><button data-act="gkey" data-k="${esc(k)}">${esc(TCL.keyLabel(P, k))}</button></td>
        <td>${d ? L.scope[d.scope] : 'NPC 속성'}</td><td>${w}</td><td>${r}</td><td class="warnt">${warn}</td></tr>`;
    }).join('');
    return `${top}<div class="card"><h2>값 영향 요약</h2>
      <p class="help">"조건으로 쓰는 곳 없음"은 바뀌어도 다른 트리거에 영향을 주지 않는 값이에요. 기록용이면 괜찮지만, 의도한 연결을 빠뜨린 것일 수도 있어요.</p>
      <div class="scroll"><table class="vsum"><thead><tr><th>값</th><th>구분</th><th>바꾸는 트리거</th><th>보는 트리거</th><th>참고</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }

  /* =========================================================
   * ④ 연쇄 분석
   * ========================================================= */
  const KIND = { direct: '직접 효과', prop: '관계 전파', linked: '연결 발동', auto: '자동 발동' };

  function chgList(changes) {
    if (!changes.length) return '<p class="dim small">값 변화 없음</p>';
    return `<ul class="chg">${changes.map((c) => `<li>
        <span class="lb">${esc(c.label)}</span>
        ${c.from ? `<span class="ft">${esc(c.from)} →</span>` : ''}
        <b class="${c.tone}">${esc(c.to)}</b>
        ${c.levelChanged ? '<span class="lv">단계 바뀜</span>' : ''}</li>`).join('')}</ul>`;
  }

  function renderChain() {
    const sel = $('#chainSel');
    const groups = {};
    P.triggers.forEach((t) => { const g = t.group || '그룹 없음'; (groups[g] = groups[g] || []).push(t); });
    sel.innerHTML = Object.entries(groups).map(([g, ts]) => `<optgroup label="${esc(g)}">${ts.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</optgroup>`).join('');
    if (!ui.chain || !TCL.findTrig(P, ui.chain)) ui.chain = P.triggers[0] ? P.triggers[0].id : null;
    if (ui.chain) sel.value = ui.chain;
    $('#chainForce').checked = !!ui.force;
    $('#chainBase').value = ui.chainBase;
    const out = $('#chain-out');
    const t = TCL.findTrig(P, ui.chain);
    if (!t) { out.innerHTML = '<div class="empty">트리거가 없어요. 설계 탭에서 먼저 만들어 주세요.</div>'; return; }

    const s0 = ui.chainBase === 'sim' ? simState() : initialState();
    const pv = TCL.preview(P, s0, t.id, ui.force);
    const ck = pv.check;
    const condItems = ck.conds.concat(ck.common);
    const effs = t.effs.map((e) => `<li><span class="sg ${signCls(e.sign)}">${signTxt(e.sign)}</span> ${esc(TCL.effText(P, e))}</li>`).join('');

    let html = `<div class="node root"><h3>${esc(t.name)} <em class="st ${ck.st}">${L.status[ck.st]}</em>
        ${t.npc ? `<span class="kind">${esc(TCL.npcLabel(P, t.npc))}</span>` : ''}<span class="kind">${L.mode[t.mode]}</span></h3>
      ${condItems.length ? `<p class="dim small">조건 (${t.condMode === 'any' ? '하나 이상' : '모두'} 만족)</p><ul class="conds">${condItems.map((c) => `<li class="${c.pass ? '' : 'no'}">${esc(c.text)}</li>`).join('')}</ul>` : '<p class="dim small">조건 없음</p>'}
      ${effs ? `<p class="dim small" style="margin-top:8px">효과</p><ul class="chg">${effs}</ul>` : ''}</div>`;

    if (!pv.willFire) {
      html += `<div class="node" style="--d:1"><p>${ui.chainBase === 'sim' ? '시뮬레이터 현재 상태' : '시작 상태'}에서는 조건을 만족하지 않아 발동되지 않아요. "조건을 무시하고 발동해 보기"를 켜면 효과와 연쇄를 미리 볼 수 있어요.</p></div>`;
    } else {
      pv.res.steps.forEach((s) => {
        const d = s.depth + 1 + (s.kind === 'prop' ? 1 : 0);
        const name = s.kind === 'direct' || s.kind === 'prop' ? '' : esc(TCL.trigName(P, s.trigger));
        const cause = s.kind === 'prop' ? `${esc(TCL.trigName(P, s.trigger))}의 관계 전파` : s.kind === 'linked' ? `${esc(TCL.trigName(P, s.cause))}이(가) 발동시킴` : s.kind === 'auto' ? '조건이 맞아 저절로 발동' : '';
        html += `<div class="node" style="--d:${d}"><h3><span class="kind ${s.kind}">${KIND[s.kind]}</span>${name}${cause ? `<span class="dim small">${cause}</span>` : ''}</h3>${chgList(s.changes)}</div>`;
      });
      if (pv.res.loop) html += `<div class="node loop" style="--d:1"><h3><span class="kind">무한 반복 의심</span></h3><p>자동형이나 연결 발동이 한도를 넘게 이어졌어요. 서로를 계속 발동시키는 트리거가 있는지 확인하세요.</p></div>`;
      const flips = pv.flips.map((f) => {
        const o = TCL.findTrig(P, f.id);
        return `<li><button class="ghost" data-act="to-chain" data-id="${f.id}">${esc(o.name)}</button>
          <span class="st ${f.from}">${L.status[f.from]}</span> → <span class="st ${f.to}">${L.status[f.to]}</span>
          ${f.broke.map((x) => `<span class="neg small">✗ ${esc(x)}</span>`).join('')}
          ${f.met.map((x) => `<span class="pos small">✓ ${esc(x)}</span>`).join('')}</li>`;
      }).join('');
      html += `<div class="node" style="--d:1"><h3><span class="kind auto">다른 트리거에 미치는 영향</span><span class="dim small">조건이 새로 깨지거나 충족된 트리거</span></h3>
        ${flips ? `<ul class="chg">${flips}</ul>` : '<p class="dim small">영향받는 트리거 없음</p>'}</div>`;
    }
    out.innerHTML = `<div class="chain">${html}</div>`;
  }

  /* =========================================================
   * ⑤ 시뮬레이터
   * ========================================================= */
  function simSave() {
    try { localStorage.setItem(SIM_KEY, JSON.stringify({ s: SIM.s, log: SIM.log, hist: SIM.hist.slice(-40) })); } catch (e) { /* 무시 */ }
  }
  function simReset() {
    const s = TCL.initState(P);
    const r = TCL.settle(P, s);
    SIM = { s, log: [], hist: [] };
    if (r.steps.length) SIM.log.push({ n: 0, title: '시작하자마자 자동 발동', steps: packSteps(r.steps), loop: r.loop });
    simSave();
  }
  function simLoad() {
    try {
      const o = JSON.parse(localStorage.getItem(SIM_KEY) || 'null');
      if (o && o.s) SIM = { s: TCL.reconcile(P, o.s), log: o.log || [], hist: (o.hist || []).map((x) => TCL.reconcile(P, x)) };
    } catch (e) { SIM = null; }
    if (!SIM) simReset();
  }
  function simState() {
    SIM.s = TCL.reconcile(P, SIM.s);
    return TCL.clone(SIM.s);
  }
  /* 기록에는 그때의 이름을 함께 저장 (나중에 트리거 이름을 바꿔도 기록이 읽히게) */
  function packSteps(steps) {
    return steps.map((st) => ({ kind: st.kind, name: TCL.trigName(P, st.trigger), cause: st.cause ? TCL.trigName(P, st.cause) : '', changes: st.changes }));
  }

  function simRow(t, ck, s) {
    const fails = ck.conds.concat(ck.common).filter((c) => !c.pass).map((c) => c.text);
    let why = '';
    if (ck.st === 'locked' && s.locked.includes(t.id)) why = '다른 트리거의 효과로 잠겼어요.';
    else if (ck.st === 'void') why = '발동한 뒤 다른 트리거의 효과로 파기됐어요.';
    else if (ck.st !== 'open' && ck.st !== 'done' && fails.length) why = fails.join(' · ');
    const can = ck.st === 'open';
    const force = ck.st === 'wait' || ck.st === 'locked';
    return `<div class="simrow ${ck.st}">
      <div class="simtop"><span class="nm">${esc(t.name)}</span>${t.repeat && ck.count ? `<span class="dim small">${ck.count}회</span>` : ''}<em class="st ${ck.st}">${L.status[ck.st]}</em></div>
      ${why ? `<p class="why">${esc(why)}</p>` : ''}
      <div class="btns">
        ${can ? `<button class="pri" data-act="sim-fire" data-id="${t.id}">발동</button>` : ''}
        ${force ? `<button class="ghost" data-act="sim-fire" data-id="${t.id}" data-force="1">조건 무시하고 발동</button>` : ''}
        <button class="ghost" data-act="sim-peek" data-id="${t.id}">미리보기</button>
      </div></div>`;
  }

  function fmtAttr(d, v) {
    const lv = TCL.levelOf(d, v);
    return lv ? `${lv} ${v}` : TCL.fmtVal(d, v);
  }

  function renderSim() {
    const s = simState();
    const s0 = initialState();
    $('#simAll').checked = !!ui.simAll;
    $('#simUndo').disabled = !SIM.hist.length;

    // 트리거 목록
    const groups = {};
    P.triggers.forEach((t) => { const g = t.group || '그룹 없음'; (groups[g] = groups[g] || []).push({ t, ck: TCL.checkTrigger(P, s, t) }); });
    let hidden = 0;
    const list = Object.entries(groups).map(([g, items]) => {
      const vis = items.filter((x) => ui.simAll || x.ck.st === 'open');
      hidden += items.length - vis.length;
      return vis.length ? `<h3>${esc(g)}</h3>` + vis.map(({ t, ck }) => simRow(t, ck, s)).join('') : '';
    }).join('');
    $('#sim-list').innerHTML = (list || `<div class="empty">${P.triggers.length ? '지금 발동할 수 있는 트리거가 없어요.' : '트리거가 없어요. 설계 탭에서 먼저 만들어 주세요.'}</div>`) +
      (hidden && !ui.simAll ? `<p class="dim small">발동할 수 없는 트리거 ${hidden}개는 숨겼어요. 위의 체크박스로 볼 수 있어요.</p>` : '');

    // 현재 상태
    let changed = 0;
    const scopes = Object.entries(L.scope).map(([sc, name]) => {
      const vs = P.vars.filter((v) => v.scope === sc);
      if (!vs.length) return '';
      return `<div class="block"><h3>${name}</h3><dl class="kv">${vs.map((v) => {
        const ch = s.v[v.id] !== s0.v[v.id];
        if (ch) changed++;
        return `<div class="${ch ? 'ch' : ''}"><dt>${esc(v.name)}</dt><dd>${esc(TCL.fmtVal(v, s.v[v.id]))}${ch ? `<small>시작 ${esc(TCL.fmtVal(v, s0.v[v.id]))}</small>` : ''}</dd></div>`;
      }).join('')}</dl></div>`;
    }).join('');
    const npcRows = P.npcs.map((n) => `<tr><td>${esc(n.name)}</td>${P.attrs.map((a) => {
      const v = s.a[n.id][a.id], ch = v !== s0.a[n.id][a.id];
      if (ch) changed++;
      return `<td class="${ch ? 'ch' : ''}" title="${ch ? '시작 ' + esc(fmtAttr(a, s0.a[n.id][a.id])) : ''}">${esc(fmtAttr(a, v))}</td>`;
    }).join('')}</tr>`).join('');
    const npcTable = P.npcs.length && P.attrs.length
      ? `<div class="block"><h3>NPC</h3><div class="scroll"><table class="ntable"><thead><tr><th>NPC</th>${P.attrs.map((a) => `<th>${esc(a.name)}</th>`).join('')}</tr></thead><tbody>${npcRows}</tbody></table></div></div>` : '';
    const relCh = TCL.diff(P, s0, s).filter((c) => c.kind === 'rel');
    const rels = relCh.length ? `<div class="block"><h3>바뀐 관계</h3><ul class="chg">${relCh.map((c) => `<li><span class="lb">${esc(c.label)}</span><span class="ft">${esc(c.from)} →</span><b class="neutral">${esc(c.to)}</b></li>`).join('')}</ul></div>` : '';
    const locked = s.locked.length ? `<div class="block"><h3>잠기거나 파기된 트리거</h3><div class="chipline">${s.locked.map((id) => `<span class="chip">${esc(TCL.trigName(P, id))} · ${s.fired[id] ? '파기' : '잠금'}</span>`).join('')}</div></div>` : '';
    const steps = SIM.log.filter((x) => x.n).length;
    $('#sim-state').innerHTML = `<div class="sumline"><span class="chip">발동 ${steps}회</span><span class="chip">시작과 달라진 값 ${changed}개</span>${s.locked.length ? `<span class="chip">잠김·파기 ${s.locked.length}개</span>` : ''}</div>
      ${scopes || '<p class="dim">변수가 없어요.</p>'}${npcTable}${rels}${locked}`;

    // 진행 기록 (최신이 위)
    const entry = (en, i) => `<li class="${i === 0 ? 'first' : ''}">
      <div class="lh"><b>${en.n ? '#' + en.n + ' ' : ''}${esc(en.title)}</b>${en.forced ? '<span class="kind">조건 무시</span>' : ''}</div>
      ${en.steps.map((st) => {
        if (st.kind === 'direct' && !st.changes.length) return '<div class="ls"><span class="dim">값 변화 없음</span></div>';
        const who = st.kind === 'linked' || st.kind === 'auto' ? `<b>${esc(st.name)}</b>` : '';
        const ch = st.changes.map((c) => `${esc(c.label)} <span class="${c.tone}">${c.from ? esc(c.from) + ' → ' : ''}${esc(c.to)}</span>`).join(', ') || '변화 없음';
        return `<div class="ls"><span class="kind ${st.kind}">${KIND[st.kind]}</span>${who}<span class="lc">${ch}</span></div>`;
      }).join('')}
      ${en.loop ? '<p class="neg small" style="margin:0">무한 반복이 의심돼 한도에서 멈췄어요.</p>' : ''}</li>`;
    $('#sim-log').innerHTML = SIM.log.slice().reverse().map(entry).join('') || '<li class="dim">아직 발동한 트리거가 없어요. 왼쪽 목록에서 발동을 눌러 보세요.</li>';
  }

  function logText() {
    const lines = [`[${P.meta.name || '프로젝트'}] 시뮬레이션 기록`];
    SIM.log.forEach((en) => {
      lines.push(`${en.n ? en.n + '. ' : ''}${en.title}${en.forced ? ' (조건 무시)' : ''}`);
      en.steps.forEach((st) => {
        if (!st.changes.length) return;
        const head = st.kind === 'direct' ? '' : `${KIND[st.kind]}${st.kind === 'linked' || st.kind === 'auto' ? ' ' + st.name : ''}: `;
        lines.push('   ' + head + st.changes.map((c) => `${c.label} ${c.from ? c.from + '→' : ''}${c.to}`).join(', '));
      });
      if (en.loop) lines.push('   (무한 반복 의심으로 멈춤)');
    });
    return lines.join('\n');
  }

  function copyText(text) {
    const done = () => toast('기록을 복사했어요');
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('복사하지 못했어요'); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }

  /* 시뮬레이터 조작: 프로젝트 데이터는 바꾸지 않음 */
  function simAct(d) {
    switch (d.act) {
      case 'sim-fire': {
        const t = TCL.findTrig(P, d.id);
        if (!t) return true;
        SIM.s = TCL.reconcile(P, SIM.s);
        SIM.hist.push(TCL.clone(SIM.s));
        if (SIM.hist.length > 60) SIM.hist.shift();
        const res = TCL.fire(P, SIM.s, t.id);
        SIM.log.push({ n: SIM.log.filter((x) => x.n).length + 1, title: t.name, forced: !!d.force, loop: res.loop, steps: packSteps(res.steps) });
        break;
      }
      case 'sim-undo':
        if (!SIM.hist.length) return true;
        SIM.s = SIM.hist.pop();
        if (SIM.log.length && SIM.log[SIM.log.length - 1].n) SIM.log.pop();
        break;
      case 'sim-reset':
        if (SIM.log.some((x) => x.n) && !confirm('진행 기록을 모두 지우고 시작 상태로 돌아갈까요?')) return true;
        simReset();
        break;
      case 'sim-copy':
        copyText(logText());
        return true;
      case 'sim-peek':
        ui.chain = d.id;
        ui.chainBase = 'sim';
        saveUi();
        location.hash = '#chain';
        return true;
      default:
        return false;
    }
    simSave();
    renderSim();
    return true;
  }

  /* =========================================================
   * ⑥ 설계 점검 (기본)
   * ========================================================= */
  function renderCheck() {
    const iss = TCL.validate(P);
    $('#check-out').innerHTML = iss.length
      ? `<ul class="issues">${iss.map((x) => `<li class="${x.lv}"><span class="lv">${x.lv === 'error' ? '오류' : '주의'}</span><span>${esc(x.msg)}</span>
          ${x.ref && x.ref.id ? `<button class="ghost" data-act="issue" data-kind="${x.ref.kind}" data-id="${x.ref.id}">고치러 가기</button>` : ''}</li>`).join('')}</ul>`
      : '<div class="empty">기본 점검에서 문제를 찾지 못했어요.</div>';
  }

  /* =========================================================
   * 이벤트
   * ========================================================= */
  function bind() {
    window.addEventListener('hashchange', route);
    document.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.gn[data-act]')) {
        e.preventDefault();
        e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
    });

    document.addEventListener('input', (e) => {
      const el = e.target;
      if (!el.dataset || !el.dataset.k || el.tagName === 'SELECT' || el.type === 'checkbox') return;
      setPath(P, el.dataset.k, coerce(el));
      TCL.store.save(P);
      if (el.dataset.k === 'meta.name') $('#projName').textContent = P.meta.name;
    });

    document.addEventListener('change', (e) => {
      const el = e.target;
      if (el.id === 'fileIn') return importFile(el);
      if (el.id === 'chainSel') { ui.chain = el.value; renderChain(); saveUi(); return; }
      if (el.id === 'chainForce') { ui.force = el.checked; renderChain(); saveUi(); return; }
      if (el.id === 'chainBase') { ui.chainBase = el.value; renderChain(); saveUi(); return; }
      if (el.id === 'simAll') { ui.simAll = el.checked; renderSim(); saveUi(); return; }
      if (el.id === 'gkey') { ui.g.key = el.value; ui.g.sel = null; renderGraph(); saveUi(); return; }
      if (el.type === 'checkbox' && el.dataset.arr) {
        const list = (getPath(P, el.dataset.arr) || []).slice();
        const v = el.dataset.val, at = list.indexOf(v);
        if (el.checked && at < 0) list.push(v);
        if (!el.checked && at >= 0) list.splice(at, 1);
        setPath(P, el.dataset.arr, list);
        commit(true);
        return;
      }
      const k = el.dataset.k;
      if (!k) return;
      setPath(P, k, coerce(el));
      const m = k.match(/^(.+)\.(\d+)\.type$/);
      if (m && /(conds|effs|common)$/.test(m[1])) resetRow(m[1], +m[2], getPath(P, k));
      commit(el.tagName === 'SELECT' || el.type === 'checkbox' || el.dataset.r !== undefined);
    });

    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) {
        if (ui.g.sel && e.target.closest('#gscroll')) { ui.g.sel = null; renderGraph(); saveUi(); }
        return;
      }
      const d = b.dataset;
      if (graphAct(d) || simAct(d)) { saveUi(); return; }
      switch (d.act) {
        case 'sub': ui.sub = d.sub; break;

        case 'add-var': P.vars.push(TCL.newVar(P)); break;
        case 'del-var': {
          const v = P.vars[+d.i], n = TCL.refsTo(P, 'var', v.id);
          if (n && !confirm(`"${v.name}"을(를) ${n}곳에서 쓰고 있어요. 삭제하면 그 조건·효과는 오류로 표시돼요. 삭제할까요?`)) return;
          P.vars.splice(+d.i, 1);
          break;
        }

        case 'add-npc': { const n = TCL.newNpc(P); P.npcs.push(n); ui.npc = n.id; break; }
        case 'sel-npc': ui.npc = d.id; break;
        case 'del-npc': {
          const n = TCL.findNpc(P, d.id), c = TCL.refsTo(P, 'npc', d.id);
          if (!confirm(c ? `"${n.name}"을(를) ${c}곳에서 쓰고 있어요. 삭제하면 그곳은 오류로 표시돼요. 삭제할까요?` : `"${n.name}"을(를) 삭제할까요?`)) return;
          P.npcs = P.npcs.filter((x) => x.id !== d.id);
          break;
        }
        case 'add-rel': {
          const n = P.npcs[+d.i], other = P.npcs.find((x) => x.id !== n.id);
          n.rels.push({ to: other ? other.id : '*others', kind: 'dislike' });
          break;
        }

        case 'add-attr': P.attrs.push(TCL.newAttr(P)); break;
        case 'del-attr': {
          const a = P.attrs[+d.i], n = TCL.refsTo(P, 'attr', a.id);
          if (!confirm(n ? `"${a.name}"을(를) ${n}곳에서 쓰고 있어요. 삭제할까요?` : `"${a.name}"을(를) 삭제할까요?`)) return;
          P.attrs.splice(+d.i, 1);
          P.npcs.forEach((x) => delete x.attrs[a.id]);
          break;
        }
        case 'add-level': {
          const a = P.attrs[+d.i], last = a.levels[a.levels.length - 1];
          a.levels.push({ max: last ? Number(last.max) + 1 : 0, label: '새 단계' });
          break;
        }

        case 'add-trig': { const t = TCL.newTrig(P); P.triggers.push(t); ui.trig = t.id; break; }
        case 'new-trig-for': { const t = TCL.newTrig(P, d.id); P.triggers.push(t); ui.trig = t.id; ui.sub = 'trigs'; break; }
        case 'sel-trig': ui.trig = d.id; break;
        case 'goto-trig': e.preventDefault(); ui.sub = 'trigs'; ui.trig = d.id; break;
        case 'dup-trig': {
          const src = TCL.findTrig(P, d.id), c = TCL.clone(src);
          c.id = TCL.uid('t');
          c.name = src.name + ' (복제)';
          P.triggers.splice(P.triggers.indexOf(src) + 1, 0, c);
          ui.trig = c.id;
          break;
        }
        case 'del-trig': {
          const t = TCL.findTrig(P, d.id), n = TCL.refsTo(P, 'trig', d.id);
          if (!confirm(n ? `"${t.name}"을(를) ${n}곳에서 쓰고 있어요. 삭제하면 그곳은 오류로 표시돼요. 삭제할까요?` : `"${t.name}"을(를) 삭제할까요?`)) return;
          P.triggers = P.triggers.filter((x) => x.id !== d.id);
          break;
        }

        case 'add-cond': getPath(P, d.arr).push(TCL.newCond(P, 'var', { owner: !!d.owner, self: d.self })); break;
        case 'add-eff': getPath(P, d.arr).push(TCL.newEff(P, 'var', { owner: !!d.owner, self: d.self })); break;
        case 'del': getPath(P, d.arr).splice(+d.j, 1); break;

        case 'to-chain':
          ui.chain = d.id;
          saveUi();
          if (location.hash === '#chain') renderChain();
          else location.hash = '#chain';
          return;
        case 'issue':
          ui.sub = { trig: 'trigs', npc: 'npcs', var: 'vars', attr: 'attrs', common: 'attrs' }[d.kind] || 'trigs';
          if (d.kind === 'trig') ui.trig = d.id;
          if (d.kind === 'npc') ui.npc = d.id;
          saveUi();
          location.hash = '#design';
          return;

        case 'load-example':
          if (!confirmReplace()) return;
          P = TCL.normalize(TCL.clone(window.TCL_EXAMPLES[d.ex]));
          Object.assign(ui, { npc: null, trig: null, chain: null, g: defaultG() });
          simReset();
          toast('예시를 불러왔어요');
          break;
        case 'new-project':
          if (!confirmReplace()) return;
          P = TCL.normalize(TCL.emptyProject());
          Object.assign(ui, { npc: null, trig: null, chain: null, g: defaultG() });
          simReset();
          toast('새 프로젝트를 만들었어요');
          break;
        case 'import': $('#fileIn').click(); return;
        case 'export': TCL.store.download(P); toast('JSON 파일로 저장했어요'); return;
        default: return;
      }
      commit(true);
      saveUi();
      // 좁은 화면에서는 목록 아래에 있는 편집 영역으로 이동
      if (/^(sel-npc|sel-trig|add-npc|add-trig|goto-trig|dup-trig)$/.test(d.act) && window.innerWidth < 860) {
        const ed = $('#editor');
        if (ed) ed.scrollIntoView({ block: 'start' });
      }
    });
  }

  /* 구조도 조작: 데이터는 바꾸지 않으므로 저장 없이 다시 그리기만 */
  function graphAct(d) {
    const g = ui.g;
    switch (d.act) {
      case 'gmode': g.mode = d.mode; g.sel = null; g.zoom = null; break;
      case 'gsel': g.sel = g.sel === d.id ? null : d.id; break;
      case 'gkey': g.key = d.k; g.sel = null; break;
      case 'gtog':
        if (d.kind === 'group') { const i = g.hide.indexOf(d.v); if (i >= 0) g.hide.splice(i, 1); else g.hide.push(d.v); }
        else g.edges[d.v] = g.edges[d.v] === false;
        g.sel = null;
        break;
      case 'gz':
        if (!lastG) return true;
        if (d.z === 'fit') g.zoom = Math.max(0.2, Math.min(1.6, ($('#gscroll').clientWidth - 16) / lastG.w));
        else g.zoom = Math.max(0.2, Math.min(2.5, lastZ * (d.z === 'in' ? 1.2 : 1 / 1.2)));
        applyZoom();
        return true;
      case 'gopen':
        if (d.kind === 'trig') { ui.sub = 'trigs'; ui.trig = d.id; }
        if (d.kind === 'npc') { ui.sub = 'npcs'; ui.npc = d.id; }
        location.hash = '#design';
        return true;
      default: return false;
    }
    renderGraph();
    return true;
  }

  function importFile(input) {
    const f = input.files && input.files[0];
    input.value = '';
    if (!f) return;
    if (!confirmReplace()) return;
    TCL.store.readFile(f).then((p) => {
      P = TCL.normalize(p);
      Object.assign(ui, { npc: null, trig: null, chain: null, g: defaultG() });
      simReset();
      commit(true);
      toast(`"${P.meta.name || f.name}"을(를) 불러왔어요`);
    }).catch((err) => toast(err.message));
  }

  /* ---------- 시작 ---------- */
  function boot() {
    const saved = TCL.store.load();
    P = TCL.normalize(saved || TCL.clone(window.TCL_EXAMPLES.festival));
    try {
      const u = JSON.parse(sessionStorage.getItem('trigger-chain-ui') || 'null');
      if (u) Object.assign(ui, u, { g: Object.assign(defaultG(), u.g || {}) });
    } catch (e) { /* 무시 */ }
    simLoad();
    bind();
    route();
  }
  boot();
})();
