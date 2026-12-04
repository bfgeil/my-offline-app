// ================================================================
// ローカルキャッシュ & Firebase Realtime Database 同期（動的ロード・完全オフライン耐性）
// ================================================================

import { cleanTaskForSync, genId, getDefaultMasters, stripUndefined } from './utils.js';
import { cloneSyncValue, sameSyncValue, mergeCollection } from './syncMerge.js';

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

// 動的ロードされる Firebase SDK ハンドル
let fb = null; // { auth, database, GoogleAuthProvider, signInWithPopup, fbSignOut, onAuthStateChanged, ref, runTransaction, onValue, off }
let fbLoadPromise = null;
let authListenerBound = false;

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

function defaultSettings() {
  return { sortKey: 'deadline', viewMode: 'card', manualOrder: [], templates: [] };
}

function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? { ...defaultSettings(), ...raw } : defaultSettings();
  if (!['card', 'compact'].includes(s.viewMode)) s.viewMode = 'card';
  if (!Array.isArray(s.manualOrder)) s.manualOrder = [];
  if (!Array.isArray(s.templates)) s.templates = [];
  return s;
}

// ----------------------------------------------------------------
// Firebase SDK 動的ロード（オフライン起動でも落ちないようにする）
// ----------------------------------------------------------------
async function ensureFirebaseLoaded() {
  if (fb) return fb;
  if (fbLoadPromise) return fbLoadPromise;

  fbLoadPromise = (async () => {
    try {
      const [appMod, authMod, dbMod] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js'),
        import('https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js'),
      ]);
      const app = appMod.initializeApp(firebaseConfig);
      fb = {
        auth: authMod.getAuth(app),
        database: dbMod.getDatabase(app),
        GoogleAuthProvider: authMod.GoogleAuthProvider,
        signInWithPopup: authMod.signInWithPopup,
        signInWithRedirect: authMod.signInWithRedirect,
        getRedirectResult: authMod.getRedirectResult,
        fbSignOut: authMod.signOut,
        onAuthStateChanged: authMod.onAuthStateChanged,
        ref: dbMod.ref,
        runTransaction: dbMod.runTransaction,
        onValue: dbMod.onValue,
        off: dbMod.off,
      };
      return fb;
    } catch (err) {
      console.warn('Firebase SDK could not be loaded (likely offline):', err);
      fbLoadPromise = null;
      return null;
    }
  })();

  return fbLoadPromise;
}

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
      settings: normalizeSettings(parsed.settings),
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

export function makeSyncSnapshot(tasks, doneTasks, masters, settings) {
  return {
    tasks: cloneSyncValue(tasks.map(cleanTaskForSync)),
    done: cloneSyncValue(doneTasks),
    masters: cloneSyncValue(masters),
    settings: cloneSyncValue(normalizeSettings(settings)),
  };
}

