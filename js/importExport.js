// ================================================================
// インポート / エクスポート（スキーマバリデーション＆サニタイズ付き）
// ================================================================

import {
  todayStr,
  yesterdayStr,
  migrateDaysDeadline,
  isRepeat,
  calcNext,
  ensureMasterIds,
  validateImportData,
} from './utils.js';
import { closeModal, showToast, showConfirm } from './ui.js';
import { scheduleSave } from './storage.js';
import { state, triggerRenderAll } from './state.js';

export function buildExportPayload() {
  const data = { _at: new Date().toISOString(), _v: '6.0' };
  if (document.getElementById('chkTasks').checked) {
    data.tasks = state.tasks.map((t) => {
      const c = { ...t };
      delete c._nextDeadline;
      return c;
    });
  }
  if (document.getElementById('chkDone').checked) data.done = state.doneTasks;
  if (document.getElementById('chkMasters').checked) data.masters = state.masters;
  if (document.getElementById('chkSettings').checked) data.settings = state.settings;
  return JSON.stringify(data, null, 2);
}

export function doExport() {
  document.getElementById('exportBox').value = buildExportPayload();
  document.getElementById('exportSection').style.display = 'block';
  document.getElementById('importSection').style.display = 'none';
}

export function downloadExportFile() {
  const json = document.getElementById('exportBox').value || buildExportPayload();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `game-tasks-${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('JSONファイルを保存しました', { type: 'success', duration: 2200 });
}

export async function copyExport() {
  const box = document.getElementById('exportBox');
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(box.value);
    } else {
      box.select();
      document.execCommand('copy');
    }
    showToast('クリップボードにコピーしました', { type: 'success', duration: 2200 });
  } catch {
    showToast('コピーに失敗しました', { type: 'danger' });
  }
}

export async function doImport() {
  const text = document.getElementById('importBox').value.trim();
  if (!text) {
    showToast('インポートするJSONを貼り付けてください', { type: 'warning' });
    return;
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    showToast('JSONの形式が正しくありません', { type: 'danger' });
    return;
  }

  const { valid, errors, sanitized } = validateImportData(raw);
  if (!valid) {
    showToast(`インポートデータが不正です: ${errors[0]}`, { type: 'danger', duration: 4500 });
    return;
  }

  const mode = document.getElementById('importMode').value;
  const ct = document.getElementById('chkTasks').checked;
  const cd = document.getElementById('chkDone').checked;
  const cm = document.getElementById('chkMasters').checked;
  const cs = document.getElementById('chkSettings').checked;

  if (mode === 'overwrite') {
    const ok = await showConfirm({
      title: 'データを上書き',
      message: '現在の選択項目データをインポート内容で上書きします。よろしいですか？',
      confirmText: '上書きする',
      danger: true,
    });
    if (!ok) return;
    if (ct && sanitized.tasks) state.tasks = sanitized.tasks;
    if (cd && sanitized.done) state.doneTasks = sanitized.done;
    if (cm && sanitized.masters) state.masters = sanitized.masters;
    if (cs && sanitized.settings) state.settings = sanitized.settings;
  } else {
    if (ct && sanitized.tasks) {
      const existing = new Set(state.tasks.map((t) => t.id));
      sanitized.tasks.forEach((t) => {
        if (!existing.has(t.id)) state.tasks.push(t);
      });
    }
    if (cd && sanitized.done) {
      const existing = new Set(state.doneTasks.map((c) => c.id));
      sanitized.done.forEach((c) => {
        if (!existing.has(c.id)) state.doneTasks.push(c);
      });
    }
    if (cm && sanitized.masters) {
      sanitized.masters.forEach((entry) => {
        if (
          !state.masters.find(
            (x) => (entry.id && x.id === entry.id) || x.name === entry.name
          )
        ) {
          state.masters.push(entry);
        }
      });
    }
    if (cs && sanitized.settings) {
      state.settings = {
        ...state.settings,
        ...sanitized.settings,
        templates: [
          ...(state.settings.templates || []),
          ...(sanitized.settings.templates || []).filter(
            (tpl) => !(state.settings.templates || []).some((x) => x.id === tpl.id)
          ),
        ],
      };
    }
  }

  if (!Array.isArray(state.settings.manualOrder)) state.settings.manualOrder = [];
  if (!Array.isArray(state.settings.templates)) state.settings.templates = [];

  ensureMasterIds(state.masters, state.tasks, state.doneTasks);

  const y = yesterdayStr();
  state.tasks.forEach((t) => {
    migrateDaysDeadline(t);
    if (isRepeat(t)) {
      const base = t._completedUntil || y;
      t._nextDeadline = t.carryOver && t.carryOverDeadline ? t.carryOverDeadline : calcNext(t, base);
    }
    if (!state.settings.manualOrder.includes(t.id)) state.settings.manualOrder.push(t.id);
  });

  scheduleSave();
  triggerRenderAll();
  closeModal('ieModal');
  showToast('インポートが完了しました', { type: 'success' });
}
