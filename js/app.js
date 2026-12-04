// ================================================================
// ゲームタスク管理 — メインエントリーポイント
// ================================================================

import {
  todayStr,
  yesterdayStr,
  migrateDaysDeadline,
  ensureMasterIds,
  isRepeat,
  calcNext,
} from './utils.js';

import {
  initTheme,
  cycleTheme,
  showToast,
  openModal,
  closeModal,
  initModalBackdrops,
  showConfirm,
} from './ui.js';

import {
  isNotificationSupported,
  getNotificationPermission,
  getReminderSettings,
  saveReminderSettings,
  requestNotificationPermission,
  sendTestNotification,
  checkTaskReminders,
} from './notifications.js';

import {
  initStorage,
  signInWithGoogle,
  signOutUser,
  enterLocalMode,
  isInLocalMode,
  getCurrentUser,
  makeSyncSnapshot,
  scheduleSave,
  writeToFirebase,
} from './storage.js';

import { state, setRenderAll } from './state.js';

import {
  checkAutoDelAndReset,
  renderTasks,
  renderDone,
  setModalDlMode,
  setModalRepeatType,
  syncOnceFromDate,
  syncOnceFromOffset,
  toggleOptionalPanel,
  updateOptionalChipStates,
  openTaskModal,
  saveTask,
  deleteTask,
  completeTask,
  uncomplete,
  deleteDone,
  moveTask,
  skipRepeatTask,
  duplicateTask,
  toggleSubtask,
  addModalSubtask,
  removeModalSubtask,
  applyTemplate,
  saveCurrentAsTemplate,
  deleteSelectedTemplate,
  toggleBulkMode,
  toggleSelectTask,
  toggleSelectAllVisible,
  bulkCompleteSelected,
  bulkDeleteSelected,
  completeTodayTasks,
  toggleStatsPanel,
} from './tasks.js';

import { renderCalendar, renderCalDayDetail } from './calendar.js';

import {
  renderMasterList,
  moveMaster,
  toggleArchiveMaster,
  openMasterEditModal,
  saveMaster,
  deleteMaster,
  confirmDeleteMasterWithMigration,
  rebuildTitleFilter,
} from './masters.js';

import { doExport, downloadExportFile, copyExport, doImport } from './importExport.js';

// ================================================================
// 同期ステータス・認証UI
// ================================================================
function setSyncStatus(syncState) {
  const el = document.getElementById('syncStatus');
  if (!el) return;
  const map = {
    ok: { cls: 'sync-ok', text: '同期済み' },
    pending: { cls: 'sync-pending', text: '同期中...' },
    local: { cls: 'sync-local', text: 'ローカル保存' },
    offline: { cls: 'sync-offline', text: 'オフライン' },
  };
  const info = map[syncState] || map.offline;
  el.className = `sync-pill ${info.cls}`;
  el.innerHTML = `<span class="sync-dot"></span><span class="sync-text">${info.text}</span>`;
}

function updateAuthUI({ user, localMode }) {
  const loginPage = document.getElementById('loginPage');
  const appRoot = document.getElementById('appRoot');
  const tabsWrap = document.getElementById('tabsWrap');
  const authBtn = document.getElementById('authActionBtn');
  const fabBtn = document.getElementById('fabAddBtn');

  const active = Boolean(user || localMode);
  loginPage.style.display = active ? 'none' : 'flex';
  appRoot.style.display = active ? 'block' : 'none';
  tabsWrap.style.display = active ? 'block' : 'none';
  if (fabBtn) fabBtn.style.display = active ? 'inline-flex' : 'none';

  if (user) {
    authBtn.textContent = '🚪';
    authBtn.title = `ログアウト（${user.email || user.displayName || 'Google'}）`;
  } else if (localMode) {
    authBtn.textContent = '☁️';
    authBtn.title = 'Googleでログインしてクラウド同期';
  } else {
    authBtn.textContent = '🔑';
    authBtn.title = 'ログイン';
  }
}

// ================================================================
// 通知設定モーダル
// ================================================================
function updateNotifIndicator() {
  const cfg = getReminderSettings();
  const active = cfg.enabled && getNotificationPermission() === 'granted';
  const dot = document.getElementById('notifActiveDot');
  if (dot) dot.style.display = active ? 'block' : 'none';
}

