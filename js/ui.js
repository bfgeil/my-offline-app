// ================================================================
// UI ユーティリティ（トースト・確認モーダル・テーマ・ドラッグ並べ替え）
// ================================================================

import { svgIcon } from './icons.js';

const THEME_KEY = 'gtm_theme_v1';

// ----------------------------------------------------------------
// テーマ管理（auto / light / dark）
// ----------------------------------------------------------------
export function getSavedTheme() {
  try {
    return localStorage.getItem(THEME_KEY) || 'auto';
  } catch {
    return 'auto';
  }
}

export function applyTheme(mode) {
  const prefersDark =
    window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = mode === 'auto' ? (prefersDark ? 'dark' : 'light') : mode;
  document.documentElement.setAttribute('data-theme', resolved);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', resolved === 'dark' ? '#0f172a' : '#2563eb');
  }

  const iconEl = document.getElementById('themeMenuIcon');
  const labelEl = document.getElementById('themeMenuLabel');
  if (iconEl) {
    const iconName = mode === 'dark' ? 'moon' : mode === 'light' ? 'sun' : 'contrast';
    iconEl.innerHTML = svgIcon(iconName, 16);
  }
  if (labelEl) {
    const labels = { auto: '自動', light: 'ライト', dark: 'ダーク' };
    labelEl.textContent = labels[mode] || '自動';
  }
}

export function initTheme() {
  const mode = getSavedTheme();
  applyTheme(mode);

  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (getSavedTheme() === 'auto') applyTheme('auto');
    });
  }
}

export function cycleTheme() {
  const order = ['auto', 'light', 'dark'];
  const current = getSavedTheme();
  const next = order[(order.indexOf(current) + 1) % order.length];
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // ignore storage quota errors
  }
  applyTheme(next);
  const labels = { auto: '自動（システム連動）', light: 'ライト', dark: 'ダーク' };
  showToast(`テーマを「${labels[next]}」に変更しました`, { duration: 2200 });
}

