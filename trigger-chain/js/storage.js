/* storage.js
 * 브라우저 자동 저장, JSON 파일 내보내기·불러오기
 */
(function () {
  const TCL = window.TCL;
  const KEY = 'trigger-chain-project-v1';

  TCL.store = {
    load() {
      try {
        const t = localStorage.getItem(KEY);
        return t ? JSON.parse(t) : null;
      } catch (e) {
        return null;
      }
    },
    save(p) {
      try {
        localStorage.setItem(KEY, JSON.stringify(p));
      } catch (e) {
        /* 저장 공간이 없거나 막힌 경우: 조용히 넘어감 */
      }
    },
    download(p) {
      const name = (p.meta.name || 'project').replace(/[\\/:*?"<>|]/g, '_') + '.json';
      const blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    },
    readFile(file) {
      return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => {
          try {
            const p = JSON.parse(r.result);
            if (!p || typeof p !== 'object' || !Array.isArray(p.triggers)) throw new Error('트리거 체인 프로젝트 파일이 아니에요.');
            resolve(p);
          } catch (e) {
            reject(e);
          }
        };
        r.onerror = () => reject(new Error('파일을 읽지 못했어요.'));
        r.readAsText(file);
      });
    },
  };
})();
