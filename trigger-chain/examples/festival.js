/* examples/festival.js
 * 기본 예시: 마을 축제 준비
 * 처음 보는 사람도 1분 안에 이해할 수 있게 작게 만든 예시.
 * NPC 4명, 트리거 9개, 변수 5개로 모든 기능(조건, 효과, 관계 전파, 잠금, 자동 발동)을 보여 줍니다.
 *
 * 핵심 연쇄: 도적과 뒷거래하면 돈은 생기지만
 *   → 도적을 싫어하는 대장장이·경비대장의 호감도가 '혐오'로 떨어지고
 *   → 다리 수리 의뢰와 도적 소탕이 막히고
 *   → 평판이 0이 되어 약초상이 마을을 떠나
 *   → 축제를 열 수 없게 됩니다.
 */
(function () {
  const X = (window.TCL_EXAMPLES = window.TCL_EXAMPLES || {});
  const V = (id, name, scope, type, init, more) => Object.assign({ id, name, scope, type, init, min: null, max: null, options: [], good: '', memo: '' }, more || {});
  const cv = (v, op, value) => ({ type: 'var', var: v, op, value });
  const ca = (npc, attr, op, value) => ({ type: 'attr', npc, attr, op, value });
  const cf = (t, not) => ({ type: 'fired', trigger: t, not: !!not });
  const ev = (sign, v, value, text, op) => ({ type: 'var', sign, var: v, op: op || 'set', value, text: text || '' });
  const ea = (sign, npc, attr, value, text, op) => ({ type: 'attr', sign, npc, attr, op: op || 'set', value, text: text || '' });
  const el = (sign, t, text) => ({ type: 'lock', sign, trigger: t, text: text || '' });
  const T = (id, name, group, npc, mode, conds, effs, more) =>
    Object.assign({ id, name, group, npc: npc || '', mode, repeat: false, condMode: 'all', conds, effs, memo: '' }, more || {});

  X.festival = {
    format: 'trigger-chain',
    version: 1,
    meta: {
      name: '마을 축제 준비 (예시)',
      desc: '플레이어가 작은 마을의 축제를 준비하는 짧은 RPG 퀘스트 예시. 도적과 뒷거래하면 당장 돈은 생기지만, 주민들의 호감도가 연쇄적으로 떨어져 축제를 열 수 없게 됩니다.',
    },
    vars: [
      V('gold', '금화', 'player', 'number', 10, { min: 0, good: 'up' }),
      V('ready', '축제 준비도', 'world', 'number', 0, { min: 0, max: 3, good: 'up', memo: '3이 되면 축제가 열림' }),
      V('rep', '마을 평판', 'world', 'number', 2, { min: 0, max: 5, good: 'up', memo: '0이 되면 주민 불만' }),
      V('bridge', '다리 수리됨', 'world', 'bool', false, { good: 'up' }),
      V('festival', '축제 개최', 'world', 'bool', false, { good: 'up' }),
    ],
    attrs: [
      {
        id: 'favor', name: '호감도', type: 'number', min: -3, max: 3, init: 0, good: 'up',
        levels: [{ max: -2, label: '혐오' }, { max: 1, label: '중립' }, { max: 3, label: '호감' }],
      },
      { id: 'here', name: '마을에 있음', type: 'bool', min: null, max: null, init: true, good: 'up', levels: [] },
    ],
    propagation: { enabled: true, attr: 'favor', self: 2, like: 1, dislike: -2 },
    common: [ca('@owner', 'here', '==', true)],
    npcs: [
      { id: 'smith', name: '대장장이', memo: '다리를 고칠 수 있는 유일한 사람. 경비대장과 친하고 도적을 싫어함.', attrs: {}, rels: [{ to: 'guard', kind: 'like' }, { to: 'thief', kind: 'dislike' }] },
      { id: 'herb', name: '약초상', memo: '다리 건너 숲에서 축제 음식 재료를 구해 옴. 대장장이를 좋아함.', attrs: {}, rels: [{ to: 'smith', kind: 'like' }] },
      { id: 'guard', name: '경비대장', memo: '마을의 치안 담당. 도적을 싫어함.', attrs: {}, rels: [{ to: 'thief', kind: 'dislike' }] },
      { id: 'thief', name: '도적', memo: '돈을 쉽게 벌게 해 주지만 마을 사람들의 미움을 받음. 경비대장을 싫어함.', attrs: {}, rels: [{ to: 'guard', kind: 'dislike' }] },
    ],
    triggers: [
      /* ---- 퀘스트 ---- */
      T('bridgeQ', '다리 수리 의뢰', '퀘스트', 'smith', 'choice',
        [cv('gold', '>=', 5), ca('@owner', 'favor', 'in', ['중립', '호감'])],
        [ev('-', 'gold', -5, '수리비 금화 5', 'add'), ev('+', 'bridge', true, '다리 수리 완료'), ev('+', 'ready', 1, '', 'add')]),
      T('herbQ', '축제 음식 재료', '퀘스트', 'herb', 'choice',
        [cv('bridge', '==', true)],
        [ev('+', 'ready', 1, '', 'add'), ev('+', 'rep', 1, '', 'add')],
        { memo: '다리를 건너야 숲에 갈 수 있음' }),
      T('thiefQ', '도적 소탕', '퀘스트', 'guard', 'choice',
        [ca('@owner', 'favor', 'in', ['중립', '호감'])],
        [ea('+', 'thief', 'here', false, '도적이 마을을 떠남'), ev('+', 'rep', 1, '', 'add'), el('?', 'deal', '도적 뒷거래 영구 잠금')]),
      T('guardQ', '축제 경비', '퀘스트', 'guard', 'choice',
        [cv('ready', '>=', 2), cf('thiefQ')],
        [ev('+', 'ready', 1, '', 'add')]),
      T('deal', '도적 뒷거래', '퀘스트', 'thief', 'choice', [],
        [ev('+', 'gold', 10, '금화 10', 'add'), ev('-', 'rep', -2, '', 'add')],
        { memo: '당장은 이득이지만 주민들의 호감도가 떨어짐' }),

      /* ---- 플레이어 행동 ---- */
      T('work', '마을 일 돕기', '행동', '', 'choice', [], [ev('+', 'gold', 2, '', 'add')], { repeat: true }),
      T('gift', '대장장이에게 선물', '행동', '', 'choice', [cv('gold', '>=', 2)],
        [ev('-', 'gold', -2, '', 'add'), ea('+', 'smith', 'favor', 1, '', 'add')], { repeat: true, memo: '떨어진 호감도를 되돌리는 방법' }),

      /* ---- 자동 규칙 ---- */
      T('angry', '주민 불만', '규칙', '', 'auto', [cv('rep', '<=', 0)],
        [ea('-', 'herb', 'here', false, '약초상이 마을을 떠남'), ev('?', 'rep', 1, '평판 1로 회복')]),
      T('open', '축제 개최', '규칙', '', 'auto', [cv('ready', '>=', 3)],
        [ev('+', 'festival', true), ev('+', 'rep', 2, '', 'add')]),
    ],
  };
})();
