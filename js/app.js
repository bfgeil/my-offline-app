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

import { svgIcon } from './icons.js';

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
  toggleViewMode,
  updateViewModeButton,
  toggleTaskGroup,
  toggleSubtaskPanel,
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
  purgeOldDoneTasks,
  clearVisibleDoneTasks,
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

// Null安全なイベントバインドヘルパー
function on(id, event, handler) {
  const el = document.getElementById(id);
  if (el) el.addEventListener(event, handler);
}

// ================================================================
// ドロップダウンメニュー制御（設定メニュー・カードメニュー）
// ================================================================
function closeSettingsMenu() {
  const menu = document.getElementById('settingsMenu');
  const btn = document.getElementById('settingsMenuBtn');
  if (menu) menu.classList.remove('open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function toggleSettingsMenu() {
  const menu = document.getElementById('settingsMenu');
  const btn = document.getElementById('settingsMenuBtn');
  if (!menu) return;
  const open = !menu.classList.contains('open');
  closeAllCardMenus();
  menu.classList.toggle('open', open);
  if (btn) btn.setAttribute('aria-expanded', String(open));
}

function closeAllCardMenus() {
  document.querySelectorAll('.card-menu-dropdown.open').forEach((el) => {
    el.classList.remove('open');
    const wrap = el.closest('.card-menu-wrap');
    const btn = wrap && wrap.querySelector('.card-more-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
    const card = el.closest('.tcard');
    if (card) card.classList.remove('menu-open');
  });
}

// ================================================================
// 同期ステータス・認証UI
// ================================================================
let pendingShortcutHandled = false;

function handleUrlShortcutIfReady() {
  if (pendingShortcutHandled) return;
  const appRoot = document.getElementById('appRoot');
  if (!appRoot || appRoot.style.display === 'none') return;

  const params = new URLSearchParams(window.location.search);
  const action = params.get('action');
  const tab = params.get('tab');
  if (!action && !tab) {
    pendingShortcutHandled = true;
    return;
  }

  pendingShortcutHandled = true;
  if (tab && ['task', 'cal', 'done'].includes(tab)) {
    switchTab(tab);
  }
  if (action === 'new') {
    openTaskModal(null);
  }
  if (window.history && window.history.replaceState) {
    const cleanUrl = window.location.pathname + window.location.hash;
    window.history.replaceState({}, '', cleanUrl);
  }
}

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
  const fabBtn = document.getElementById('fabAddBtn');
  const authIcon = document.getElementById('authMenuIcon');
  const authLabel = document.getElementById('authMenuLabel');
  const authBtn = document.getElementById('authActionBtn');

  const active = Boolean(user || localMode);
  if (loginPage) loginPage.style.display = active ? 'none' : 'flex';
  if (appRoot) appRoot.style.display = active ? 'block' : 'none';
  if (tabsWrap) tabsWrap.style.display = active ? 'block' : 'none';
  if (fabBtn) fabBtn.style.display = active && state.currentTab !== 'done' ? 'inline-flex' : 'none';

  if (user) {
    if (authIcon) authIcon.innerHTML = svgIcon('logOut', 16);
    if (authLabel) authLabel.textContent = 'ログアウト';
    if (authBtn) authBtn.title = `ログアウト（${user.email || user.displayName || 'Google'}）`;
  } else if (localMode) {
    if (authIcon) authIcon.innerHTML = svgIcon('cloud', 16);
    if (authLabel) authLabel.textContent = 'Googleで同期ログイン';
    if (authBtn) authBtn.title = 'Googleでログインしてクラウド同期';
  } else {
    if (authIcon) authIcon.innerHTML = svgIcon('logIn', 16);
    if (authLabel) authLabel.textContent = 'Googleでログイン';
    if (authBtn) authBtn.title = 'ログイン';
  }

  if (active) {
    handleUrlShortcutIfReady();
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
  const label = document.getElementById('notifMenuLabel');
  if (label) {
    label.textContent = active ? 'ON' : 'OFF';
    label.classList.toggle('is-on', active);
  }
}

function openNotifModal() {
  const cfg = getReminderSettings();
  const perm = getNotificationPermission();
  const toggle = document.getElementById('notifEnabledToggle');
  const leadSel = document.getElementById('notifLeadHours');
  const statusEl = document.getElementById('notifPermStatus');

  if (toggle) toggle.checked = cfg.enabled && perm === 'granted';
  if (leadSel) leadSel.value = String(cfg.leadHours || 3);

  const permLabels = {
    granted: '許可済み（通知を受け取れます）',
    denied: 'ブロック中（ブラウザのサイト設定から許可してください）',
    default: '未設定（ONにすると許可ダイアログが表示されます）',
    unsupported: 'このブラウザは通知APIに対応していません',
  };
  if (statusEl) statusEl.textContent = permLabels[perm] || '';
  openModal('notifModal');
}

// ================================================================
// タブ切替・全体描画
// ================================================================
function switchTab(tab) {
  state.currentTab = tab;
  closeSettingsMenu();
  closeAllCardMenus();
  document.querySelectorAll('.tab').forEach((el) => {
    const active = el.dataset.tab === tab;
    el.classList.toggle('active', active);
    el.setAttribute('aria-selected', String(active));
  });
  document.getElementById('page-task')?.classList.toggle('show', tab === 'task');
  document.getElementById('page-cal')?.classList.toggle('show', tab === 'cal');
  document.getElementById('page-done')?.classList.toggle('show', tab === 'done');

  const fabBtn = document.getElementById('fabAddBtn');
  const appRoot = document.getElementById('appRoot');
  if (fabBtn && appRoot && appRoot.style.display !== 'none') {
    fabBtn.style.display = tab === 'done' ? 'none' : 'inline-flex';
  }

  if (tab === 'cal') renderCalendar();
  if (tab === 'done') renderDone();
}

function renderAll() {
  const sortEl = document.getElementById('fSort');
  if (sortEl) sortEl.value = state.settings.sortKey || 'deadline';
  updateViewModeButton();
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
    if (e.key === 'Escape') {
      closeSettingsMenu();
      closeAllCardMenus();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // アプリ未表示 or モーダル展開中は無効
    const appRoot = document.getElementById('appRoot');
    if (!appRoot || appRoot.style.display === 'none') return;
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
  // 外側クリックでドロップダウンを閉じる
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#settingsMenuWrap')) {
      closeSettingsMenu();
    }
    if (!e.target.closest('.card-menu-wrap')) {
      closeAllCardMenus();
    }
  });

  // Header actions & Settings dropdown
  on('settingsMenuBtn', 'click', (e) => {
    e.stopPropagation();
    toggleSettingsMenu();
  });

  on('themeToggleBtn', 'click', () => {
    cycleTheme();
  });

  on('notifBtn', 'click', () => {
    closeSettingsMenu();
    openNotifModal();
  });

  on('masterBtn', 'click', () => {
    closeSettingsMenu();
    renderMasterList();
    openModal('masterModal');
  });

  on('ieBtn', 'click', () => {
    closeSettingsMenu();
    const expSec = document.getElementById('exportSection');
    const impSec = document.getElementById('importSection');
    const impBox = document.getElementById('importBox');
    if (expSec) expSec.style.display = 'none';
    if (impSec) impSec.style.display = 'none';
    if (impBox) impBox.value = '';
    openModal('ieModal');
  });

  on('authActionBtn', 'click', async () => {
    closeSettingsMenu();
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
        const res = await signInWithGoogle();
        if (res) showToast('Googleアカウントでログインしました', { type: 'success' });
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
  on('googleSignInBtn', 'click', async () => {
    try {
      await signInWithGoogle();
    } catch (e) {
      showToast(`ログインに失敗しました: ${e.message}`, { type: 'danger' });
    }
  });
  on('localModeBtn', 'click', () => {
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
  on('streakBadge', 'click', toggleStatsPanel);

  // Task add, FAB & bulk actions
  on('addTaskBtn', 'click', () => openTaskModal(null));
  on('fabAddBtn', 'click', () => {
    openTaskModal(null, state.currentTab === 'cal' ? state.selectedCalDate : null);
  });
  on('completeTodayBtn', 'click', completeTodayTasks);
  on('bulkToggleBtn', 'click', toggleBulkMode);
  on('bulkSelectAllBtn', 'click', toggleSelectAllVisible);
  on('bulkCompleteBtn', 'click', bulkCompleteSelected);
  on('bulkDeleteBtn', 'click', bulkDeleteSelected);

  // Task filters & view mode & title quick chips
  on('fText', 'input', renderTasks);
  on('fTextClear', 'click', () => {
    const el = document.getElementById('fText');
    if (el) el.value = '';
    renderTasks();
  });
  on('fTitle', 'change', renderTasks);
  on('fRepeat', 'change', renderTasks);
  on('fSort', 'change', () => {
    const el = document.getElementById('fSort');
    if (el) state.settings.sortKey = el.value;
    scheduleSave();
    renderTasks();
  });
  on('viewModeToggleBtn', 'click', toggleViewMode);
  on('filterResetBtn', 'click', () => {
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v;
    };
    setVal('fText', '');
    setVal('fTitle', '');
    setVal('fRepeat', '');
    state.quickFilter = '';
    renderTasks();
  });
  on('titleChips', 'click', (e) => {
    const chip = e.target.closest('[data-title-chip]');
    if (!chip) return;
    const titleVal = chip.dataset.titleChip;
    const fTitle = document.getElementById('fTitle');
    if (fTitle) {
      fTitle.value = fTitle.value === titleVal && titleVal !== '' ? '' : titleVal;
    }
    renderTasks();
  });

  // Done filters & maintenance
  on('fDoneText', 'input', renderDone);
  on('fDoneTextClear', 'click', () => {
    const el = document.getElementById('fDoneText');
    if (el) el.value = '';
    renderDone();
  });
  on('fDoneTitle', 'change', renderDone);
  on('fDoneSort', 'change', renderDone);
  on('purgeOldDoneBtn', 'click', () => purgeOldDoneTasks(7));
  on('clearVisibleDoneBtn', 'click', clearVisibleDoneTasks);

  // Delegated card actions (Task list, Done list, Calendar detail)
  const handleCardClick = (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;

    if (action === 'toggle-card-menu') {
      e.stopPropagation();
      const wrap = btn.closest('.card-menu-wrap');
      const dropdown = wrap && wrap.querySelector('.card-menu-dropdown');
      const card = btn.closest('.tcard');
      const wasOpen = dropdown && dropdown.classList.contains('open');
      closeAllCardMenus();
      closeSettingsMenu();
      if (dropdown && !wasOpen) {
        dropdown.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
        if (card) card.classList.add('menu-open');
      }
      return;
    }

    closeAllCardMenus();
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
    } else if (action === 'toggle-group') {
      toggleTaskGroup(btn.dataset.groupName);
    } else if (action === 'toggle-subtasks-panel') {
      toggleSubtaskPanel(id);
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
    if (!el) return;
    el.addEventListener('click', handleCardClick);
    el.addEventListener('change', handleCardChange);
  });

  // Calendar navigation & cell selection
  on('calPrevBtn', 'click', () => {
    state.calMonth--;
    if (state.calMonth < 0) {
      state.calMonth = 11;
      state.calYear--;
    }
    state.selectedCalDate = null;
    const det = document.getElementById('calDetail');
    if (det) det.style.display = 'none';
    renderCalendar();
  });
  on('calNextBtn', 'click', () => {
    state.calMonth++;
    if (state.calMonth > 11) {
      state.calMonth = 0;
      state.calYear++;
    }
    state.selectedCalDate = null;
    const det = document.getElementById('calDetail');
    if (det) det.style.display = 'none';
    renderCalendar();
  });
  on('calTodayBtn', 'click', () => {
    const now = new Date();
    state.calYear = now.getFullYear();
    state.calMonth = now.getMonth();
    state.selectedCalDate = todayStr(now);
    renderCalendar();
    renderCalDayDetail(state.selectedCalDate, true);
  });
  on('calGrid', 'click', (e) => {
    const cell = e.target.closest('.cal-cell[data-cal-date]');
    if (!cell) return;
    const ds = cell.dataset.calDate;
    state.selectedCalDate = ds;
    document.querySelectorAll('.cal-cell.selected').forEach((el) => el.classList.remove('selected'));
    cell.classList.add('selected');
    renderCalDayDetail(ds, true);
  });
  on('calAddTaskBtn', 'click', () => {
    openTaskModal(null, state.selectedCalDate || todayStr());
  });

  // Task Modal (deadline mode, repeat type, dual sync, optional chips, subtasks, templates)
  on('dlModeSeg', 'click', (e) => {
    const btn = e.target.closest('[data-dl-mode]');
    if (btn) setModalDlMode(btn.dataset.dlMode);
  });
  on('repeatTypePills', 'click', (e) => {
    const btn = e.target.closest('[data-repeat-type]');
    if (btn) setModalRepeatType(btn.dataset.repeatType);
  });
  on('dl_date', 'input', syncOnceFromDate);
  on('dl_time', 'input', syncOnceFromDate);
  on('dl_days', 'input', syncOnceFromOffset);
  on('dl_hours', 'input', syncOnceFromOffset);
  on('optChips', 'click', (e) => {
    const btn = e.target.closest('[data-opt-toggle]');
    if (btn) toggleOptionalPanel(btn.dataset.optToggle);
  });
  on('inMemo', 'input', updateOptionalChipStates);
  on('inStartDate', 'input', updateOptionalChipStates);
  on('inStartTime', 'input', updateOptionalChipStates);
  on('saveTaskBtn', 'click', saveTask);
  on('addSubtaskBtn', 'click', addModalSubtask);
  on('inNewSubtask', 'keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addModalSubtask();
    }
  });
  on('modalSubtaskList', 'click', (e) => {
    const btn = e.target.closest('[data-remove-subtask]');
    if (!btn) return;
    removeModalSubtask(parseInt(btn.dataset.removeSubtask, 10));
  });
  on('templateSelect', 'change', (e) => {
    if (e.target.value) applyTemplate(e.target.value);
  });
  on('saveTemplateBtn', 'click', saveCurrentAsTemplate);
  on('deleteTemplateBtn', 'click', deleteSelectedTemplate);

  // Master Modal
  on('addMasterBtn', 'click', () => openMasterEditModal(null));
  on('masterListEl', 'click', (e) => {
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
  on('colorSwatches', 'click', (e) => {
    const sw = e.target.closest('[data-swatch-color]');
    if (!sw) return;
    const c = sw.dataset.swatchColor;
    const colorInput = document.getElementById('meColor');
    if (colorInput) colorInput.value = c;
    document.querySelectorAll('.color-swatch').forEach((el) => el.classList.remove('selected'));
    sw.classList.add('selected');
  });
  on('emojiPicks', 'click', (e) => {
    const btn = e.target.closest('[data-pick-icon]');
    if (!btn) return;
    const iconInput = document.getElementById('meIcon');
    if (iconInput) iconInput.value = btn.dataset.pickIcon;
  });
  on('saveMasterBtn', 'click', saveMaster);
  on('confirmMasterDeleteBtn', 'click', confirmDeleteMasterWithMigration);

  // Import/Export Modal
  on('doExportBtn', 'click', doExport);
  on('copyExportBtn', 'click', copyExport);
  on('downloadExportBtn', 'click', downloadExportFile);
  on('showImportBtn', 'click', () => {
    const imp = document.getElementById('importSection');
    const exp = document.getElementById('exportSection');
    if (imp) imp.style.display = 'block';
    if (exp) exp.style.display = 'none';
  });
  on('importFileInput', 'change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const box = document.getElementById('importBox');
      if (box) box.value = String(reader.result || '');
      showToast(`「${file.name}」を読み込みました`, { duration: 2200 });
    };
    reader.readAsText(file);
  });
  on('doImportBtn', 'click', doImport);

  // Notification Modal
  on('notifEnabledToggle', 'change', async (e) => {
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

  on('notifLeadHours', 'change', (e) => {
    const cfg = getReminderSettings();
    cfg.leadHours = parseInt(e.target.value, 10) || 3;
    saveReminderSettings(cfg);
    showToast(`通知タイミングを「期限の${cfg.leadHours}時間前」に設定しました`, {
      duration: 2200,
    });
  });

  on('testNotifBtn', 'click', async () => {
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
updateViewModeButton();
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
    state.settings = data.settings || {
      sortKey: 'deadline',
      viewMode: 'card',
      manualOrder: [],
      templates: [],
    };
    if (!['card', 'compact'].includes(state.settings.viewMode)) state.settings.viewMode = 'card';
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

// 1分毎に表示・リセットカウントダウン・自動削除・繰り返しリセット・リマインダー通知を更新
setInterval(() => {
  const changed = checkAutoDelAndReset();
  if (changed) writeToFirebase();
  renderAll();
  checkTaskReminders(state.tasks, state.masters);
}, 60000);
