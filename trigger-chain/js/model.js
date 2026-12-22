/* model.js
 * 데이터 구조 정의, 기본값, 이름 찾기, 값 보정, 참조 검증
 * 모든 파일은 일반 <script>로 불러와 window.TCL 하나에 기능을 모읍니다.
 * (ES 모듈은 index.html을 더블클릭해 열 때 동작하지 않기 때문)
 */
(function () {
  const TCL = (window.TCL = window.TCL || {});

  TCL.uid = (prefix) => prefix + '_' + Math.random().toString(36).slice(2, 8);
  TCL.clone = (o) => JSON.parse(JSON.stringify(o));

  /* 화면에 보이는 이름표 */
  TCL.L = {
    scope: { world: '월드', player: '플레이어', record: '기록' },
    vtype: { number: '숫자', bool: 'True/False', choice: '선택지' },
    atype: { number: '숫자', bool: 'True/False' },
    mode: { choice: '선택형', auto: '자동형' },
    rel: { like: '좋아함', dislike: '싫어함' },
    good: { '': '방향 없음', up: '클수록(True일수록) 좋음', down: '작을수록(False일수록) 좋음' },
    sign: { '+': '+', '-': '−', '?': '?' },
    op: { '==': '=', '!=': '≠', '>=': '≥', '<=': '≤', '>': '>', '<': '<', in: '단계가' },
    condType: { var: '변수', attr: 'NPC 속성', fired: '트리거 발동' },
    effType: { var: '변수 변경', attr: 'NPC 속성 변경', rel: '관계 변경', lock: '트리거 잠금', fire: '트리거 발동', note: '메모만' },
    status: { open: '발동 가능', wait: '조건 미충족', locked: '영구 잠김', done: '발동됨', void: '파기됨' },
  };

  /* 특수 대상: 트리거의 소속 NPC 기준으로 풀립니다 */
  TCL.SPECIAL = {
    '@owner': '소속 NPC',
    '*all': '모든 NPC',
    '*others': '다른 모든 NPC',
    '@player': '플레이어',
  };

  TCL.NUM_OPS = ['>=', '<=', '==', '!=', '>', '<'];
  TCL.EQ_OPS = ['==', '!='];

  TCL.emptyProject = function () {
    return {
      format: 'trigger-chain',
      version: 1,
      meta: { name: '새 프로젝트', desc: '' },
      vars: [],
      attrs: [
        {
          id: 'favor', name: '호감도', type: 'number', min: -3, max: 3, init: 0, good: 'up',
          levels: [{ max: -2, label: '혐오' }, { max: 1, label: '중립' }, { max: 3, label: '호감' }],
        },
      ],
      propagation: { enabled: true, attr: 'favor', self: 2, like: 1, dislike: -2 },
      common: [],
      npcs: [],
      triggers: [],
    };
  };

  /* ---------- 찾기 ---------- */
  TCL.findVar = (p, id) => p.vars.find((x) => x.id === id);
  TCL.findAttr = (p, id) => p.attrs.find((x) => x.id === id);
  TCL.findNpc = (p, id) => p.npcs.find((x) => x.id === id);
  TCL.findTrig = (p, id) => p.triggers.find((x) => x.id === id);

  TCL.npcLabel = function (p, id) {
    if (TCL.SPECIAL[id]) return TCL.SPECIAL[id];
    const n = TCL.findNpc(p, id);
    return n ? n.name || '(이름 없음)' : '(삭제된 NPC)';
  };
  TCL.varName = (p, id) => (TCL.findVar(p, id) || {}).name || '(삭제된 변수)';
  TCL.attrName = (p, id) => (TCL.findAttr(p, id) || {}).name || '(삭제된 속성)';
  TCL.trigName = (p, id) => (TCL.findTrig(p, id) || {}).name || '(삭제된 트리거)';

  /* 숫자 속성의 단계 이름 (예: -2 → 혐오) */
  TCL.levelOf = function (def, val) {
    if (!def || def.type !== 'number' || !def.levels || !def.levels.length) return null;
    const lv = def.levels.find((l) => Number(val) <= Number(l.max));
    return lv ? lv.label : def.levels[def.levels.length - 1].label;
  };

  TCL.fmtVal = function (def, val) {
    if (def && def.type === 'bool') return val ? 'True' : 'False';
    if (val === null || val === undefined) return '—';
    return String(val);
  };

  /* 정의(def)의 종류에 맞게 값 보정 */
  TCL.coerce = function (def, val) {
    if (!def) return val;
    if (def.type === 'bool') return val === true || val === 'true' || val === 1;
    if (def.type === 'choice') {
      const opts = def.options || [];
      return opts.includes(val) ? val : opts[0] ?? '';
    }
    const n = Number(val);
    return Number.isFinite(n) ? n : 0;
  };

  /* ---------- 새 항목 기본값 ---------- */
  TCL.newVar = (p) => ({
    id: TCL.uid('v'), name: '새 변수 ' + (p.vars.length + 1), scope: 'world', type: 'number',
    init: 0, min: null, max: null, options: [], good: '', memo: '',
  });
  TCL.newAttr = (p) => ({
    id: TCL.uid('a'), name: '새 속성 ' + (p.attrs.length + 1), type: 'number',
    min: null, max: null, init: 0, good: '', levels: [],
  });
  TCL.newNpc = (p) => ({ id: TCL.uid('n'), name: '새 NPC ' + (p.npcs.length + 1), memo: '', attrs: {}, rels: [] });
  TCL.newTrig = (p, npc) => ({
    id: TCL.uid('t'), name: '새 트리거 ' + (p.triggers.length + 1), group: '', npc: npc || '',
    mode: 'choice', repeat: false, condMode: 'all', conds: [], effs: [], memo: '',
  });

  TCL.newCond = function (p, type, ctx) {
    ctx = ctx || {};
    if (type === 'attr') {
      const a = p.attrs[0];
      return { type: 'attr', npc: ctx.owner ? '@owner' : (p.npcs[0] || {}).id || '', attr: a ? a.id : '', op: '>=', value: a ? a.init : 0 };
    }
    if (type === 'fired') {
      const t = p.triggers.find((x) => x.id !== ctx.self);
      return { type: 'fired', trigger: t ? t.id : '', not: false };
    }
    const v = p.vars[0];
    return { type: 'var', var: v ? v.id : '', op: v && v.type === 'number' ? '>=' : '==', value: v ? v.init : 0 };
  };

  TCL.newEff = function (p, type, ctx) {
    ctx = ctx || {};
    const base = { sign: '?', text: '' };
    if (type === 'attr') {
      const a = p.attrs[0];
      return { ...base, type: 'attr', npc: ctx.owner ? '@owner' : (p.npcs[0] || {}).id || '', attr: a ? a.id : '', op: 'set', value: a ? a.init : 0 };
    }
    if (type === 'rel') {
      const n = p.npcs[0];
      return { ...base, type: 'rel', npc: ctx.owner ? '@owner' : n ? n.id : '', to: n ? n.id : '', kind: 'dislike' };
    }
    if (type === 'lock' || type === 'fire') {
      const t = p.triggers.find((x) => x.id !== ctx.self);
      return { ...base, type, trigger: t ? t.id : '' };
    }
    if (type === 'note') return { ...base, type: 'note' };
    const v = p.vars[0];
    return { ...base, type: 'var', var: v ? v.id : '', op: 'set', value: v ? v.init : 0 };
  };

  /* ---------- 보정: 폼에서 무엇을 바꾸든 데이터가 깨지지 않게 ---------- */
  function numOrNull(x) {
    if (x === '' || x === null || x === undefined) return null;
    const n = Number(x);
    return Number.isFinite(n) ? n : null;
  }

  function normDef(d, isVar) {
    d.name = d.name ?? '';
    d.type = (isVar ? TCL.L.vtype : TCL.L.atype)[d.type] ? d.type : 'number';
    if (isVar) d.scope = TCL.L.scope[d.scope] ? d.scope : 'world';
    d.min = numOrNull(d.min);
    d.max = numOrNull(d.max);
    d.good = TCL.L.good[d.good] !== undefined ? d.good : '';
    if (isVar) {
      d.options = Array.isArray(d.options) ? d.options.map(String).filter(Boolean) : [];
      if (d.type === 'choice' && !d.options.length) d.options = ['A', 'B'];
      d.memo = d.memo ?? '';
    } else {
      d.levels = Array.isArray(d.levels) ? d.levels : [];
      d.levels.forEach((l) => { l.max = Number(l.max) || 0; l.label = l.label ?? ''; });
      d.levels.sort((a, b) => a.max - b.max);
    }
    d.init = TCL.coerce(d, d.init);
  }

  TCL.normCond = function (p, c) {
    if (c.type === 'var') {
      const d = TCL.findVar(p, c.var);
      const ops = d && d.type === 'number' ? TCL.NUM_OPS : TCL.EQ_OPS;
      if (!ops.includes(c.op)) c.op = ops[0];
      if (d) c.value = TCL.coerce(d, c.value);
    } else if (c.type === 'attr') {
      const d = TCL.findAttr(p, c.attr);
      const ops = d && d.type === 'number' ? TCL.NUM_OPS.concat(d.levels && d.levels.length ? ['in'] : []) : TCL.EQ_OPS;
      if (!ops.includes(c.op)) c.op = ops[0];
      if (c.op === 'in') {
        const labels = d.levels.map((l) => l.label);
        c.value = (Array.isArray(c.value) ? c.value : []).filter((x) => labels.includes(x));
      } else if (d) c.value = TCL.coerce(d, Array.isArray(c.value) ? d.init : c.value);
    } else if (c.type === 'fired') {
      c.not = !!c.not;
    }
    return c;
  };

  TCL.normEff = function (p, e) {
    e.sign = TCL.L.sign[e.sign] ? e.sign : '?';
    e.text = e.text ?? '';
    if (e.type === 'var' || e.type === 'attr') {
      const d = e.type === 'var' ? TCL.findVar(p, e.var) : TCL.findAttr(p, e.attr);
      if (!d || d.type !== 'number') e.op = 'set';
      if (e.op !== 'add') e.op = 'set';
      if (d) e.value = e.op === 'add' ? Number(e.value) || 0 : TCL.coerce(d, e.value);
    }
    if (e.type === 'rel' && !['like', 'dislike', 'none'].includes(e.kind)) e.kind = 'dislike';
    return e;
  };

  TCL.normalize = function (p) {
    const base = TCL.emptyProject();
    p.meta = Object.assign({ name: '', desc: '' }, p.meta || {});
    ['vars', 'attrs', 'npcs', 'triggers', 'common'].forEach((k) => { if (!Array.isArray(p[k])) p[k] = []; });
    p.propagation = Object.assign({}, base.propagation, p.propagation || {});
    p.vars.forEach((d) => normDef(d, true));
    p.attrs.forEach((d) => normDef(d, false));
    p.npcs.forEach((n) => {
      n.attrs = n.attrs || {};
      n.rels = Array.isArray(n.rels) ? n.rels : [];
      n.memo = n.memo ?? '';
      p.attrs.forEach((a) => { n.attrs[a.id] = n.attrs[a.id] === undefined ? a.init : TCL.coerce(a, n.attrs[a.id]); });
    });
    p.triggers.forEach((t) => {
      t.mode = t.mode === 'auto' ? 'auto' : 'choice';
      t.condMode = t.condMode === 'any' ? 'any' : 'all';
      t.repeat = !!t.repeat;
      t.group = t.group ?? '';
      t.npc = t.npc ?? '';
      t.memo = t.memo ?? '';
      t.conds = Array.isArray(t.conds) ? t.conds : [];
      t.effs = Array.isArray(t.effs) ? t.effs : [];
      t.conds.forEach((c) => TCL.normCond(p, c));
      t.effs.forEach((e) => TCL.normEff(p, e));
    });
    p.common.forEach((c) => TCL.normCond(p, c));
    return p;
  };

  /* ---------- 참조 세기 (삭제 전에 경고용) ---------- */
  TCL.refsTo = function (p, kind, id) {
    let n = 0;
    const hitCond = (c) =>
      (kind === 'var' && c.type === 'var' && c.var === id) ||
      (kind === 'attr' && c.type === 'attr' && c.attr === id) ||
      (kind === 'npc' && c.type === 'attr' && c.npc === id) ||
      (kind === 'trig' && c.type === 'fired' && c.trigger === id);
    const hitEff = (e) =>
      (kind === 'var' && e.type === 'var' && e.var === id) ||
      (kind === 'attr' && e.type === 'attr' && e.attr === id) ||
      (kind === 'npc' && (e.npc === id || e.to === id)) ||
      (kind === 'trig' && (e.type === 'lock' || e.type === 'fire') && e.trigger === id);
    p.triggers.forEach((t) => {
      if (kind === 'npc' && t.npc === id) n++;
      t.conds.forEach((c) => hitCond(c) && n++);
      t.effs.forEach((e) => hitEff(e) && n++);
    });
    p.common.forEach((c) => hitCond(c) && n++);
    if (kind === 'npc') p.npcs.forEach((x) => x.rels.forEach((r) => r.to === id && n++));
    if (kind === 'attr' && p.propagation.attr === id) n++;
    return n;
  };

  /* ---------- 기본 검증: 이름, 깨진 참조, 실수하기 쉬운 설정 ---------- */
  TCL.validate = function (p) {
    const out = [];
    const add = (lv, msg, ref) => out.push({ lv, msg, ref });
    const dupCheck = (list, what, kind) => {
      const seen = {};
      list.forEach((x) => {
        const k = (x.name || '').trim();
        if (!k) add('error', `이름이 비어 있는 ${what}가 있어요.`, { kind, id: x.id });
        else if (seen[k]) add('warn', `${what} 이름 "${k}"이(가) 두 번 이상 쓰였어요.`, { kind, id: x.id });
        seen[k] = 1;
      });
    };
    dupCheck(p.vars, '변수', 'var');
    dupCheck(p.npcs, 'NPC', 'npc');
    dupCheck(p.triggers, '트리거', 'trig');

    const npcOk = (id) => !!TCL.SPECIAL[id] || !!TCL.findNpc(p, id);
    const checkCond = (c, where, t) => {
      if (c.type === 'var' && !TCL.findVar(p, c.var)) add('error', `${where}: 조건이 없는 변수를 가리켜요.`, t);
      if (c.type === 'attr') {
        if (!TCL.findAttr(p, c.attr)) add('error', `${where}: 조건이 없는 NPC 속성을 가리켜요.`, t);
        if (!npcOk(c.npc)) add('error', `${where}: 조건이 없는 NPC를 가리켜요.`, t);
        if (c.op === 'in' && !(c.value || []).length) add('warn', `${where}: "단계가" 조건에 고른 단계가 없어 항상 False예요.`, t);
      }
      if (c.type === 'fired' && !TCL.findTrig(p, c.trigger)) add('error', `${where}: 조건이 없는 트리거를 가리켜요.`, t);
    };

    p.triggers.forEach((t) => {
      const ref = { kind: 'trig', id: t.id };
      const where = `트리거 "${t.name || '이름 없음'}"`;
      if (t.npc && !TCL.findNpc(p, t.npc)) add('error', `${where}: 소속 NPC가 삭제됐어요.`, ref);
      t.conds.forEach((c) => {
        checkCond(c, where, ref);
        if (c.npc === '@owner' && !t.npc) add('warn', `${where}: 소속 NPC가 없는데 조건에 "소속 NPC"를 썼어요.`, ref);
        if (c.type === 'fired' && c.trigger === t.id && !c.not) add('warn', `${where}: 자기 자신이 발동돼야 발동되는 조건이라 처음엔 절대 발동되지 않아요.`, ref);
      });
      t.effs.forEach((e) => {
        if (e.type === 'var' && !TCL.findVar(p, e.var)) add('error', `${where}: 효과가 없는 변수를 바꿔요.`, ref);
        if (e.type === 'attr' && (!TCL.findAttr(p, e.attr) || !npcOk(e.npc))) add('error', `${where}: 효과가 없는 NPC나 속성을 바꿔요.`, ref);
        if (e.type === 'rel' && (!npcOk(e.npc) || !npcOk(e.to))) add('error', `${where}: 관계 변경 대상이 없어요.`, ref);
        if ((e.type === 'lock' || e.type === 'fire') && !TCL.findTrig(p, e.trigger)) add('error', `${where}: 효과가 없는 트리거를 가리켜요.`, ref);
        if ((e.npc === '@owner' || e.to === '@owner') && !t.npc) add('warn', `${where}: 소속 NPC가 없는데 효과에 "소속 NPC"를 썼어요.`, ref);
      });
      if (t.mode === 'auto' && !t.conds.length) add('warn', `${where}: 조건 없는 자동형이라 시작하자마자 발동돼요.`, ref);
      if (!t.effs.length) add('warn', `${where}: 효과가 하나도 없어요.`, ref);
    });

    p.npcs.forEach((n) =>
      n.rels.forEach((r) => {
        if (!npcOk(r.to)) add('error', `NPC "${n.name}": 관계 대상이 삭제됐어요.`, { kind: 'npc', id: n.id });
      })
    );
    p.common.forEach((c) => checkCond(c, '공통 조건', { kind: 'common' }));
    const pa = TCL.findAttr(p, p.propagation.attr);
    if (p.propagation.enabled && (!pa || pa.type !== 'number')) add('warn', '관계 전파 규칙이 숫자 속성을 가리키지 않아 동작하지 않아요.', { kind: 'attr' });
    return out;
  };
})();