// ----------------------------------------------------------------
// トースト通知
// ----------------------------------------------------------------
export function showToast(message, options = {}) {
  const { type = 'default', actionLabel = null, onAction = null, duration = 3500 } = options;
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast${type !== 'default' ? ` toast-${type}` : ''}`;
  toast.setAttribute('role', 'status');

  const msgEl = document.createElement('span');
  msgEl.textContent = message;
  toast.appendChild(msgEl);

  let closed = false;
  const dismiss = () => {
    if (closed) return;
    closed = true;
    toast.classList.add('toast-out');
    setTimeout(() => toast.remove(), 200);
  };

  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      onAction();
      dismiss();
    });
    toast.appendChild(btn);
  }

  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(dismiss, duration);
  }
  return dismiss;
}

// ----------------------------------------------------------------
// モーダル共通
// ----------------------------------------------------------------
export function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('show');
}

export function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('show');
}

export function initModalBackdrops() {
  document.querySelectorAll('.overlay').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target === el && el.id !== 'confirmModal') {
        closeModal(el.id);
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const opened = Array.from(document.querySelectorAll('.overlay.show'));
    if (opened.length > 0) {
      const top = opened[opened.length - 1];
      if (top.id === 'confirmModal') {
        const cancelBtn = document.getElementById('confirmCancelBtn');
        if (cancelBtn) cancelBtn.click();
      } else {
        closeModal(top.id);
      }
    }
  });
}

// ----------------------------------------------------------------
// カスタム確認モーダル（Promise ベース）
// ----------------------------------------------------------------
export function showConfirm({
  title = '確認',
  message = '',
  confirmText = 'OK',
  cancelText = 'キャンセル',
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirmModal');
    const titleEl = document.getElementById('confirmTitle');
    const msgEl = document.getElementById('confirmMessage');
    const okBtn = document.getElementById('confirmOkBtn');
    const cancelBtn = document.getElementById('confirmCancelBtn');

    titleEl.textContent = title;
    msgEl.textContent = message;
    okBtn.textContent = confirmText;
    cancelBtn.textContent = cancelText;
    okBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;

    const cleanup = (result) => {
      closeModal('confirmModal');
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      modal.onclick = null;
      resolve(result);
    };

    okBtn.onclick = () => cleanup(true);
    cancelBtn.onclick = () => cleanup(false);
    modal.onclick = (e) => {
      if (e.target === modal) cleanup(false);
    };

    openModal('confirmModal');
  });
}

// ----------------------------------------------------------------
// タスクカードのドラッグ＆ドロップ並べ替え（デスクトップ＋タッチ対応）
// ----------------------------------------------------------------
export function attachTaskDragAndDrop(container, onReorder) {
  let draggedId = null;

  const cards = container.querySelectorAll('.tcard[data-task-id]');
  cards.forEach((card) => {
    const handle = card.querySelector('.drag-handle');
    if (!handle) return;

    // Desktop HTML5 Drag & Drop
    card.setAttribute('draggable', 'true');

    card.addEventListener('dragstart', (e) => {
      draggedId = card.dataset.taskId;
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', draggedId);
      }
    });

    card.addEventListener('dragend', () => {
      draggedId = null;
      card.classList.remove('dragging');
      container.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
    });

    card.addEventListener('dragover', (e) => {
      if (!draggedId || card.dataset.taskId === draggedId) return;
      e.preventDefault();
      card.classList.add('drag-over');
    });

    card.addEventListener('dragleave', () => {
      card.classList.remove('drag-over');
    });

    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag-over');
      const targetId = card.dataset.taskId;
      if (draggedId && targetId && draggedId !== targetId) {
        onReorder(draggedId, targetId);
      }
    });

    // Touch / Pointer drag on the handle for mobile
    let touchActive = false;
    let currentOverCard = null;

    handle.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return; // mouse uses native DnD
      touchActive = true;
      draggedId = card.dataset.taskId;
      card.classList.add('dragging');
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    handle.addEventListener('pointermove', (e) => {
      if (!touchActive) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const targetCard = el ? el.closest('.tcard[data-task-id]') : null;
      if (currentOverCard && currentOverCard !== targetCard) {
        currentOverCard.classList.remove('drag-over');
      }
      if (targetCard && targetCard.dataset.taskId !== draggedId) {
        targetCard.classList.add('drag-over');
        currentOverCard = targetCard;
      } else {
        currentOverCard = null;
      }
    });

    const endTouch = () => {
      if (!touchActive) return;
      touchActive = false;
      card.classList.remove('dragging');
      if (currentOverCard) {
        currentOverCard.classList.remove('drag-over');
        const targetId = currentOverCard.dataset.taskId;
        if (draggedId && targetId && draggedId !== targetId) {
          onReorder(draggedId, targetId);
        }
        currentOverCard = null;
      }
      draggedId = null;
    };

    handle.addEventListener('pointerup', endTouch);
    handle.addEventListener('pointercancel', endTouch);
  });
}

// ----------------------------------------------------------------
// タスクカードのタッチスワイプ操作（右スワイプ=完了 / 左スワイプ=編集＋背面フィードバック）
// ----------------------------------------------------------------
export function attachTaskSwipeActions(container, { onSwipeRight, onSwipeLeft } = {}) {
  const THRESHOLD = 84;
  const MAX_OFFSET = 112;
  const cards = container.querySelectorAll('.tcard[data-task-id]:not(.done)');

  cards.forEach((card) => {
    const wrap = card.closest('.tcard-swipe-wrap');
    const bgRight = wrap ? wrap.querySelector('.swipe-bg-complete') : null;
    const bgLeft = wrap ? wrap.querySelector('.swipe-bg-edit') : null;

    let startX = 0;
    let startY = 0;
    let dx = 0;
    let tracking = false;
    let lockedHorizontal = false;

    const resetVisual = () => {
      card.style.transform = '';
      card.classList.remove('swiping', 'swipe-right-ready', 'swipe-left-ready');
      if (wrap) wrap.classList.remove('is-swiping-right', 'is-swiping-left', 'swipe-ready');
      if (bgRight) bgRight.style.opacity = '';
      if (bgLeft) bgLeft.style.opacity = '';
    };

    card.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return;
        const target = e.target;
        if (target.closest('button, input, label, .drag-handle, .subtask-item, .card-menu-dropdown')) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        dx = 0;
        tracking = true;
        lockedHorizontal = false;
      },
      { passive: true }
    );

    card.addEventListener(
      'touchmove',
      (e) => {
        if (!tracking || e.touches.length !== 1) return;
        const curX = e.touches[0].clientX;
        const curY = e.touches[0].clientY;
        const diffX = curX - startX;
        const diffY = curY - startY;

        if (!lockedHorizontal) {
          if (Math.abs(diffY) > 14 && Math.abs(diffY) > Math.abs(diffX)) {
            tracking = false;
            return;
          }
          if (Math.abs(diffX) > 14 && Math.abs(diffX) > Math.abs(diffY) * 1.3) {
            lockedHorizontal = true;
            card.classList.add('swiping');
          } else {
            return;
          }
        }

        dx = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, diffX));
        card.style.transform = `translateX(${dx}px)`;
        const ratio = Math.min(1, Math.abs(dx) / THRESHOLD);
        const ready = Math.abs(dx) >= THRESHOLD;

        card.classList.toggle('swipe-right-ready', dx >= THRESHOLD);
        card.classList.toggle('swipe-left-ready', dx <= -THRESHOLD);

        if (wrap) {
          wrap.classList.toggle('is-swiping-right', dx > 4);
          wrap.classList.toggle('is-swiping-left', dx < -4);
          wrap.classList.toggle('swipe-ready', ready);
        }
        if (bgRight) bgRight.style.opacity = dx > 0 ? String(0.25 + ratio * 0.75) : '0';
        if (bgLeft) bgLeft.style.opacity = dx < 0 ? String(0.25 + ratio * 0.75) : '0';
      },
      { passive: true }
    );

    const finish = () => {
      if (!tracking) return;
      tracking = false;
      const finalDx = dx;
      dx = 0;
      resetVisual();

      if (!lockedHorizontal) return;
      lockedHorizontal = false;

      const taskId = card.dataset.taskId;
      if (!taskId) return;
      if (finalDx >= THRESHOLD && typeof onSwipeRight === 'function') {
        onSwipeRight(taskId);
      } else if (finalDx <= -THRESHOLD && typeof onSwipeLeft === 'function') {
        onSwipeLeft(taskId);
      }
    };

    card.addEventListener('touchend', finish, { passive: true });
    card.addEventListener('touchcancel', finish, { passive: true });
  });
}

