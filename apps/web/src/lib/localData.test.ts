import { describe, expect, it } from 'vitest';
import { purgePersonalStorage } from './localData';

function fakeStorage(init: Record<string, string>): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}
const keys = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i)!).sort();

describe('purgePersonalStorage', () => {
  it('removes everything personal and keeps only device-level entries', () => {
    const local = fakeStorage({
      'app.settings.v1': JSON.stringify({ timeZone: 'Europe/Paris', defaultGroupIds: ['g1'], notifications: { dailyReminder: true }, reader: { theme: 'dark', fontSize: 18 } }),
      'app.tracker.v1': '{"uid":"u1","sitting":{}}',
      'app.tracker.pending.v1': '{"uid":"u1","sum":{}}',
      'app.reader.pos': '{"book":"JHN","chapter":3}',
      'app.reader.history': '["JHN.3"]',
      'app.stopwatch.v1': '{}',
      'app.prayer.anonymous': '1',
      'app.pushEnabled': '1',
      'app.somethingAddedLater': 'x',
      'app.deviceId': 'device-1',
      'app.bible.downloaded': '{"kjv":"1"}',
      'app.bible.remote': '[{"id":"NIV","name":"New International Version"}]',
      'firebase:authUser:key:[DEFAULT]': 'sdk',
    });
    const session = fakeStorage({ 'app.planRead': '{}', 'claimsSynced:u1': '1', 'app.pendingInvite': 'CODE', 'firebase:pendingRedirect': 'sdk' });
    purgePersonalStorage(local, session);
    expect(keys(local)).toEqual(['app.bible.downloaded', 'app.deviceId', 'app.settings.v1', 'firebase:authUser:key:[DEFAULT]']);
    expect(JSON.parse(local.getItem('app.settings.v1')!)).toEqual({ reader: { theme: 'dark', fontSize: 18 } });
    expect(keys(session)).toEqual(['app.pendingInvite', 'firebase:pendingRedirect']);
  });

  it('leaves no settings behind when there were none or they were unreadable', () => {
    const local = fakeStorage({ 'app.settings.v1': '{not json' });
    purgePersonalStorage(local, fakeStorage({}));
    expect(keys(local)).toEqual([]);
  });
});
