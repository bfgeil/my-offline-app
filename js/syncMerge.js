// ================================================================
// 同期用コレクション差分マージ（純粋関数・単体テスト対象）
// ================================================================

export function cloneSyncValue(value) {
  return JSON.parse(JSON.stringify(value));
}

export function sameSyncValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function itemKey(item, key, fallbackKey) {
  if (!item || typeof item !== 'object') return null;
  if (item[key] != null && item[key] !== '') return String(item[key]);
  if (fallbackKey && item[fallbackKey] != null && item[fallbackKey] !== '') {
    return String(item[fallbackKey]);
  }
  return null;
}

export function mapByKey(list, key, fallbackKey = null) {
  const map = {};
  (list || []).forEach((item) => {
    const k = itemKey(item, key, fallbackKey);
    if (k !== null) map[k] = item;
  });
  return map;
}

/**
 * 3-way merge (remote, local, base)
 * - base にあって local にない要素は削除されたとみなし remote からも削除
 * - local で新規追加または変更された要素で remote を上書き
 * - 順序は local が変更されていれば local の順序をベースにし、remote のみにある新規要素を末尾に追加
 */
export function mergeCollection(remoteList, localList, baseList, key, fallbackKey = null) {
  const remoteMap = mapByKey(remoteList, key, fallbackKey);
  const baseMap = mapByKey(baseList, key, fallbackKey);
  const localMap = mapByKey(localList, key, fallbackKey);

  const resultMap = { ...remoteMap };

  Object.keys(baseMap).forEach((id) => {
    if (!localMap[id]) delete resultMap[id];
  });

  Object.keys(localMap).forEach((id) => {
    if (!baseMap[id] || !sameSyncValue(localMap[id], baseMap[id])) {
      resultMap[id] = localMap[id];
    }
  });

  // 順序を保持する：local の順序をベースに、remote 側で追加された要素を末尾に結合
  const localKeys = (localList || [])
    .map((item) => itemKey(item, key, fallbackKey))
    .filter((k) => k !== null && k in resultMap);

  const seen = new Set();
  const ordered = [];

  // local の順序が変わっている場合は local 順を優先、変わっていなければ remote 順を優先
  const baseKeys = (baseList || []).map((item) => itemKey(item, key, fallbackKey)).filter(Boolean);
  const orderChangedLocally = !sameSyncValue(localKeys, baseKeys.filter((k) => k in resultMap));

  const primaryOrder = orderChangedLocally
    ? localKeys
    : (remoteList || []).map((item) => itemKey(item, key, fallbackKey)).filter((k) => k !== null && k in resultMap);

  primaryOrder.forEach((k) => {
    if (!seen.has(k) && k in resultMap) {
      seen.add(k);
      ordered.push(resultMap[k]);
    }
  });

  Object.keys(resultMap).forEach((k) => {
    if (!seen.has(k)) {
      seen.add(k);
      ordered.push(resultMap[k]);
    }
  });

  return ordered;
}
