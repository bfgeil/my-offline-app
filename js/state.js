// ================================================================
// アプリ共有状態
// ================================================================

export const state = {
  tasks: [],
  doneTasks: [],
  masters: [],
  settings: { sortKey: 'deadline', manualOrder: [], templates: [] },
  currentTab: 'task',
  quickFilter: '', // '' | 'overdue' | 'today' | 'soon' | 'upcoming'
  editingId: null,
  editingMasterIdx: null,
  calYear: null,
  calMonth: null,
  selectedCalDate: null,
  // 一括選択モード
  bulkMode: false,
  selectedTaskIds: new Set(),
  // 折りたたみ状態
  upcomingExpanded: false,
  statsExpanded: false,
  // タスクモーダル内の一時サブタスクリスト
  modalSubtasks: [],
};

// 全画面再描画フック（app.js で登録）
let renderAllFn = () => {};

export function setRenderAll(fn) {
  renderAllFn = fn;
}

export function triggerRenderAll() {
  renderAllFn();
}