function openNotifModal() {
  const cfg = getReminderSettings();
  const perm = getNotificationPermission();
  const toggle = document.getElementById('notifEnabledToggle');
  const leadSel = document.getElementById('notifLeadHours');
  const statusEl = document.getElementById('notifPermStatus');

  toggle.checked = cfg.enabled && perm === 'granted';
  leadSel.value = String(cfg.leadHours || 3);

  const permLabels = {
    granted: '許可済み（通知を受け取れます）',
    denied: 'ブロック中（ブラウザのサイト設定から許可してください）',
    default: '未設定（ONにすると許可ダイアログが表示されます）',
    unsupported: 'このブラウザは通知APIに対応していません',
  };
  statusEl.textContent = permLabels[perm] || '';
  openModal('notifModal');
}

// ================================================================
// タブ切替・全体描画
// ================================================================
function switchTab(tab) {
  state.currentTab = tab;
  document.querySelectorAll('.tab').forEach((el) => {
    el.classList.toggle('active', el.dataset.tab === tab);
  });
  document.getElementById('page-task').classList.toggle('show', tab === 'task');
  document.getElementById('page-cal').classList.toggle('show', tab === 'cal');
  document.getElementById('page-done').classList.toggle('show', tab === 'done');

  const fabBtn = document.getElementById('fabAddBtn');
  if (fabBtn && document.getElementById('appRoot').style.display !== 'none') {
    fabBtn.style.display = tab === 'done' ? 'none' : 'inline-flex';
  }

  if (tab === 'cal') renderCalendar();
  if (tab === 'done') renderDone();
}

function renderAll() {
  document.getElementById('fSort').value = state.settings.sortKey || 'deadline';
  rebuildTitleFilter();
  renderTasks();
  if (state.currentTab === 'done') renderDone();
  if (state.currentTab === 'cal') renderCalendar();
}

setRenderAll(renderAll);

// ================================================================
// Service Worker 登録（ユーザー操作による SKIP_WAITING 制御）
// ================================================================
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        const promptUpdate = (worker) => {
          if (!worker) return;
          showToast('新しいバージョンが利用可能です', {
            actionLabel: '更新',
            onAction: () => {
              worker.postMessage({ type: 'SKIP_WAITING' });
            },
            duration: 12000,
          });
        };

        if (reg.waiting && navigator.serviceWorker.controller) {
          promptUpdate(reg.waiting);
        }

        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              promptUpdate(newWorker);
            }
          });
        });
      })
      .catch((err) => console.warn('SW registration failed:', err));
  });
}

// ================================================================
// キーボードショートカット
// ================================================================
function bindKeyboardShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // アプリ未表示 or モーダル展開中は無効
    if (document.getElementById('appRoot').style.display === 'none') return;
    if (document.querySelector('.overlay.show')) return;

    const tag = (e.target && e.target.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || (e.target && e.target.isContentEditable)) {
      return;
    }

    if (e.key === '/') {
      e.preventDefault();
      if (state.currentTab !== 'task') switchTab('task');
      const search = document.getElementById('fText');
      if (search) search.focus();
    } else if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      openTaskModal(null, state.currentTab === 'cal' ? state.selectedCalDate : null);
    } else if (e.key === '1') {
      switchTab('task');
    } else if (e.key === '2') {
      switchTab('cal');
    } else if (e.key === '3') {
      switchTab('done');
    } else if (e.key === '?') {
      showToast('ショートカット: [/] 検索 ・ [N] 新規追加 ・ [1/2/3] タブ切替', {
        duration: 4500,
      });
    }
  });
}

