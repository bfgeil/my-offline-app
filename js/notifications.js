// ================================================================
// リマインダー通知（Notification API）
// ================================================================

import {
  deadlineDiff,
  fmtDiff,
  getDeadline,
  getEffectiveDeadlineTime,
  getMasterForTask,
  isTaskUpcoming,
} from './utils.js';

const NOTIF_SETTINGS_KEY = 'gtm_notif_settings_v1';
const NOTIF_SENT_KEY = 'gtm_notif_sent_v1';

export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission() {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export function getReminderSettings() {
  const defaults = { enabled: false, leadHours: 3 };
  try {
    const raw = localStorage.getItem(NOTIF_SETTINGS_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveReminderSettings(next) {
  try {
    localStorage.setItem(NOTIF_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function loadSentMap() {
  try {
    const raw = localStorage.getItem(NOTIF_SENT_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveSentMap(map) {
  try {
    // 7日以上前の履歴を掃除
    const cutoff = Date.now() - 7 * 86400000;
    const pruned = {};
    Object.keys(map).forEach((k) => {
      if (map[k] > cutoff) pruned[k] = map[k];
    });
    localStorage.setItem(NOTIF_SENT_KEY, JSON.stringify(pruned));
  } catch {
    // ignore
  }
}

export async function requestNotificationPermission() {
  if (!isNotificationSupported()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function dispatchNotification(title, body, tag) {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return false;
  const options = {
    body,
    icon: './apple-touch-icon.png',
    badge: './favicon.svg',
    tag,
  };
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.showNotification) {
        await reg.showNotification(title, options);
        return true;
      }
    }
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

export async function sendTestNotification() {
  const perm = await requestNotificationPermission();
  if (perm !== 'granted') return false;
  return dispatchNotification(
    '🎮 ゲームタスク管理',
    'リマインダー通知は正常に動作しています！',
    'gtm-test'
  );
}

export function checkTaskReminders(tasks, masters) {
  const cfg = getReminderSettings();
  if (!cfg.enabled) return;
  if (!isNotificationSupported() || Notification.permission !== 'granted') return;

  const leadMs = (cfg.leadHours || 3) * 3600000;
  const sent = loadSentMap();
  let updated = false;

  tasks.forEach((t) => {
    if (isTaskUpcoming(t)) return;
    const dl = getDeadline(t);
    if (!dl) return;
    const master = getMasterForTask(masters, t);
    const dlTime = getEffectiveDeadlineTime(t, master);
    const diffMs = deadlineDiff(dl, dlTime);
    if (diffMs === null) return;

    // 期限の leadHours 前〜期限超過直後（2時間以内）に1回だけ通知
    if (diffMs <= leadMs && diffMs >= -2 * 3600000) {
      const key = `${t.id}@${dl}@${dlTime}@${cfg.leadHours}`;
      if (!sent[key]) {
        sent[key] = Date.now();
        updated = true;
        const label = t.event ? `${t.title} — ${t.event}` : t.title;
        dispatchNotification(
          `⏰ 期限が近づいています`,
          `${label}（${fmtDiff(diffMs)}）`,
          `gtm-${t.id}-${dl}`
        );
      }
    }
  });

  if (updated) saveSentMap(sent);
}
