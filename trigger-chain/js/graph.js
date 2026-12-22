/* graph.js
 * 구조도: 의존 관계 계산 + SVG 그리기
 *   TCL.deps(p)        트리거마다 "바꾸는 값(쓰기)"과 "조건으로 보는 값(읽기)"
 *   TCL.flowEdges(p)   트리거 → 트리거 연결 목록
 *   TCL.graph.flow     트리거 흐름 보기
 *   TCL.graph.rel      관계 보기
 *   TCL.graph.vars     변수 영향 보기
 * 값 키: 변수 "v|변수id", NPC 속성 "a|NPCid|속성id"
 */
(function () {
  const TCL = window.TCL;
  const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sg = (n) => (Number(n) > 0 ? '+' + n : String(n));
  /* 글자 폭 대략 계산 (한글은 넓게) */
  const tw = (s, fs) => [...String(s)].reduce((w, c) => w + (c.charCodeAt(0) > 255 ? fs * 1.02 : fs * 0.6), 0);
  const cut = (s, fs, max) => {
    s = String(s);
    if (tw(s, fs) <= max) return s;
    let out = '';
    for (const c of s) { if (tw(out + c + '…', fs) > max) break; out += c; }
    return out + '…';
  };

  TCL.EDGE = {
    need: { name: '필요 조건', hint: 'A가 발동해야 B를 발동할 수 있음' },
    block: { name: '발동하면 잠김', hint: 'A가 발동하면 B의 "발동 전" 조건이 깨짐' },
    lock: { name: '잠금·파기', hint: 'A의 효과가 B를 잠그거나 파기함' },
    fire: { name: '연결 발동', hint: 'A의 효과가 B를 즉시 발동시킴' },
    var: { name: '변수 경유', hint: 'A가 바꾸는 변수를 B가 조건으로 봄' },
    attr: { name: 'NPC 속성 경유', hint: 'A가 (관계 전파 포함) 바꾸는 NPC 속성을 B가 조건으로 봄' },
  };

  TCL.keyLabel = function (p, k) {
    const [t, a, b] = k.split('|');
    if (t === 'v') return TCL.varName(p, a);
    return `${TCL.npcLabel(p, a)}의 ${TCL.attrName(p, b)}`;
  };

  /* ---------- 쓰기·읽기 계산 ---------- */
  TCL.deps = function (p) {
    const W = {}, R = {};
    const pr = p.propagation;
    const prOk = pr.enabled && TCL.findAttr(p, pr.attr);
    // 효과로 나중에 생길 수 있는 관계도 함께 고려
    const extraRels = [];
    p.triggers.forEach((t) => t.effs.forEach((e) => {
      if (e.type !== 'rel' || e.kind === 'none') return;
      const to = e.to === '@owner' ? t.npc : e.to;
      TCL.targets(p, e.npc, t.npc).forEach((from) => extraRels.push({ from, to, kind: e.kind, by: t.id }));
    }));

    p.triggers.forEach((t) => {
      const w = [], r = [];
      t.effs.forEach((e) => {
        if (e.type === 'var' && e.var) {
          const d = TCL.findVar(p, e.var);
          w.push({ k: 'v|' + e.var, text: e.op === 'add' ? sg(e.value) : '→ ' + TCL.fmtVal(d, e.value), sign: e.sign, via: 'eff' });
        }
        if (e.type === 'attr' && e.attr) {
          const d = TCL.findAttr(p, e.attr);
          TCL.targets(p, e.npc, t.npc).forEach((n) =>
            w.push({ k: `a|${n}|${e.attr}`, text: e.op === 'add' ? sg(e.value) : '→ ' + TCL.fmtVal(d, e.value), sign: e.sign, via: 'eff' }));
        }
      });
      if (t.npc && prOk) {
        const k = (n) => `a|${n}|${pr.attr}`;
        if (Number(pr.self)) w.push({ k: k(t.npc), text: sg(pr.self), sign: Number(pr.self) > 0 ? '+' : '-', via: 'prop' });
        p.npcs.forEach((n) => {
          if (n.id === t.npc) return;
          const base = (kind) => n.rels.some((x) => x.kind === kind && (x.to === t.npc || x.to === '*others'));
          const later = (kind) => extraRels.some((x) => x.from === n.id && x.kind === kind && (x.to === t.npc || x.to === '*others'));
          [['like', pr.like], ['dislike', pr.dislike]].forEach(([kind, val]) => {
            if (!Number(val)) return;
            if (base(kind)) w.push({ k: k(n.id), text: sg(val), sign: Number(val) > 0 ? '+' : '-', via: 'prop' });
            else if (later(kind)) w.push({ k: k(n.id), text: sg(val) + ' (관계가 바뀐 뒤)', sign: Number(val) > 0 ? '+' : '-', via: 'prop' });
          });
        });
      }
      const conds = t.conds.map((c) => ({ c, common: false })).concat(t.npc ? p.common.map((c) => ({ c, common: true })) : []);
      conds.forEach(({ c, common }) => {
        if (c.type === 'var' && c.var) r.push({ k: 'v|' + c.var, text: TCL.condText(p, c), common });
        if (c.type === 'attr' && c.attr)
          TCL.targets(p, c.npc, t.npc).forEach((n) =>
            r.push({ k: `a|${n}|${c.attr}`, text: TCL.condText(p, c).replace('소속 NPC', TCL.npcLabel(p, n)), common }));
      });
      W[t.id] = w;
      R[t.id] = r;
    });
    return { W, R };
  };

  /* ---------- 트리거 → 트리거 연결 ---------- */
  TCL.flowEdges = function (p) {
    const { W, R } = TCL.deps(p);
    const E = [];
    const add = (from, to, type, label) => {
      if (!from || !to || from === to || !TCL.findTrig(p, from) || !TCL.findTrig(p, to)) return;
      let e = E.find((x) => x.from === from && x.to === to && x.type === type);
      if (!e) { e = { from, to, type, labels: [] }; E.push(e); }
      if (label && !e.labels.includes(label)) e.labels.push(label);
    };
    p.triggers.forEach((b) => b.conds.forEach((c) => {
      if (c.type === 'fired') add(c.trigger, b.id, c.not ? 'block' : 'need', c.not ? '조건 "발동 전"이 깨짐' : '조건 "발동됨"');
    }));
    p.triggers.forEach((a) => a.effs.forEach((e) => {
      if (e.type === 'lock') add(a.id, e.trigger, 'lock', TCL.effText(p, e));
      if (e.type === 'fire') add(a.id, e.trigger, 'fire', TCL.effText(p, e));
    }));
    p.triggers.forEach((a) => W[a.id].forEach((w) => p.triggers.forEach((b) => {
      if (b.id === a.id) return;
      R[b.id].forEach((r) => {
        if (r.k === w.k) add(a.id, b.id, w.k[0] === 'v' ? 'var' : 'attr', `${TCL.keyLabel(p, w.k)} ${w.text}${w.via === 'prop' ? ' (관계 전파)' : ''}`);
      });
    })));
    return E;
  };

  /* ---------- 계층 배치: 원인은 왼쪽, 결과는 오른쪽 ---------- */
  /* edges: 그릴 연결 전체, rankEdges: 단계를 정할 때 쓰는 연결 */
  function layered(ids, edges, rankEdges) {
    rankEdges = rankEdges || edges;
    const out = {};
    ids.forEach((i) => (out[i] = []));
    rankEdges.forEach((e) => { if (out[e.from] && out[e.to]) out[e.from].push(e.to); });
    // 순환을 끊을 때 들어오는 연결이 적은(원인에 가까운) 트리거부터 탐색
    const indeg = {};
    ids.forEach((i) => (indeg[i] = 0));
    rankEdges.forEach((e) => { if (out[e.from] && out[e.to]) indeg[e.to]++; });
    const order = ids.slice().sort((a, b) => indeg[a] - indeg[b]);
    const state = {}, back = new Set();
    const dfs = (u) => {
      state[u] = 1;
      out[u].forEach((v) => { if (state[v] === 1) back.add(u + '>' + v); else if (!state[v]) dfs(v); });
      state[u] = 2;
    };
    order.forEach((i) => { if (!state[i]) dfs(i); });
    const fwd = rankEdges.filter((e) => out[e.from] && out[e.to] && !back.has(e.from + '>' + e.to));
    // 단계 = 시작점에서 가장 짧은 거리 (그림이 옆으로 길게 늘어지지 않게)
    const fin = {};
    ids.forEach((i) => (fin[i] = 0));
    fwd.forEach((e) => fin[e.to]++);
    const rank = {};
    let queue = ids.filter((i) => !fin[i]);
    queue.forEach((i) => (rank[i] = 0));
    while (queue.length) {
      const next = [];
      queue.forEach((u) => fwd.forEach((e) => {
        if (e.from === u && rank[e.to] === undefined) { rank[e.to] = rank[u] + 1; next.push(e.to); }
      }));
      queue = next;
    }
    ids.forEach((i) => { if (rank[i] === undefined) rank[i] = 0; });
    // 연결이 하나도 없는 트리거는 맨 오른쪽 열에 따로 모음
    const linked = new Set();
    edges.forEach((e) => { linked.add(e.from); linked.add(e.to); });
    const maxR = Math.max(0, ...ids.filter((i) => linked.has(i)).map((i) => rank[i]));
    const lonely = ids.filter((i) => !linked.has(i));
    lonely.forEach((i) => (rank[i] = linked.size ? maxR + 1 : 0));

    const L = [];
    ids.forEach((i) => (L[rank[i]] = L[rank[i]] || []).push(i));
    for (let i = 0; i < L.length; i++) L[i] = L[i] || [];
    const nb = {};
    ids.forEach((i) => (nb[i] = []));
    fwd.forEach((e) => { nb[e.from].push(e.to); nb[e.to].push(e.from); });
    for (let s = 0; s < 6; s++) {
      const idx = {};
      L.forEach((l) => l.forEach((id, j) => (idx[id] = j)));
      L.forEach((l, li) => {
        const bc = (x) => {
          const ns = nb[x].filter((y) => rank[y] !== li);
          return ns.length ? ns.reduce((t, y) => t + idx[y], 0) / ns.length : idx[x];
        };
        const val = {};
        l.forEach((x) => (val[x] = bc(x)));
        l.sort((a, b) => val[a] - val[b]);
      });
    }
    return { rank, L, back, lonely };
  }

  function markers(types) {
    return `<defs>${types.map((t) => `<marker id="m-${t}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="mk-${t}"/></marker>`).join('')}</defs>`;
  }

  /* ---------- ① 트리거 흐름 ---------- */
  function flow(p, opt) {
    const hide = opt.hide || [];
    const show = opt.edges || {};
    const trigs = p.triggers.filter((t) => !hide.includes(t.group || '그룹 없음'));
    const ids = trigs.map((t) => t.id);
    const all = TCL.flowEdges(p);
    const E = all.filter((e) => show[e.type] !== false && ids.includes(e.from) && ids.includes(e.to));
    if (!ids.length) return { svg: '', w: 0, h: 0, edges: E, empty: true };
    // 단계 계산에서는 "막는" 연결(잠금·차단)과, 조건 없는 트리거로 들어가는 연결을 뺌
    // → 조건 없이 언제든 할 수 있는 트리거는 항상 시작점에 놓임
    const noCond = new Set(trigs.filter((t) => !t.conds.length).map((t) => t.id));
    const RE = E.filter((e) => e.type !== 'lock' && e.type !== 'block' && !noCond.has(e.to));
    const { rank, L, lonely } = layered(ids, E, RE);

    const NW = 184, NH = 50, GX = 110, GY = 16, PAD = 28, TOP = 26;
    const maxN = Math.max(1, ...L.map((l) => l.length));
    const w = PAD * 2 + L.length * NW + (L.length - 1) * GX + 70;
    const h = TOP + PAD * 2 + maxN * (NH + GY) - GY;
    const pos = {};
    L.forEach((l, li) => {
      const off = ((maxN - l.length) * (NH + GY)) / 2;
      l.forEach((id, j) => (pos[id] = { x: PAD + li * (NW + GX), y: TOP + PAD + off + j * (NH + GY) }));
    });

    const sel = opt.sel && pos[opt.sel] ? opt.sel : null;
    const near = new Set(sel ? [sel] : []);
    if (sel) E.forEach((e) => { if (e.from === sel) near.add(e.to); if (e.to === sel) near.add(e.from); });

    // 열 제목
    const heads = L.map((l, li) => {
      if (!l.length) return '';
      const isLonely = lonely.length && l.every((id) => lonely.includes(id));
      const label = isLonely ? '연결 없음' : li === 0 ? '시작점' : `${li}단계 뒤`;
      return `<text class="colh" x="${PAD + li * (NW + GX)}" y="${PAD + 4}">${label}</text>`;
    }).join('');

    const paths = E.map((e) => {
      const a = pos[e.from], b = pos[e.to];
      let d;
      if (rank[e.to] > rank[e.from]) {
        const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x - 2, y2 = b.y + NH / 2, cx = (x2 - x1) / 2;
        d = `M${x1},${y1} C${x1 + cx},${y1} ${x2 - cx},${y2} ${x2},${y2}`;
      } else {
        // 뒤로 가거나 같은 열: 오른쪽으로 돌아 들어감
        const x1 = a.x + NW, y1 = a.y + NH / 2 + 6, x2 = b.x + NW + 2, y2 = b.y + NH / 2 - 6;
        const bend = 46 + Math.abs(y2 - y1) * 0.12 + Math.abs(rank[e.from] - rank[e.to]) * 20;
        d = `M${x1},${y1} C${x1 + bend},${y1} ${Math.max(x1, x2) + bend},${y2} ${x2},${y2}`;
      }
      const on = sel && (e.from === sel || e.to === sel);
      const cls = `edge e-${e.type}${sel ? (on ? ' hl' : ' fade') : ''}`;
      const title = `${TCL.trigName(p, e.from)} → ${TCL.trigName(p, e.to)} · ${TCL.EDGE[e.type].name}\n${e.labels.join('\n')}`;
      return `<path class="${cls}" d="${d}" marker-end="url(#m-${e.type})"><title>${esc(title)}</title></path>`;
    }).join('');

    const nodes = trigs.map((t) => {
      const q = pos[t.id];
      const sub = (t.npc ? TCL.npcLabel(p, t.npc) : t.group || '') + (t.mode === 'auto' ? ' · 자동' : '');
      const cls = `gn ${t.mode}${t.id === sel ? ' on' : ''}${sel && !near.has(t.id) ? ' fade' : ''}`;
      return `<g class="${cls}" data-act="gsel" data-id="${t.id}" transform="translate(${q.x},${q.y})" tabindex="0" role="button" aria-label="${esc(t.name)}">
        <rect width="${NW}" height="${NH}" rx="9"/>
        <text class="n1" x="12" y="21">${esc(cut(t.name, 14, NW - 22))}</text>
        <text class="n2" x="12" y="39">${esc(cut(sub, 12, NW - 22))}</text>
        <title>${esc(t.name)}</title></g>`;
    }).join('');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${Math.round(w * (opt.zoom || 1))}" height="${Math.round(h * (opt.zoom || 1))}" role="img" aria-label="트리거 흐름 구조도">
      ${markers(Object.keys(TCL.EDGE))}${heads}<g>${paths}</g><g>${nodes}</g></svg>`;
    return { svg, w, h, edges: E, all };
  }

  /* ---------- ② 관계 보기 ---------- */
  function rel(p, opt) {
    const npcs = p.npcs;
    if (!npcs.length) return { svg: '', empty: true };
    const usesPlayer = npcs.some((n) => n.rels.some((r) => r.to === '@player'));
    const w = 820, h = Math.max(460, 120 + npcs.length * 44);
    const cx = w / 2, cy = h / 2, rx = w / 2 - 120, ry = h / 2 - 60;
    const pos = {};
    npcs.forEach((n, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / npcs.length;
      const hw = (tw(n.name, 15) + 34) / 2;
      pos[n.id] = { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a), hw, hh: 24 };
    });
    if (usesPlayer) pos['@player'] = { x: cx, y: cy, hw: 46, hh: 22 };

    const sel = opt.sel && pos[opt.sel] ? opt.sel : null;
    const E = [];
    npcs.forEach((n) => n.rels.forEach((r) => {
      if (r.to === '*others') npcs.forEach((m) => { if (m.id !== n.id) E.push({ from: n.id, to: m.id, kind: r.kind, all: true }); });
      else if (pos[r.to]) E.push({ from: n.id, to: r.to, kind: r.kind });
    }));

    // 사각형 테두리까지 선을 줄임
    const edgePt = (c, ux, uy) => {
      const t = Math.min(c.hw / (Math.abs(ux) || 1e-6), c.hh / (Math.abs(uy) || 1e-6));
      return [c.x + ux * (t + 4), c.y + uy * (t + 4)];
    };
    const near = new Set(sel ? [sel] : []);
    if (sel) E.forEach((e) => { if (e.from === sel) near.add(e.to); if (e.to === sel) near.add(e.from); });

    const paths = E.map((e) => {
      const a = pos[e.from], b = pos[e.to];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len, off = 26;
      const mx = (a.x + b.x) / 2 + nx * off, my = (a.y + b.y) / 2 + ny * off;
      let ux = mx - a.x, uy = my - a.y, l1 = Math.hypot(ux, uy) || 1;
      const [x1, y1] = edgePt(a, ux / l1, uy / l1);
      ux = mx - b.x; uy = my - b.y; l1 = Math.hypot(ux, uy) || 1;
      const [x2, y2] = edgePt(b, ux / l1, uy / l1);
      const on = sel && (e.from === sel || e.to === sel);
      const cls = `edge e-${e.kind}${e.all ? ' e-all' : ''}${sel ? (on ? ' hl' : ' fade') : ''}`;
      const title = `${TCL.npcLabel(p, e.from)} → ${TCL.npcLabel(p, e.to)}: ${TCL.L.rel[e.kind]}${e.all ? ' (다른 모든 NPC)' : ''}`;
      return `<path class="${cls}" d="M${x1},${y1} Q${mx},${my} ${x2},${y2}" marker-end="url(#m-${e.kind})"><title>${esc(title)}</title></path>`;
    }).join('');

    const pa = TCL.findAttr(p, p.propagation.attr);
    const nodes = Object.entries(pos).map(([id, q]) => {
      if (id === '@player') {
        return `<g class="gn player${sel && !near.has(id) ? ' fade' : ''}" transform="translate(${q.x - q.hw},${q.y - q.hh})"><rect width="${q.hw * 2}" height="${q.hh * 2}" rx="${q.hh}"/><text class="n1" x="${q.hw}" y="${q.hh + 5}" text-anchor="middle">플레이어</text></g>`;
      }
      const n = TCL.findNpc(p, id);
      const fav = pa ? n.attrs[pa.id] : null;
      const sub = pa ? `${TCL.levelOf(pa, fav) || pa.name} ${fav}` : '';
      const cls = `gn npc${id === sel ? ' on' : ''}${sel && !near.has(id) ? ' fade' : ''}`;
      return `<g class="${cls}" data-act="gsel" data-id="${id}" transform="translate(${q.x - q.hw},${q.y - q.hh})" tabindex="0" role="button" aria-label="${esc(n.name)}">
        <rect width="${q.hw * 2}" height="${q.hh * 2}" rx="${q.hh}"/>
        <text class="n1" x="${q.hw}" y="${q.hh + 5}" text-anchor="middle">${esc(n.name)}</text>
        ${sub ? `<text class="n2" x="${q.hw}" y="${q.hh * 2 + 16}" text-anchor="middle">${esc(sub)}</text>` : ''}</g>`;
    }).join('');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${Math.round(w * (opt.zoom || 1))}" height="${Math.round(h * (opt.zoom || 1))}" role="img" aria-label="NPC 관계 구조도">
      ${markers(['like', 'dislike'])}<g>${paths}</g><g>${nodes}</g></svg>`;
    return { svg, w, h, edges: E };
  }

  /* ---------- ③ 변수 영향 보기 ---------- */
  TCL.valueKeys = function (p) {
    const { W, R } = TCL.deps(p);
    const used = new Set();
    Object.values(W).concat(Object.values(R)).forEach((l) => l.forEach((x) => used.add(x.k)));
    const vars = p.vars.map((v) => 'v|' + v.id);
    const attrs = [...used].filter((k) => k[0] === 'a').sort((a, b) => TCL.keyLabel(p, a).localeCompare(TCL.keyLabel(p, b), 'ko'));
    return { vars, attrs, W, R };
  };

  function vars(p, opt) {
    const key = opt.key;
    if (!key) return { svg: '', empty: true };
    const { W, R } = TCL.deps(p);
    const merge = (list) => {
      const m = {};
      list.forEach(({ t, text, sign }) => {
        m[t.id] = m[t.id] || { t, texts: [], sign };
        if (!m[t.id].texts.includes(text)) m[t.id].texts.push(text);
      });
      return Object.values(m);
    };
    const writers = merge(p.triggers.flatMap((t) => W[t.id].filter((x) => x.k === key).map((x) => ({ t, text: x.text + (x.via === 'prop' ? ' · 관계 전파' : ''), sign: x.sign }))));
    const readers = merge(p.triggers.flatMap((t) => R[t.id].filter((x) => x.k === key).map((x) => ({ t, text: x.text + (x.common ? ' · 공통 조건' : '') }))));

    const NW = 230, NH = 54, GY = 14, PAD = 28, CW = 200, GAP = 120;
    const rows = Math.max(1, writers.length, readers.length);
    const h = PAD * 2 + 28 + rows * (NH + GY) - GY;
    const w = PAD * 2 + NW * 2 + CW + GAP * 2;
    const cX = PAD + NW + GAP, cY = PAD + 28 + (rows * (NH + GY) - GY) / 2 - 30;
    const col = (list) => {
      const off = ((rows - list.length) * (NH + GY)) / 2;
      return list.map((x, i) => ({ ...x, y: PAD + 28 + off + i * (NH + GY) }));
    };
    const Wl = col(writers), Rl = col(readers);
    const sel = opt.sel;
    const node = (x, X) => {
      const sub = x.texts.join(', ');
      return `<g class="gn ${x.t.mode}${x.t.id === sel ? ' on' : ''}" data-act="gsel" data-id="${x.t.id}" transform="translate(${X},${x.y})" tabindex="0" role="button" aria-label="${esc(x.t.name)}">
        <rect width="${NW}" height="${NH}" rx="9"/>
        <text class="n1" x="12" y="22">${esc(cut(x.t.name, 14, NW - 22))}</text>
        <text class="n2" x="12" y="41">${esc(cut(sub, 12, NW - 22))}</text><title>${esc(x.t.name + '\n' + sub)}</title></g>`;
    };
    const edges = Wl.map((x) => {
      const x1 = PAD + NW, y1 = x.y + NH / 2, x2 = cX - 2, y2 = cY + 30, c = GAP / 2;
      const cls = x.sign === '+' ? 'e-need' : x.sign === '-' ? 'e-lock' : 'e-fire';
      return `<path class="edge ${cls}" d="M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}" marker-end="url(#m-${cls.slice(2)})"/>`;
    }).concat(Rl.map((x) => {
      const x1 = cX + CW, y1 = cY + 30, x2 = cX + CW + GAP - 2, y2 = x.y + NH / 2, c = GAP / 2;
      return `<path class="edge e-var" d="M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}" marker-end="url(#m-var)"/>`;
    })).join('');

    const [kt, ka] = key.split('|');
    const def = kt === 'v' ? TCL.findVar(p, ka) : null;
    const cSub = def ? `${TCL.L.scope[def.scope]} · 시작값 ${TCL.fmtVal(def, def.init)}` : 'NPC 속성';
    const center = `<g class="gn var" transform="translate(${cX},${cY})"><rect width="${CW}" height="60" rx="30"/>
      <text class="n1" x="${CW / 2}" y="27" text-anchor="middle">${esc(cut(TCL.keyLabel(p, key), 14, CW - 24))}</text>
      <text class="n2" x="${CW / 2}" y="45" text-anchor="middle">${esc(cSub)}</text></g>`;
    const heads = `<text class="colh" x="${PAD}" y="${PAD + 6}">바꾸는 트리거 ${writers.length}</text><text class="colh" x="${cX + CW + GAP}" y="${PAD + 6}">조건으로 보는 트리거 ${readers.length}</text>`;
    const empty = (X, txt) => `<text class="n2" x="${X}" y="${cY + 34}">${txt}</text>`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${Math.round(w * (opt.zoom || 1))}" height="${Math.round(h * (opt.zoom || 1))}" role="img" aria-label="변수 영향 구조도">
      ${markers(['need', 'lock', 'fire', 'var'])}${heads}<g>${edges}</g>${center}
      ${Wl.map((x) => node(x, PAD)).join('') || empty(PAD, '바꾸는 트리거 없음')}
      ${Rl.map((x) => node(x, cX + CW + GAP)).join('') || empty(cX + CW + GAP, '조건으로 보는 트리거 없음')}</svg>`;
    return { svg, w, h, writers, readers };
  }

  TCL.graph = { flow, rel, vars };
})();
