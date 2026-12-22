/* engine.js
 * 상태 만들기, 조건 판정, 효과 적용, 관계 전파, 연쇄 발동, 변화 비교
 *
 * 상태(state) 구조
 *   v      : { 변수id: 값 }
 *   a      : { NPCid: { 속성id: 값 } }
 *   rels   : { NPCid: [{ to, kind }] }   발동 중에 바뀔 수 있는 관계
 *   fired  : { 트리거id: 발동 횟수 }
 *   locked : [트리거id]                  잠기거나 파기된 트리거
 */
(function () {
  const TCL = window.TCL;
  const clone = TCL.clone;
  const MAX_DEPTH = 20; // 연결 발동 최대 깊이
  const MAX_AUTO = 50; // 한 번의 발동에서 자동형이 터질 수 있는 최대 횟수

  TCL.initState = function (p) {
    const s = { v: {}, a: {}, rels: {}, fired: {}, locked: [] };
    p.vars.forEach((d) => (s.v[d.id] = d.init));
    p.npcs.forEach((n) => {
      s.a[n.id] = {};
      p.attrs.forEach((at) => {
        s.a[n.id][at.id] = n.attrs && n.attrs[at.id] !== undefined ? n.attrs[at.id] : at.init;
      });
      s.rels[n.id] = clone(n.rels || []);
    });
    return s;
  };

  /* 특수 대상을 실제 NPC id 목록으로 */
  function targets(p, target, owner) {
    if (target === '@owner') return owner ? [owner] : [];
    if (target === '*all') return p.npcs.map((n) => n.id);
    if (target === '*others') return p.npcs.filter((n) => n.id !== owner).map((n) => n.id);
    return p.npcs.some((n) => n.id === target) ? [target] : [];
  }
  TCL.targets = targets;

  const CMP = {
    '==': (a, b) => a === b,
    '!=': (a, b) => a !== b,
    '>=': (a, b) => Number(a) >= Number(b),
    '<=': (a, b) => Number(a) <= Number(b),
    '>': (a, b) => Number(a) > Number(b),
    '<': (a, b) => Number(a) < Number(b),
  };

  TCL.evalCond = function (p, s, c, owner) {
    if (c.type === 'var') {
      if (!(c.var in s.v)) return false;
      return (CMP[c.op] || CMP['=='])(s.v[c.var], c.value);
    }
    if (c.type === 'attr') {
      const def = TCL.findAttr(p, c.attr);
      const ids = targets(p, c.npc, owner);
      if (!def || !ids.length) return false;
      return ids.every((id) => {
        const val = (s.a[id] || {})[c.attr];
        if (c.op === 'in') return (c.value || []).includes(TCL.levelOf(def, val));
        return (CMP[c.op] || CMP['=='])(val, c.value);
      });
    }
    if (c.type === 'fired') {
      const n = s.fired[c.trigger] || 0;
      return c.not ? n === 0 : n > 0;
    }
    return false;
  };

  /* ---------- 사람이 읽는 문장 ---------- */
  TCL.condText = function (p, c) {
    const L = TCL.L;
    if (c.type === 'var') {
      const d = TCL.findVar(p, c.var);
      return `${TCL.varName(p, c.var)} ${L.op[c.op]} ${TCL.fmtVal(d, c.value)}`;
    }
    if (c.type === 'attr') {
      const d = TCL.findAttr(p, c.attr);
      const who = TCL.npcLabel(p, c.npc);
      const tail = c.op === 'in' ? `단계가 ${(c.value || []).join('·') || '(없음)'}` : `${L.op[c.op]} ${TCL.fmtVal(d, c.value)}`;
      return `${who}의 ${TCL.attrName(p, c.attr)} ${tail}`;
    }
    if (c.type === 'fired') return `${TCL.trigName(p, c.trigger)} ${c.not ? '발동 전' : '발동됨'}`;
    return '(알 수 없는 조건)';
  };

  TCL.effAuto = function (p, e) {
    const sgn = (n) => (Number(n) >= 0 ? '+' + n : String(n));
    if (e.type === 'var') {
      const d = TCL.findVar(p, e.var);
      return e.op === 'add' ? `${TCL.varName(p, e.var)} ${sgn(e.value)}` : `${TCL.varName(p, e.var)} → ${TCL.fmtVal(d, e.value)}`;
    }
    if (e.type === 'attr') {
      const d = TCL.findAttr(p, e.attr);
      const who = TCL.npcLabel(p, e.npc);
      return e.op === 'add' ? `${who}의 ${TCL.attrName(p, e.attr)} ${sgn(e.value)}` : `${who}의 ${TCL.attrName(p, e.attr)} → ${TCL.fmtVal(d, e.value)}`;
    }
    if (e.type === 'rel') {
      const a = TCL.npcLabel(p, e.npc), b = TCL.npcLabel(p, e.to);
      return e.kind === 'none' ? `${a} → ${b} 관계 해제` : `${a} → ${b} ${TCL.L.rel[e.kind]}`;
    }
    if (e.type === 'lock') return `${TCL.trigName(p, e.trigger)} 잠금 (이미 발동했다면 파기)`;
    if (e.type === 'fire') return `${TCL.trigName(p, e.trigger)} 즉시 발동`;
    return e.text || '(메모)';
  };
  TCL.effText = (p, e) => (e.text && e.text.trim() ? e.text : TCL.effAuto(p, e));

  /* ---------- 트리거 상태 판정 ---------- */
  TCL.checkTrigger = function (p, s, t) {
    const conds = t.conds.map((c) => ({ c, text: TCL.condText(p, c), pass: TCL.evalCond(p, s, c, t.npc) }));
    const common = t.npc ? p.common.map((c) => ({ c, text: '[공통] ' + TCL.condText(p, c), pass: TCL.evalCond(p, s, c, t.npc), common: true })) : [];
    const n = s.fired[t.id] || 0;
    const locked = s.locked.includes(t.id);
    const condOk = !conds.length || (t.condMode === 'any' ? conds.some((x) => x.pass) : conds.every((x) => x.pass));
    const commonOk = common.every((x) => x.pass);

    // "발동 전" 조건이 이미 깨졌다면 되돌릴 방법이 없으므로 영구 잠김
    const perm = (x) => !x.pass && x.c.type === 'fired' && x.c.not;
    let permDead;
    if (t.condMode === 'any') permDead = conds.length > 0 && conds.every(perm);
    else permDead = conds.some(perm);

    let st;
    if (locked) st = n ? 'void' : 'locked';
    else if (n && !t.repeat) st = 'done';
    else if (condOk && commonOk) st = 'open';
    else st = permDead ? 'locked' : 'wait';
    return { st, conds, common, condOk, commonOk, count: n };
  };

  /* ---------- 효과 적용 ---------- */
  function clampDef(d, val) {
    if (d.type === 'number') {
      let x = Number(val) || 0;
      if (d.min !== null && d.min !== undefined) x = Math.max(d.min, x);
      if (d.max !== null && d.max !== undefined) x = Math.min(d.max, x);
      return Math.round(x * 100) / 100;
    }
    if (d.type === 'bool') return !!val;
    return val;
  }

  function applyEffect(p, s, e, owner, queue) {
    if (e.type === 'var') {
      const d = TCL.findVar(p, e.var);
      if (!d) return;
      const val = e.op === 'add' ? (Number(s.v[d.id]) || 0) + Number(e.value) : e.value;
      s.v[d.id] = clampDef(d, val);
    } else if (e.type === 'attr') {
      const d = TCL.findAttr(p, e.attr);
      if (!d) return;
      targets(p, e.npc, owner).forEach((id) => {
        const cur = s.a[id][d.id];
        const val = e.op === 'add' ? (Number(cur) || 0) + Number(e.value) : e.value;
        s.a[id][d.id] = clampDef(d, val);
      });
    } else if (e.type === 'rel') {
      const to = e.to === '@owner' ? owner : e.to;
      if (!to) return;
      targets(p, e.npc, owner).forEach((from) => {
        const list = (s.rels[from] = s.rels[from] || []);
        const i = list.findIndex((r) => r.to === to);
        if (e.kind === 'none') { if (i >= 0) list.splice(i, 1); }
        else if (i >= 0) list[i].kind = e.kind;
        else list.push({ to, kind: e.kind });
      });
    } else if (e.type === 'lock') {
      if (e.trigger && !s.locked.includes(e.trigger)) s.locked.push(e.trigger);
    } else if (e.type === 'fire') {
      if (queue && e.trigger) queue.push(e.trigger);
    }
  }

  /* 트리거가 발동하면 관계를 타고 다른 NPC의 속성이 바뀜 */
  function propagate(p, s, owner) {
    const pr = p.propagation;
    if (!pr || !pr.enabled || !owner) return;
    const d = TCL.findAttr(p, pr.attr);
    if (!d || d.type !== 'number') return;
    const bump = (id, n) => {
      if (!Number(n) || !s.a[id]) return;
      s.a[id][d.id] = clampDef(d, (Number(s.a[id][d.id]) || 0) + Number(n));
    };
    bump(owner, pr.self);
    p.npcs.forEach((n) => {
      if (n.id === owner) return;
      const rels = s.rels[n.id] || [];
      const hit = (kind) => rels.some((r) => r.kind === kind && (r.to === owner || r.to === '*others'));
      if (hit('like')) bump(n.id, pr.like);
      if (hit('dislike')) bump(n.id, pr.dislike);
    });
  }

  const key = (s) => JSON.stringify([s.v, s.a, s.rels, s.locked]);

  function fireInner(p, s, tid, kind, res, depth, cause) {
    if (depth > MAX_DEPTH) { res.loop = true; return; }
    const t = TCL.findTrig(p, tid);
    if (!t) return;
    const before = clone(s);
    const queue = [];
    s.fired[t.id] = (s.fired[t.id] || 0) + 1;
    t.effs.forEach((e) => applyEffect(p, s, e, t.npc, queue));
    res.steps.push({ kind, trigger: t.id, depth, cause, changes: TCL.diff(p, before, s) });
    if (t.npc && p.propagation.enabled) {
      const b = clone(s);
      propagate(p, s, t.npc);
      const ch = TCL.diff(p, b, s);
      if (ch.length) res.steps.push({ kind: 'prop', trigger: t.id, depth, cause, changes: ch });
    }
    queue.forEach((q) => fireInner(p, s, q, 'linked', res, depth + 1, t.id));
  }

  /* 자동형: 조건이 맞고, 반복형이면 실제로 무언가 바뀔 때만 발동 */
  function autoReady(p, s, t) {
    if (t.mode !== 'auto') return false;
    if (TCL.checkTrigger(p, s, t).st !== 'open') return false;
    if (!t.repeat) return true;
    const test = clone(s);
    t.effs.forEach((e) => applyEffect(p, test, e, t.npc, null));
    return key(test) !== key(s);
  }

  function runAutos(p, s, res) {
    let count = 0;
    for (;;) {
      const t = p.triggers.find((x) => autoReady(p, s, x));
      if (!t) break;
      if (++count > MAX_AUTO) { res.loop = true; res.loopAt = t.id; break; }
      fireInner(p, s, t.id, 'auto', res, 1, null);
    }
  }

  /* 트리거 하나를 발동하고 이어지는 모든 연쇄를 처리. 상태 s를 직접 바꿈 */
  TCL.fire = function (p, s, tid) {
    const res = { steps: [], loop: false };
    fireInner(p, s, tid, 'direct', res, 0, null);
    runAutos(p, s, res);
    return res;
  };

  /* 프로젝트가 바뀐 뒤에도 저장된 상태를 최대한 살림: 없어진 항목은 버리고, 새 항목은 시작값 */
  TCL.reconcile = function (p, old) {
    const s = TCL.initState(p);
    if (!old) return s;
    p.vars.forEach((d) => { if (old.v && d.id in old.v) s.v[d.id] = TCL.coerce(d, old.v[d.id]); });
    p.npcs.forEach((n) => {
      const oa = old.a && old.a[n.id];
      if (oa) p.attrs.forEach((at) => { if (at.id in oa) s.a[n.id][at.id] = TCL.coerce(at, oa[at.id]); });
      if (old.rels && Array.isArray(old.rels[n.id]))
        s.rels[n.id] = old.rels[n.id].filter((r) => r.to === '*others' || r.to === '@player' || TCL.findNpc(p, r.to));
    });
    Object.keys(old.fired || {}).forEach((id) => { if (TCL.findTrig(p, id)) s.fired[id] = old.fired[id]; });
    s.locked = (old.locked || []).filter((id) => TCL.findTrig(p, id));
    return s;
  };

  /* 시작 상태에서 바로 터지는 자동형 처리 */
  TCL.settle = function (p, s) {
    const res = { steps: [], loop: false };
    runAutos(p, s, res);
    return res;
  };

  /* ---------- 변화 비교 ---------- */
  function tone(d, x, y) {
    if (!d || !d.good) return 'neutral';
    const up = Number(y) > Number(x);
    return (d.good === 'up') === up ? 'pos' : 'neg';
  }
  function fmtA(d, v) {
    const lv = TCL.levelOf(d, v);
    return lv ? `${lv} (${v})` : TCL.fmtVal(d, v);
  }

  TCL.diff = function (p, a, b) {
    const out = [];
    p.vars.forEach((d) => {
      const x = a.v[d.id], y = b.v[d.id];
      if (x !== y) out.push({ kind: 'var', id: d.id, label: d.name, from: TCL.fmtVal(d, x), to: TCL.fmtVal(d, y), tone: tone(d, x, y) });
    });
    p.npcs.forEach((n) =>
      p.attrs.forEach((d) => {
        const x = (a.a[n.id] || {})[d.id], y = (b.a[n.id] || {})[d.id];
        if (x !== y)
          out.push({
            kind: 'attr', npc: n.id, id: d.id, label: `${n.name}의 ${d.name}`,
            from: fmtA(d, x), to: fmtA(d, y), tone: tone(d, x, y),
            levelChanged: TCL.levelOf(d, x) !== TCL.levelOf(d, y),
          });
      })
    );
    p.npcs.forEach((n) => {
      const ra = a.rels[n.id] || [], rb = b.rels[n.id] || [];
      rb.forEach((r) => {
        const o = ra.find((q) => q.to === r.to);
        if (!o || o.kind !== r.kind)
          out.push({ kind: 'rel', npc: n.id, label: `${n.name} → ${TCL.npcLabel(p, r.to)}`, from: o ? TCL.L.rel[o.kind] : '관계 없음', to: TCL.L.rel[r.kind], tone: 'neutral' });
      });
      ra.forEach((r) => {
        if (!rb.find((q) => q.to === r.to))
          out.push({ kind: 'rel', npc: n.id, label: `${n.name} → ${TCL.npcLabel(p, r.to)}`, from: TCL.L.rel[r.kind], to: '관계 없음', tone: 'neutral' });
      });
    });
    b.locked.forEach((id) => {
      if (!a.locked.includes(id)) out.push({ kind: 'lock', id, label: TCL.trigName(p, id), from: '', to: b.fired[id] ? '파기' : '잠금', tone: 'neg' });
    });
    return out;
  };

  /* ---------- 미리보기: 상태를 건드리지 않고 "발동하면 어떻게 되나" ---------- */
  TCL.preview = function (p, s, tid, force) {
    const t = TCL.findTrig(p, tid);
    const check = TCL.checkTrigger(p, s, t);
    const willFire = force || check.st === 'open';
    const after = clone(s);
    const res = willFire ? TCL.fire(p, after, tid) : { steps: [], loop: false };

    const flips = [];
    if (willFire)
      p.triggers.forEach((o) => {
        if (o.id === tid) return;
        const A = TCL.checkTrigger(p, s, o), B = TCL.checkTrigger(p, after, o);
        const la = A.conds.concat(A.common), lb = B.conds.concat(B.common);
        const broke = [], met = [];
        lb.forEach((c, i) => {
          if (!la[i]) return;
          if (la[i].pass && !c.pass) broke.push(c.text);
          if (!la[i].pass && c.pass) met.push(c.text);
        });
        if (A.st !== B.st || broke.length || met.length)
          flips.push({ id: o.id, from: A.st, to: B.st, broke, met });
      });
    return { check, willFire, res, flips, after };
  };
})();
