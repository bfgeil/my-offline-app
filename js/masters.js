// ================================================================
// タイトルマスタ管理（ID紐付け・並び替え・アーカイブ・削除時移行）
// ================================================================

import {
  MASTER_COLORS,
  MASTER_ICONS,
  genId,
  h,
  getMasterColor,
  getMasterIcon,
} from './utils.js';
import { openModal, closeModal, showToast, showConfirm } from './ui.js';
import { svgIcon } from './icons.js';
import { scheduleSave } from './storage.js';
import { state, triggerRenderAll } from './state.js';

let pendingDeleteMasterIdx = null;

export function countTasksUsingMaster(master) {
  if (!master) return { active: 0, done: 0 };
  const match = (item) =>
    (master.id && item.masterId === master.id) || item.title === master.name;
  return {
    active: state.tasks.filter(match).length,
    done: state.doneTasks.filter(match).length,
  };
}

export function renderMasterList() {
  const el = document.getElementById('masterListEl');
  if (!el) return;
  el.innerHTML = '';
  if (state.masters.length === 0) {
    el.innerHTML =
      '<div style="color:var(--muted);text-align:center;padding:20px">マスタがありません</div>';
    return;
  }

  state.masters.forEach((m, i) => {
    const color = getMasterColor(m, i);
    const icon = getMasterIcon(m);
    const counts = countTasksUsingMaster(m);
    const archived = Boolean(m.archived);
    const div = document.createElement('div');
    div.className = `mitem${archived ? ' mitem-archived' : ''}`;
    div.innerHTML = `
      <div class="mitem-order">
        <button type="button" class="icon-mini-btn" data-master-up="${i}" title="上へ" ${i === 0 ? 'disabled' : ''}>▲</button>
        <button type="button" class="icon-mini-btn" data-master-down="${i}" title="下へ" ${i === state.masters.length - 1 ? 'disabled' : ''}>▼</button>
      </div>
      <span class="mitem-badge" style="background:${h(color)}">${h(icon)}</span>
      <div class="mitem-name">
        <div class="mitem-title">
          ${h(m.name)}
          ${archived ? '<span class="badge badge-archived">非表示</span>' : ''}
        </div>
        <div class="mitem-sub">
          期限: ${h(m.deadlineTime || '00:00')} ・ ${
            m.autoDeleteDays ? `${m.autoDeleteDays}日後削除` : '自動削除なし'
          } ・ タスク ${counts.active}件
        </div>
      </div>
      <div class="mitem-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-master-archive="${i}" title="${
          archived ? '表示に戻す' : '非表示（アーカイブ）'
        }" aria-label="${archived ? '表示に戻す' : '非表示（アーカイブ）'}">${
          archived ? svgIcon('eye', 14) : svgIcon('archive', 14)
        }</button>
        <button type="button" class="btn btn-soft-primary btn-sm" data-master-edit="${i}">編集</button>
        <button type="button" class="btn btn-soft-danger btn-sm" data-master-del="${i}">削除</button>
      </div>
    `;
    el.appendChild(div);
  });
}

export function moveMaster(idx, dir) {
  const ni = idx + dir;
  if (ni < 0 || ni >= state.masters.length) return;
  const arr = state.masters;
  [arr[idx], arr[ni]] = [arr[ni], arr[idx]];
  scheduleSave();
  renderMasterList();
  triggerRenderAll();
}

export function toggleArchiveMaster(idx) {
  const m = state.masters[idx];
  if (!m) return;
  m.archived = !m.archived;
  scheduleSave();
  renderMasterList();
  triggerRenderAll();
  showToast(
    m.archived
      ? `「${m.name}」を非表示（アーカイブ）にしました`
      : `「${m.name}」を表示に戻しました`,
    { duration: 2200 }
  );
}

function renderMasterPickers(selectedColor, selectedIcon) {
  const swatches = document.getElementById('colorSwatches');
  swatches.innerHTML =
    MASTER_COLORS.map(
      (c) =>
        `<button type="button" class="color-swatch${
          c.toLowerCase() === selectedColor.toLowerCase() ? ' selected' : ''
        }" data-swatch-color="${c}" style="background:${c}" aria-label="${c}"></button>`
    ).join('') +
    `<input type="color" id="meColor" class="color-custom-input" value="${h(
      selectedColor
    )}" title="カスタム色">`;

  const emojiBox = document.getElementById('emojiPicks');
  emojiBox.innerHTML = MASTER_ICONS.map(
    (ic) => `<button type="button" class="emoji-pick" data-pick-icon="${ic}">${ic}</button>`
  ).join('');

  document.getElementById('meIcon').value = selectedIcon;
}

export function openMasterEditModal(idx) {
  state.editingMasterIdx = idx;
  document.getElementById('masterEditTitle').textContent =
    idx === null ? 'マスタ追加' : 'マスタ編集';

  if (idx === null) {
    document.getElementById('meName').value = '';
    document.getElementById('meTime').value = '04:00';
    document.getElementById('meAutoDel').value = '0';
    renderMasterPickers(MASTER_COLORS[state.masters.length % MASTER_COLORS.length], '🎮');
  } else {
    const m = state.masters[idx];
    document.getElementById('meName').value = m.name;
    document.getElementById('meTime').value = m.deadlineTime || '04:00';
    document.getElementById('meAutoDel').value = String(m.autoDeleteDays || 0);
    renderMasterPickers(getMasterColor(m, idx), getMasterIcon(m));
  }
  openModal('masterEditModal');
}

