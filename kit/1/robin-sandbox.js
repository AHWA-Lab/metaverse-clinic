// 미리보기 전용 가짜 RobinApp (로빈 안에서는 진짜 파일이 불려요)
window.RobinApp = window.RobinApp || {
  store: { _d: {}, get(k) { return this._d[k]; }, set(k, v) { this._d[k] = v; } },
  toast(t) { console.log('[toast]', t); },
};