// ================================================================
// イベントバインディング＆起動
// ================================================================
function bindEvents() {
  // Header actions
  document.getElementById('themeToggleBtn').addEventListener('click', cycleTheme);
  document.getElementById('notifBtn').addEventListener('click', openNotifModal);
  document.getElementById('masterBtn').addEventListener('click', () => {
    renderMasterList();
    openModal('masterModal');
  });
  document.getElementById('ieBtn').addEventListener('click', () => {
    document.getElementById('exportSection').style.display = 'none';
    document.getElementById('importSection').style.display = 'none';
    document.getElementById('importBox').value = '';
    openModal('ieModal');
  });
  document.getElementById('authActionBtn').addEventListener('click', async () => {
    if (getCurrentUser()) {
      const ok = await showConfirm({
        title: 'ログアウト',
        message: 'ログアウトしますか？',
        confirmText: 'ログアウト',
      });
      if (ok) {
        await signOutUser();
        showToast('ログアウトしました', { duration: 2200 });
      }
    } else if (isInLocalMode()) {
      try {
        await signInWithGoogle();
        showToast('Googleアカウントでログインしました', { type: 'success' });
      } catch (e) {
        showToast(`ログインに失敗しました: ${e.message}`, { type: 'danger' });
      }
    } else {
      try {
        await signInWithGoogle();
      } catch (e) {
        showToast(`ログインに失敗しました: ${e.message}`, { type: 'danger' });
      }
    }
  });

  // Login screen
  document.getElementById('googleSignInBtn').addEventListener('click', async () => {
    try {
      await signInWithGoogle();
    } catch (e) {
      showToast(`ログインに失敗しました: ${e.message}`, { type: 'danger' });
    }
  });
  document.getElementById('localModeBtn').addEventListener('click', () => {
    enterLocalMode();
    showToast('オフライン（ローカル保存）モードで開始しました', { type: 'success' });
  });

  // Tabs
  document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Summary quick filters & stats toggle
  document.querySelectorAll('.stat-pill[data-qfilter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.dataset.qfilter;
      state.quickFilter = state.quickFilter === q ? '' : q;
      renderTasks();
    });
  });
  document.getElementById('streakBadge').addEventListener('click', toggleStatsPanel);

  // Task add, FAB & bulk actions
  document.getElementById('addTaskBtn').addEventListener('click', () => openTaskModal(null));
  document.getElementById('fabAddBtn').addEventListener('click', () => {
    openTaskModal(null, state.currentTab === 'cal' ? state.selectedCalDate : null);
  });
  document.getElementById('completeTodayBtn').addEventListener('click', completeTodayTasks);
  document.getElementById('bulkToggleBtn').addEventListener('click', toggleBulkMode);
  document.getElementById('bulkSelectAllBtn').addEventListener('click', toggleSelectAllVisible);
  document.getElementById('bulkCompleteBtn').addEventListener('click', bulkCompleteSelected);
  document.getElementById('bulkDeleteBtn').addEventListener('click', bulkDeleteSelected);

  // Task filters
  document.getElementById('fText').addEventListener('input', renderTasks);
  document.getElementById('fTextClear').addEventListener('click', () => {
    document.getElementById('fText').value = '';
    renderTasks();
  });
  document.getElementById('fTitle').addEventListener('change', renderTasks);
  document.getElementById('fRepeat').addEventListener('change', renderTasks);
  document.getElementById('fSort').addEventListener('change', () => {
    state.settings.sortKey = document.getElementById('fSort').value;
    scheduleSave();
    renderTasks();
  });
  document.getElementById('filterResetBtn').addEventListener('click', () => {
    document.getElementById('fText').value = '';
    document.getElementById('fTitle').value = '';
    document.getElementById('fRepeat').value = '';
    state.quickFilter = '';
    renderTasks();
  });

  // Done filters
  document.getElementById('fDoneText').addEventListener('input', renderDone);
  document.getElementById('fDoneTextClear').addEventListener('click', () => {
    document.getElementById('fDoneText').value = '';
    renderDone();
  });
  document.getElementById('fDoneSort').addEventListener('change', renderDone);

  // Delegated card actions (Task list, Done list, Calendar detail)
  const handleCardClick = (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;
    if (action === 'complete') completeTask(id);
    else if (action === 'skip') skipRepeatTask(id);
    else if (action === 'edit') openTaskModal(id);
    else if (action === 'duplicate') duplicateTask(id);
    else if (action === 'delete') deleteTask(id);
    else if (action === 'move-up') moveTask(id, -1);
    else if (action === 'move-down') moveTask(id, 1);
    else if (action === 'uncomplete') uncomplete(id);
    else if (action === 'delete-done') deleteDone(id);
    else if (action === 'toggle-upcoming') {
      state.upcomingExpanded = !state.upcomingExpanded;
      renderTasks();
    }
  };

  const handleCardChange = (e) => {
    const input = e.target.closest('input[data-action]');
    if (!input) return;
    const action = input.dataset.action;
    if (action === 'toggle-subtask') {
      toggleSubtask(input.dataset.id, input.dataset.subId);
    } else if (action === 'toggle-select') {
      toggleSelectTask(input.dataset.id);
    }
  };

  ['taskList', 'doneList', 'calDetailBody'].forEach((containerId) => {
    const el = document.getElementById(containerId);
    el.addEventListener('click', handleCardClick);
    el.addEventListener('change', handleCardChange);
  });

  // Calendar navigation & cell selection
  document.getElementById('calPrevBtn').addEventListener('click', () => {
    state.calMonth--;
    if (state.calMonth < 0) {
      state.calMonth = 11;
      state.calYear--;
    }
    state.selectedCalDate = null;
    document.getElementById('calDetail').style.display = 'none';
    renderCalendar();
  });
  document.getElementById('calNextBtn').addEventListener('click', () => {
    state.calMonth++;
    if (state.calMonth > 11) {
      state.calMonth = 0;
      state.calYear++;
    }
    state.selectedCalDate = null;
    document.getElementById('calDetail').style.display = 'none';
    renderCalendar();
  });
  document.getElementById('calTodayBtn').addEventListener('click', () => {
    const now = new Date();
    state.calYear = now.getFullYear();
    state.calMonth = now.getMonth();
    state.selectedCalDate = todayStr(now);
    renderCalendar();
    renderCalDayDetail(state.selectedCalDate, true);
  });
  document.getElementById('calGrid').addEventListener('click', (e) => {
    const cell = e.target.closest('.cal-cell[data-cal-date]');
    if (!cell) return;
    const ds = cell.dataset.calDate;
    state.selectedCalDate = ds;
    document.querySelectorAll('.cal-cell.selected').forEach((el) => el.classList.remove('selected'));
    cell.classList.add('selected');
    renderCalDayDetail(ds, true);
  });
  document.getElementById('calAddTaskBtn').addEventListener('click', () => {
    openTaskModal(null, state.selectedCalDate || todayStr());
  });

  // Task Modal (deadline mode, repeat type, dual sync, optional chips, subtasks, templates)
  document.getElementById('dlModeSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-dl-mode]');
    if (btn) setModalDlMode(btn.dataset.dlMode);
  });
  document.getElementById('repeatTypePills').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-repeat-type]');
    if (btn) setModalRepeatType(btn.dataset.repeatType);
  });
  document.getElementById('dl_date').addEventListener('input', syncOnceFromDate);
  document.getElementById('dl_time').addEventListener('input', syncOnceFromDate);
  document.getElementById('dl_days').addEventListener('input', syncOnceFromOffset);
  document.getElementById('dl_hours').addEventListener('input', syncOnceFromOffset);
  document.getElementById('optChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-opt-toggle]');
    if (btn) toggleOptionalPanel(btn.dataset.optToggle);
  });
  document.getElementById('inMemo').addEventListener('input', updateOptionalChipStates);
  document.getElementById('inStartDate').addEventListener('input', updateOptionalChipStates);
  document.getElementById('inStartTime').addEventListener('input', updateOptionalChipStates);
  document.getElementById('saveTaskBtn').addEventListener('click', saveTask);
  document.getElementById('addSubtaskBtn').addEventListener('click', addModalSubtask);
  document.getElementById('inNewSubtask').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addModalSubtask();
    }
  });
  document.getElementById('modalSubtaskList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-subtask]');
    if (!btn) return;
    removeModalSubtask(parseInt(btn.dataset.removeSubtask, 10));
  });
  document.getElementById('templateSelect').addEventListener('change', (e) => {
    if (e.target.value) applyTemplate(e.target.value);
  });
  document.getElementById('saveTemplateBtn').addEventListener('click', saveCurrentAsTemplate);
  document.getElementById('deleteTemplateBtn').addEventListener('click', deleteSelectedTemplate);

  // Master Modal
  document.getElementById('addMasterBtn').addEventListener('click', () => openMasterEditModal(null));
  document.getElementById('masterListEl').addEventListener('click', (e) => {
    const upBtn = e.target.closest('[data-master-up]');
    if (upBtn) {
      moveMaster(parseInt(upBtn.dataset.masterUp, 10), -1);
      return;
    }
    const downBtn = e.target.closest('[data-master-down]');
    if (downBtn) {
      moveMaster(parseInt(downBtn.dataset.masterDown, 10), 1);
      return;
    }
    const archBtn = e.target.closest('[data-master-archive]');
    if (archBtn) {
      toggleArchiveMaster(parseInt(archBtn.dataset.masterArchive, 10));
      return;
    }
    const editBtn = e.target.closest('[data-master-edit]');
    if (editBtn) {
      openMasterEditModal(parseInt(editBtn.dataset.masterEdit, 10));
      return;
    }
    const delBtn = e.target.closest('[data-master-del]');
    if (delBtn) {
      deleteMaster(parseInt(delBtn.dataset.masterDel, 10));
    }
  });
  document.getElementById('colorSwatches').addEventListener('click', (e) => {
    const sw = e.target.closest('[data-swatch-color]');
    if (!sw) return;
    const c = sw.dataset.swatchColor;
    document.getElementById('meColor').value = c;
    document.querySelectorAll('.color-swatch').forEach((el) => el.classList.remove('selected'));
    sw.classList.add('selected');
  });
  document.getElementById('emojiPicks').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-icon]');
    if (!btn) return;
    document.getElementById('meIcon').value = btn.dataset.pickIcon;
  });
  document.getElementById('saveMasterBtn').addEventListener('click', saveMaster);
  document
    .getElementById('confirmMasterDeleteBtn')
    .addEventListener('click', confirmDeleteMasterWithMigration);

  // Import/Export Modal
  document.getElementById('doExportBtn').addEventListener('click', doExport);
  document.getElementById('copyExportBtn').addEventListener('click', copyExport);
  document.getElementById('downloadExportBtn').addEventListener('click', downloadExportFile);
  document.getElementById('showImportBtn').addEventListener('click', () => {
    document.getElementById('importSection').style.display = 'block';
    document.getElementById('exportSection').style.display = 'none';
  });
  document.getElementById('importFileInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      document.getElementById('importBox').value = String(reader.result || '');
      showToast(`「${file.name}」を読み込みました`, { duration: 2200 });
    };
    reader.readAsText(file);
  });
  document.getElementById('doImportBtn').addEventListener('click', doImport);

  // Notification Modal
  document.getElementById('notifEnabledToggle').addEventListener('change', async (e) => {
    const wantEnable = e.target.checked;
    if (wantEnable) {
      if (!isNotificationSupported()) {
        e.target.checked = false;
        showToast('このブラウザは通知に対応していません', { type: 'warning' });
        return;
      }
      const perm = await requestNotificationPermission();
      if (perm !== 'granted') {
        e.target.checked = false;
        showToast('通知の許可が得られませんでした', { type: 'warning' });
        openNotifModal();
        return;
      }
    }
    const cfg = getReminderSettings();
    cfg.enabled = wantEnable;
    saveReminderSettings(cfg);
    updateNotifIndicator();
    openNotifModal();
    if (wantEnable) {
      showToast('リマインダー通知を有効にしました', { type: 'success' });
      checkTaskReminders(state.tasks, state.masters);
    } else {
      showToast('リマインダー通知をオフにしました', { duration: 2200 });
    }
  });

  document.getElementById('notifLeadHours').addEventListener('change', (e) => {
    const cfg = getReminderSettings();
    cfg.leadHours = parseInt(e.target.value, 10) || 3;
    saveReminderSettings(cfg);
    showToast(`通知タイミングを「期限の${cfg.leadHours}時間前」に設定しました`, {
      duration: 2200,
    });
  });

  document.getElementById('testNotifBtn').addEventListener('click', async () => {
    const sent = await sendTestNotification();
    if (sent) showToast('テスト通知を送信しました', { type: 'success', duration: 2200 });
    else showToast('通知の許可が必要です', { type: 'warning' });
  });

  // Modal close buttons
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
}