export function saveMaster() {
  const name = document.getElementById('meName').value.trim();
  const dlTime = document.getElementById('meTime').value || '04:00';
  const autoDel = parseInt(document.getElementById('meAutoDel').value, 10) || 0;
  const color = document.getElementById('meColor').value || MASTER_COLORS[0];
  const icon = document.getElementById('meIcon').value.trim() || '🎮';

  if (!name) {
    showToast('タイトル名を入力してください', { type: 'warning' });
    return;
  }
  const dup = state.masters.findIndex((m) => m.name === name);
  if (dup !== -1 && dup !== state.editingMasterIdx) {
    showToast('同じ名前のタイトルが既に存在します', { type: 'warning' });
    return;
  }

  if (state.editingMasterIdx === null) {
    state.masters.push({
      id: genId(),
      name,
      deadlineTime: dlTime,
      autoDeleteDays: autoDel,
      color,
      icon,
      archived: false,
    });
  } else {
    const existing = state.masters[state.editingMasterIdx];
    const oldName = existing.name;
    const masterId = existing.id || genId();
    state.masters[state.editingMasterIdx] = {
      ...existing,
      id: masterId,
      name,
      deadlineTime: dlTime,
      autoDeleteDays: autoDel,
      color,
      icon,
    };
    // タイトル名変更時に既存タスク・完了履歴も追従させる
    if (oldName !== name) {
      state.tasks.forEach((t) => {
        if (t.masterId === masterId || t.title === oldName) {
          t.title = name;
          t.masterId = masterId;
        }
      });
      state.doneTasks.forEach((c) => {
        if (c.masterId === masterId || c.title === oldName) {
          c.title = name;
          c.masterId = masterId;
        }
      });
    }
  }

  scheduleSave();
  closeModal('masterEditModal');
  renderMasterList();
  triggerRenderAll();
  showToast('マスタを保存しました', { type: 'success', duration: 2200 });
}

export async function deleteMaster(idx) {
  const target = state.masters[idx];
  if (!target) return;

  const counts = countTasksUsingMaster(target);
  const totalUsed = counts.active + counts.done;
  const otherMasters = state.masters.filter((_, i) => i !== idx);

  if (totalUsed > 0 && otherMasters.length > 0) {
    // 移行モーダルを表示
    pendingDeleteMasterIdx = idx;
    document.getElementById('masterDeleteMsg').textContent =
      `「${target.name}」には未完了 ${counts.active}件・完了済み ${counts.done}件のタスクが紐づいています。削除前に別タイトルへ移行するか、そのまま削除するか選択してください。`;

    const sel = document.getElementById('masterMigrateSelect');
    sel.innerHTML =
      '<option value="">移行せずそのまま削除（タスクのタイトル名は残ります）</option>' +
      otherMasters
        .map((m) => `<option value="${h(m.id)}">${h(getMasterIcon(m))} ${h(m.name)} へ移行</option>`)
        .join('');

    openModal('masterDeleteModal');
    return;
  }

  const ok = await showConfirm({
    title: 'マスタを削除',
    message:
      totalUsed > 0
        ? `「${target.name}」には ${totalUsed}件のタスクが紐づいています。削除しますか？`
        : `「${target.name}」を削除しますか？`,
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;

  state.masters.splice(idx, 1);
  scheduleSave();
  renderMasterList();
  triggerRenderAll();
  showToast('マスタを削除しました', { duration: 2200 });
}

export function confirmDeleteMasterWithMigration() {
  if (pendingDeleteMasterIdx === null) return;
  const target = state.masters[pendingDeleteMasterIdx];
  if (!target) {
    closeModal('masterDeleteModal');
    return;
  }

  const destId = document.getElementById('masterMigrateSelect').value;
  if (destId) {
    const dest = state.masters.find((m) => m.id === destId);
    if (dest) {
      const migrate = (list) => {
        list.forEach((item) => {
          if ((target.id && item.masterId === target.id) || item.title === target.name) {
            item.masterId = dest.id;
            item.title = dest.name;
          }
        });
      };
      migrate(state.tasks);
      migrate(state.doneTasks);
    }
  }

  state.masters.splice(pendingDeleteMasterIdx, 1);
  pendingDeleteMasterIdx = null;
  scheduleSave();
  closeModal('masterDeleteModal');
  renderMasterList();
  triggerRenderAll();
  showToast(destId ? 'タスクを移行してマスタを削除しました' : 'マスタを削除しました', {
    type: 'success',
    duration: 2400,
  });
}

export function rebuildTitleFilter() {
  const visibleMasters = state.masters.filter((m) => !m.archived);
  ['fTitle', 'fDoneTitle'].forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '';
    const b = document.createElement('option');
    b.value = '';
    b.textContent = '全タイトル';
    sel.appendChild(b);

    const list = id === 'fDoneTitle' ? state.masters : visibleMasters;
    list.forEach((m) => {
      const o = document.createElement('option');
      o.value = m.name;
      o.textContent = `${getMasterIcon(m)} ${m.name}`;
      sel.appendChild(o);
    });
    sel.value = list.some((m) => m.name === cur) ? cur : '';
  });
}

export function buildTitleSelect(sel, val) {
  sel.innerHTML = '';
  const b = document.createElement('option');
  b.value = '';
  b.textContent = '-- 選択してください --';
  sel.appendChild(b);

  state.masters.forEach((m) => {
    // アーカイブ済みでも編集中タスクの現在のタイトルなら表示する
    if (m.archived && m.name !== val) return;
    const o = document.createElement('option');
    o.value = m.name;
    o.textContent = `${getMasterIcon(m)} ${m.name}${m.archived ? '（非表示）' : ''}`;
    sel.appendChild(o);
  });
  sel.value = val || '';
}
