import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeCollection } from '../js/syncMerge.js';

test('mergeCollection: combines concurrent additions from remote and local', () => {
  const base = [{ id: '1', name: 'A' }];
  const remote = [{ id: '1', name: 'A' }, { id: '2', name: 'B' }];
  const local = [{ id: '1', name: 'A' }, { id: '3', name: 'C' }];

  const merged = mergeCollection(remote, local, base, 'id');
  assert.deepEqual(
    merged.map((x) => x.id).sort(),
    ['1', '2', '3']
  );
});

test('mergeCollection: propagates local deletions without clobbering remote additions', () => {
  const base = [{ id: '1', name: 'A' }, { id: '2', name: 'B' }];
  const remote = [{ id: '1', name: 'A' }, { id: '2', name: 'B' }, { id: '3', name: 'C' }];
  const local = [{ id: '1', name: 'A' }];

  const merged = mergeCollection(remote, local, base, 'id');
  assert.deepEqual(
    merged.map((x) => x.id).sort(),
    ['1', '3']
  );
});

test('mergeCollection: preserves master identity across rename via id key', () => {
  const base = [{ id: 'm1', name: 'OldName', deadlineTime: '04:00' }];
  const remote = [
    { id: 'm1', name: 'OldName', deadlineTime: '04:00' },
    { id: 'm2', name: 'OtherGame', deadlineTime: '05:00' },
  ];
  const local = [{ id: 'm1', name: 'NewName', deadlineTime: '04:00' }];

  const merged = mergeCollection(remote, local, base, 'id', 'name');
  assert.equal(merged.length, 2);
  assert.equal(merged.find((m) => m.id === 'm1').name, 'NewName');
  assert.equal(merged.find((m) => m.id === 'm2').name, 'OtherGame');
});

test('mergeCollection: preserves local reordering of masters', () => {
  const base = [{ id: 'm1', name: 'A' }, { id: 'm2', name: 'B' }, { id: 'm3', name: 'C' }];
  const remote = [{ id: 'm1', name: 'A' }, { id: 'm2', name: 'B' }, { id: 'm3', name: 'C' }];
  const local = [{ id: 'm3', name: 'C' }, { id: 'm1', name: 'A' }, { id: 'm2', name: 'B' }];

  const merged = mergeCollection(remote, local, base, 'id', 'name');
  assert.deepEqual(
    merged.map((m) => m.id),
    ['m3', 'm1', 'm2']
  );
});