// ----------------------------------------------------------------
// 初期化・認証
// ----------------------------------------------------------------
async function bindFirebaseAuthIfReady() {
  if (authListenerBound) return true;
  const loaded = await ensureFirebaseLoaded();
  if (!loaded) return false;
  authListenerBound = true;

  // リダイレクト認証の結果を静かに回収
  if (loaded.getRedirectResult) {
    loaded.getRedirectResult(loaded.auth).catch((err) => {
      if (err && err.code !== 'auth/popup-closed-by-user') {
        console.warn('Redirect sign-in check:', err);
      }
    });
  }

  loaded.onAuthStateChanged(loaded.auth, (user) => {
    if (user) {
      currentUser = user;
      setLocalModeEnabled(false);
      callbacks.onAuthChange({ user, localMode: false });

      const userCache = loadLocalCache(user.uid);
      if (userCache) {
        lastSyncedData = cloneSyncValue(userCache);
        callbacks.onDataReceived(userCache, { fromCache: true });
      }
      startSync();
    } else {
      currentUser = null;
      if (dbListenerRef && fb) {
        fb.off(dbListenerRef);
        dbListenerRef = null;
      }

      if (localMode) {
        const localData = loadLocalCache('local') || {
          tasks: [],
          done: [],
          masters: getDefaultMasters(),
          settings: defaultSettings(),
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
  return true;
}

export function initStorage(cbs) {
  callbacks = { ...callbacks, ...cbs };
  localMode = isLocalModeEnabled();

  // オフラインでも即座にキャッシュを描画する
  const lastScope = getLastCachedScope();
  const cached = lastScope ? loadLocalCache(lastScope) : null;
  if (cached) {
    lastSyncedData = cloneSyncValue(cached);
    callbacks.onDataReceived(cached, { fromCache: true });
  }

  // ローカルモードまたはキャッシュがある場合は即時アプリ画面を表示し、オフライン起動を保証
  if (localMode) {
    const localData = cached || loadLocalCache('local') || {
      tasks: [],
      done: [],
      masters: getDefaultMasters(),
      settings: defaultSettings(),
    };
    callbacks.onAuthChange({ user: null, localMode: true });
    callbacks.onDataReceived(localData, { fromCache: true });
    callbacks.onSyncStatus('local');
  } else if (!navigator.onLine && cached) {
    // 以前クラウド利用していたユーザーが完全オフラインで起動した場合もキャッシュを操作可能にする
    callbacks.onAuthChange({ user: null, localMode: true });
    callbacks.onSyncStatus('offline');
  }

  window.addEventListener('online', async () => {
    const ok = await bindFirebaseAuthIfReady();
    if (ok && currentUser) {
      callbacks.onSyncStatus('ok');
      writeToFirebase();
    } else if (localMode) {
      callbacks.onSyncStatus('local');
    }
  });

  window.addEventListener('offline', () => {
    callbacks.onSyncStatus(localMode && !currentUser ? 'local' : 'offline');
  });

  // 非同期で Firebase SDK をロード（失敗してもローカル/オフラインで動作継続）
  bindFirebaseAuthIfReady().then((ok) => {
    if (!ok) {
      if (localMode) {
        callbacks.onSyncStatus('local');
      } else if (cached) {
        callbacks.onAuthChange({ user: null, localMode: true });
        callbacks.onSyncStatus('offline');
      } else {
        callbacks.onAuthChange({ user: null, localMode: false });
        callbacks.onSyncStatus('offline');
      }
    }
  });
}

export async function signInWithGoogle() {
  const loaded = await ensureFirebaseLoaded();
  if (!loaded) {
    throw new Error('オフラインのためGoogleログインに接続できません');
  }
  await bindFirebaseAuthIfReady();
  const provider = new loaded.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  // スタンドアロンPWA環境ではポップアップがCOOP/OS制約で不安定なためリダイレクトを使用
  const isStandalone =
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;

  if (isStandalone && loaded.signInWithRedirect) {
    return loaded.signInWithRedirect(loaded.auth, provider);
  }

  try {
    return await loaded.signInWithPopup(loaded.auth, provider);
  } catch (err) {
    const code = err && err.code ? err.code : '';
    // ユーザーキャンセルはエラー扱いしない
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return null;
    }
    // ポップアップブロック・COOP制約時はリダイレクトへ自動フォールバック
    if (
      loaded.signInWithRedirect &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/internal-error')
    ) {
      return loaded.signInWithRedirect(loaded.auth, provider);
    }
    throw err;
  }
}

export async function signOutUser() {
  if (dbListenerRef && fb) {
    fb.off(dbListenerRef);
    dbListenerRef = null;
  }
  setLocalModeEnabled(false);
  if (currentUser && fb) {
    await fb.fbSignOut(fb.auth);
  } else {
    currentUser = null;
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
    settings: defaultSettings(),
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
  return fb.ref(fb.database, 'users/' + currentUser.uid);
}

function startSync() {
  if (!fb || !currentUser) return;
  if (dbListenerRef) fb.off(dbListenerRef);
  dbListenerRef = getUserRef();
  callbacks.onSyncStatus(navigator.onLine ? 'pending' : 'offline');

  fb.onValue(
    dbListenerRef,
    (snapshot) => {
      const data = snapshot.val();

      if (!data) {
        const initial = {
          tasks: [],
          done: [],
          masters: getDefaultMasters(),
          settings: defaultSettings(),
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
        settings: normalizeSettings(data.settings),
      };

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
  } else {
    const scope = localMode ? 'local' : getLastCachedScope() || 'local';
    saveLocalCache(scope, snapshot);
    callbacks.onSyncStatus(localMode ? 'local' : 'offline');
  }
}

export function writeToFirebase() {
  const localData = callbacks.getSnapshot();
  if (!currentUser || !fb) {
    const scope = localMode ? 'local' : getLastCachedScope() || 'local';
    saveLocalCache(scope, localData);
    callbacks.onSyncStatus(localMode ? 'local' : 'offline');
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

  fb.runTransaction(getUserRef(), (remoteData) => {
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
      'id',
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
          settings: normalizeSettings(val.settings),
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