// ================================================================
// アプリ起動
// ================================================================
initTheme();
initModalBackdrops();
bindEvents();
bindKeyboardShortcuts();
updateNotifIndicator();
registerServiceWorker();

initStorage({
  getSnapshot: () =>
    makeSyncSnapshot(state.tasks, state.doneTasks, state.masters, state.settings),
  onSyncStatus: setSyncStatus,
  onAuthChange: updateAuthUI,
  onDataReceived: (data, { fromCache }) => {
    state.tasks = data.tasks;
    state.doneTasks = data.done;
    state.masters = data.masters;
    state.settings = data.settings || { sortKey: 'deadline', manualOrder: [], templates: [] };
    if (!Array.isArray(state.settings.manualOrder)) state.settings.manualOrder = [];
    if (!Array.isArray(state.settings.templates)) state.settings.templates = [];

    const migratedMasters = ensureMasterIds(state.masters, state.tasks, state.doneTasks);

    let migratedDaysDeadline = false;
    const y = yesterdayStr();
    state.tasks.forEach((t) => {
      if (migrateDaysDeadline(t)) migratedDaysDeadline = true;
      if (isRepeat(t)) {
        if (t.carryOver && t.carryOverDeadline) {
          t._nextDeadline = t.carryOverDeadline;
        } else {
          const base = t._completedUntil || y;
          t._nextDeadline = calcNext(t, base);
          if (t.carryOver) t.carryOverDeadline = t._nextDeadline;
        }
      }
    });

    const changed = migratedMasters || migratedDaysDeadline || checkAutoDelAndReset();
    renderAll();
    if (!fromCache) {
      checkTaskReminders(state.tasks, state.masters);
    }
    return changed;
  },
});

// 1分毎に表示・自動削除・繰り返しリセット・リマインダー通知を更新
setInterval(() => {
  const changed = checkAutoDelAndReset();
  if (changed) writeToFirebase();
  renderAll();
  checkTaskReminders(state.tasks, state.masters);
}, 60000);
