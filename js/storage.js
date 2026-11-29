// ================================================================
// ローカルキャッシュ & Firebase Realtime Database 同期
// ================================================================

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import {
  getDatabase,
  ref,
  runTransaction,
  onValue,
  off,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js';

import { cleanTaskForSync, genId, getDefaultMasters, stripUndefined } from './utils.js';

const firebaseConfig = {
  apiKey: 'AIzaSyDchC6KiNnUM5oPQoziUZBMq4Dc52T2ntc',
  authDomain: 'game-task-manager.firebaseapp.com',
  databaseURL: 'https://game-task-manager-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'game-task-manager',
  storageBucket: 'game-task-manager.firebasestorage.app',
  messagingSenderId: '293416562316',
  appId: '1:293416562316:web:6ed8979ce936b9994b55a9',
};

const LOCAL_CACHE_PREFIX = 'gtm_cache_v1_';
const LAST_SCOPE_KEY = 'gtm_last_scope_v1';
const LOCAL_MODE_KEY = 'gtm_local_mode_v1';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const database = getDatabase(app);

let currentUser = null;
let localMode = false;
let dbListenerRef = null;
let saveTimer = null;
let myWriteVersion = null;
let lastSyncedData = { tasks: [], done: [], masters: [], settings: {} };

let callbacks = {
  getSnapshot: () => ({ tasks: [], done: [], masters: [], settings: {} }),
  onDataReceived: () => {},
  onAuthChange: () => {},
  onSyncStatus: () => {},
};

// ----------------------------------------------------------------
// ローカルキャッシュ（即時起動・オフライン利用）
// ----------------------------------------------------------------
function getCacheKey(scope) {
  return LOCAL_CACHE_PREFIX + (scope || 'local');
}

export function loadLocalCache(scope) {
  try {
    const raw = localStorage.getItem(getCacheKey(scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      done: Array.isArray(parsed.done) ? parsed.done : [],
      masters: Array.isArray(parsed.masters) ? parsed.masters : getDefaultMasters(),
      settings: parsed.settings || { sortKey: 'deadline', manualOrder: [] },
    };
  } catch {
    return null;
  }
}

export function saveLocalCache(scope, snapshot) {
  try {
    localStorage.setItem(getCacheKey(scope), JSON.stringify(snapshot));
    localStorage.setItem(LAST_SCOPE_KEY, scope || 'local');
  } catch {
    // ignore quota errors
  }
}

export function getLastCachedScope() {
  try {
    return localStorage.getItem(LAST_SCOPE_KEY);
  } catch {
    return null;
  }
}

export function isLocalModeEnabled() {
  try {
    return localStorage.getItem(LOCAL_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setLocalModeEnabled(flag) {
  localMode = !!flag;
  try {
    if (flag) localStorage.setItem(LOCAL_MODE_KEY, '1');
    else localStorage.removeItem(LOCAL_MODE_KEY);
  } catch {
    // ignore
  }
}

export function getCurrentUser() {
  return currentUser;
}

export function isInLocalMode() {
  return localMode && !currentUser;
}

// ----------------------------------------------------------------
// 差分マージ用ユーティリティ
// ----------------------------------------------------------------
function cloneSyncValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function sameSyncValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mapByKey(list, key) {
  const map = {};
  (list || []).forEach((item) => {
    if (item && item[key] != null) map[item[key]] = item;
  });
  return map;
}

function mergeCollection(remoteList, localList, baseList, key) {
  const result = mapByKey(remoteList, key);
  const base = mapByKey(baseList, key);
  const local = mapByKey(localList, key);

  Object.keys(base).forEach((id) => {
    if (!local[id]) delete result[id];
  });
  Object.keys(local).forEach((id) => {
    if (!base[id] || !sameSyncValue(local[id], base[id])) {
      result[id] = local[id];
    }
  });
  return Object.keys(result).map((id) => result[id]);
}

export function makeSyncSnapshot(tasks, doneTasks, masters, settings) {
  return {
    tasks: cloneSyncValue(tasks.map(cleanTaskForSync)),
    done: cloneSyncValue(doneTasks),
    masters: cloneSyncValue(masters),
    settings: cloneSyncValue(settings),
  };
}

// ----------------------------------------------------------------
// 初期化・認証
// ----------------------------------------------------------------
export function initStorage(cbs) {
  callbacks = { ...callbacks, ...cbs };
  localMode = isLocalModeEnabled();

  // オフラインでも即座にキャッシュを描画する
  const lastScope = getLastCachedScope();
  if (lastScope) {
    const cached = loadLocalCache(lastScope);
    if (cached) {
      lastSyncedData = cloneSyncValue(cached);
      callbacks.onDataReceived(cached, { fromCache: true });
    }
  }

  window.addEventListener('online', () => {
    if (currentUser) {
      callbacks.onSyncStatus('ok');
      writeToFirebase();
    } else if (localMode) {
      callbacks.onSyncStatus('local');
    }
  });

  window.addEventListener('offline', () => {
    callbacks.onSyncStatus(localMode && !currentUser ? 'local' : 'offline');
  });

  onAuthStateChanged(auth, (user) => {
    if (user) {
      currentUser = user;
      setLocalModeEnabled(false);
      callbacks.onAuthChange({ user, localMode: false });

      // ユーザー別キャッシュがあれば先に表示
      const userCache = loadLocalCache(user.uid);
      if (userCache) {
        lastSyncedData = cloneSyncValue(userCache);
        callbacks.onDataReceived(userCache, { fromCache: true });
      }
      startSync();
    } else {
      currentUser = null;
      if (dbListenerRef) {
        off(dbListenerRef);
        dbListenerRef = null;
      }

      if (localMode) {
        const localData = loadLocalCache('local') || {
          tasks: [],
          done: [],
          masters: getDefaultMasters(),
          settings: { sortKey: 'deadline', manualOrder: [] },
        };
        callbacks.onAuthChange({ user: null, localMode: true });
        callbacks.onDataReceived(localData, { fromCache: true });
        callbacks.onSyncStatus('local');
      } else {
        callbacks.onAuthChange({ user: null, localMode: false });
        callbacks.onSyncStatus('offline');
      }
    }
  });
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  return signInWithPopup(auth, provider);
}

export async function signOutUser() {
  if (dbListenerRef) {
    off(dbListenerRef);
    dbListenerRef = null;
  }
  setLocalModeEnabled(false);
  if (currentUser) {
    await fbSignOut(auth);
  } else {
    callbacks.onAuthChange({ user: null, localMode: false });
    callbacks.onSyncStatus('offline');
  }
}

export function enterLocalMode() {
  setLocalModeEnabled(true);
  const localData = loadLocalCache('local') || {
    tasks: [],
    done: [],
    masters: getDefaultMasters(),
    settings: { sortKey: 'deadline', manualOrder: [] },
  };
  saveLocalCache('local', localData);
  callbacks.onAuthChange({ user: null, localMode: true });
  callbacks.onDataReceived(localData, { fromCache: true });
  callbacks.onSyncStatus('local');
}

// ----------------------------------------------------------------
// Firebase 同期
// ----------------------------------------------------------------
function getUserRef() {
  return ref(database, 'users/' + currentUser.uid);
}

function startSync() {
  if (dbListenerRef) off(dbListenerRef);
  dbListenerRef = getUserRef();
  callbacks.onSyncStatus(navigator.onLine ? 'pending' : 'offline');

  onValue(
    dbListenerRef,
    (snapshot) => {
      const data = snapshot.val();

      if (!data) {
        const initial = {
          tasks: [],
          done: [],
          masters: getDefaultMasters(),
          settings: { sortKey: 'deadline', manualOrder: [] },
        };
        lastSyncedData = cloneSyncValue(initial);
        saveLocalCache(currentUser.uid, initial);
        callbacks.onDataReceived(initial, { fromCache: false, isInitial: true });
        writeToFirebase();
        return;
      }

      // 自分の書き込みへの折り返しはスキップ
      if (data._ver && data._ver === myWriteVersion) {
        callbacks.onSyncStatus('ok');
        return;
      }

      const normalized = {
        tasks: Array.isArray(data.tasks) ? data.tasks : [],
        done: Array.isArray(data.done) ? data.done : [],
        masters: Array.isArray(data.masters) ? data.masters : getDefaultMasters(),
        settings: data.settings || { sortKey: 'deadline', manualOrder: [] },
      };
      if (!Array.isArray(normalized.settings.manualOrder)) {
        normalized.settings.manualOrder = [];
      }

      lastSyncedData = cloneSyncValue(normalized);
      saveLocalCache(currentUser.uid, normalized);

      const needSave = callbacks.onDataReceived(normalized, { fromCache: false });
      if (needSave) {
        writeToFirebase();
      } else {
        callbacks.onSyncStatus('ok');
      }
    },
    (e) => {
      console.error('Firebase read error:', e);
      callbacks.onSyncStatus('offline');
    }
  );
}

export function scheduleSave() {
  const snapshot = callbacks.getSnapshot();
  if (currentUser) {
    saveLocalCache(currentUser.uid, snapshot);
    callbacks.onSyncStatus(navigator.onLine ? 'pending' : 'offline');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(writeToFirebase, 300);
  } else if (localMode) {
    saveLocalCache('local', snapshot);
    callbacks.onSyncStatus('local');
  }
}

export function writeToFirebase() {
  const localData = callbacks.getSnapshot();
  if (!currentUser) {
    if (localMode) {
      saveLocalCache('local', localData);
      callbacks.onSyncStatus('local');
    }
    return;
  }

  saveLocalCache(currentUser.uid, localData);
  if (!navigator.onLine) {
    callbacks.onSyncStatus('offline');
    return;
  }

  const ver = genId();
  myWriteVersion = ver;
  const baseData = lastSyncedData || { tasks: [], done: [], masters: [], settings: {} };

  runTransaction(getUserRef(), (remoteData) => {
    if (!remoteData) {
      return stripUndefined({
        tasks: localData.tasks,
        done: localData.done,
        masters: localData.masters,
        settings: localData.settings,
        updatedAt: new Date().toISOString(),
        _ver: ver,
      });
    }

    const merged = { ...remoteData };
    merged.tasks = mergeCollection(remoteData.tasks, localData.tasks, baseData.tasks, 'id');
    merged.done = mergeCollection(remoteData.done, localData.done, baseData.done, 'id');
    merged.masters = mergeCollection(
      remoteData.masters,
      localData.masters,
      baseData.masters,
      'name'
    );
    if (!sameSyncValue(localData.settings, baseData.settings)) {
      merged.settings = localData.settings;
    }
    merged.updatedAt = new Date().toISOString();
    merged._ver = ver;
    return stripUndefined(merged);
  })
    .then((result) => {
      if (result && result.snapshot && result.snapshot.val()) {
        const val = result.snapshot.val();
        lastSyncedData = {
          tasks: Array.isArray(val.tasks) ? val.tasks : [],
          done: Array.isArray(val.done) ? val.done : [],
          masters: Array.isArray(val.masters) ? val.masters : getDefaultMasters(),
          settings: val.settings || { sortKey: 'deadline', manualOrder: [] },
        };
        saveLocalCache(currentUser.uid, lastSyncedData);
      } else {
        lastSyncedData = cloneSyncValue(localData);
      }
      callbacks.onSyncStatus('ok');
    })
    .catch((e) => {
      console.error('write error:', e);
      callbacks.onSyncStatus('offline');
      myWriteVersion = null;
    });
}
