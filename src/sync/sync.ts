// 동기화: 어댑터 인터페이스 + Noop / REST / Mock, outbox 전송, pull 병합
// 규격: docs/sync-api.yaml
import { getAll, del, put, get } from '../db/idb';
import { OutboxItem, Measurement, Attachment } from '../db/types';
import { getSettings, saveSettings } from '../db/repo';

export interface PushItem { entity: string; id: string; op: 'upsert'; payload: any; updatedAt: number }
export interface PushResult { accepted: string[]; rejected: { id: string; reason: string }[] }
export interface PullResult { items: PushItem[]; nextCursor: string }

export interface SyncAdapter {
  readonly name: string;
  push(deviceId: string, items: PushItem[]): Promise<PushResult>;
  pull(since: string): Promise<PullResult>;
  putBlob?(id: string, blob: Blob): Promise<void>;
}

export class NoopAdapter implements SyncAdapter {
  readonly name = 'noop';
  async push(): Promise<PushResult> {
    throw new Error('서버가 설정되지 않았습니다. 설정 > 동기화에서 서버 주소를 입력하세요.');
  }
  async pull(): Promise<PullResult> {
    return { items: [], nextCursor: '' };
  }
}

export class RestAdapter implements SyncAdapter {
  readonly name = 'rest';
  constructor(private base: string, private token: string) {}
  private headers(json = true): HeadersInit {
    const h: Record<string, string> = {};
    if (json) h['Content-Type'] = 'application/json';
    if (this.token) h['Authorization'] = `Bearer ${this.token}`;
    return h;
  }
  private url(p: string) {
    return this.base.replace(/\/+$/, '') + p;
  }
  async push(deviceId: string, items: PushItem[]): Promise<PushResult> {
    const r = await fetch(this.url('/api/v1/sync/push'), {
      method: 'POST', headers: this.headers(), body: JSON.stringify({ deviceId, items }),
    });
    if (!r.ok) throw new Error(`push 실패 HTTP ${r.status}`);
    return r.json();
  }
  async pull(since: string): Promise<PullResult> {
    const r = await fetch(this.url(`/api/v1/sync/pull?since=${encodeURIComponent(since)}`), { headers: this.headers(false) });
    if (!r.ok) throw new Error(`pull 실패 HTTP ${r.status}`);
    return r.json();
  }
  async putBlob(id: string, blob: Blob): Promise<void> {
    const r = await fetch(this.url(`/api/v1/blobs/${encodeURIComponent(id)}`), {
      method: 'PUT', headers: { ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), 'Content-Type': blob.type || 'application/octet-stream' }, body: blob,
    });
    if (!r.ok) throw new Error(`blob 업로드 실패 HTTP ${r.status}`);
  }
}

/** 개발·테스트용 메모리 서버 (멱등 push, 커서 pull) */
export class MockAdapter implements SyncAdapter {
  readonly name = 'mock';
  store = new Map<string, PushItem & { seq: number }>();
  seq = 0;
  async push(_d: string, items: PushItem[]): Promise<PushResult> {
    for (const it of items) {
      const prev = this.store.get(it.entity + ':' + it.id);
      if (!prev || prev.updatedAt <= it.updatedAt) this.store.set(it.entity + ':' + it.id, { ...it, seq: ++this.seq });
    }
    return { accepted: items.map((i) => i.id), rejected: [] };
  }
  async pull(since: string): Promise<PullResult> {
    const s = Number(since || 0);
    const items = [...this.store.values()].filter((i) => i.seq > s).sort((a, b) => a.seq - b.seq);
    return { items, nextCursor: String(this.seq) };
  }
  async putBlob() { /* noop */ }
}

/**
 * 앱을 연 서버가 동기화 API를 제공하면(사내 서버) 동기화 주소를 그 서버로 자동 설정 (§21).
 * 동기화 주소가 이미 있으면 건드리지 않는다. 오프라인·404(github.io)면 조용히 넘어간다.
 */
export async function autoConfigSync(): Promise<boolean> {
  try {
    const s = await getSettings();
    if (s.syncUrl || !location.protocol.startsWith('http') || location.hostname.endsWith('github.io')) return false;
    const r = await fetch('./api/v1/config', { cache: 'no-store' });
    if (!r.ok) return false;
    const c = await r.json();
    if (!c || c.sync !== true || c.syncUrl !== 'same-origin') return false;
    const base = new URL('.', location.href).href.replace(/\/+$/, '');
    await saveSettings({ syncUrl: base });
    return true;
  } catch {
    return false;
  }
}

export async function currentAdapter(): Promise<SyncAdapter> {
  const s = await getSettings();
  if (s.syncUrl === 'mock:') return mockSingleton;
  if (s.syncUrl) return new RestAdapter(s.syncUrl, s.syncToken);
  return new NoopAdapter();
}
const mockSingleton = new MockAdapter();

const ENTITY_STORE: Record<string, any> = {
  hull: 'hulls', block: 'blocks', piece: 'pieces', measurement: 'measurements',
  calibration: 'calibrations', device: 'devices',
};

export async function pendingCount(): Promise<number> {
  return (await getAll<OutboxItem>('outbox')).length;
}

let syncing = false;
export async function runSync(deviceId: string): Promise<{ pushed: number; pulled: number; error?: string }> {
  if (syncing) return { pushed: 0, pulled: 0, error: '이미 동기화 중' };
  syncing = true;
  let pushed = 0, pulled = 0;
  try {
    const adapter = await currentAdapter();
    const outbox = (await getAll<OutboxItem>('outbox')).sort((a, b) => a.createdAt - b.createdAt);
    for (let i = 0; i < outbox.length; i += 100) {
      const batch = outbox.slice(i, i + 100);
      const items: PushItem[] = batch.map((o) => ({ entity: o.entity, id: o.entityId, op: o.op, payload: o.payload, updatedAt: o.updatedAt }));
      let res: PushResult;
      try {
        res = await adapter.push(deviceId, items);
      } catch (e: any) {
        for (const o of batch) { o.attempts++; o.lastError = String(e?.message ?? e); await put('outbox', o); }
        throw e;
      }
      const acc = new Set(res.accepted);
      for (const o of batch) {
        if (acc.has(o.entityId)) {
          if (o.entity === 'attachment' && adapter.putBlob) {
            const a = await get<Attachment>('attachments', o.entityId);
            if (a) { await adapter.putBlob(a.id, a.blob); a.syncState = 'SYNCED'; await put('attachments', a); }
          }
          await del('outbox', o.id);
          if (o.entity === 'measurement') {
            const m = await get<Measurement>('measurements', o.entityId);
            if (m) { m.syncState = 'SYNCED'; await put('measurements', m); }
          }
          pushed++;
        } else {
          const rej = res.rejected.find((r) => r.id === o.entityId);
          o.attempts++; o.lastError = rej?.reason ?? 'rejected';
          await put('outbox', o);
          if (o.entity === 'measurement') {
            const m = await get<Measurement>('measurements', o.entityId);
            if (m) { m.syncState = 'ERROR'; await put('measurements', m); }
          }
        }
      }
    }
    // pull 병합: 측정은 없을 때만 추가(불변), 마스터는 updatedAt 최신 우선
    const s = await getSettings();
    const pr = await adapter.pull(s.syncCursor);
    for (const it of pr.items) {
      const store = ENTITY_STORE[it.entity];
      if (!store) continue;
      const local: any = await get(store, it.id);
      if (it.entity === 'measurement') {
        if (!local) { await put(store, { ...it.payload, syncState: 'SYNCED' }); pulled++; }
      } else if (!local || (local.updatedAt ?? local.createdAt ?? 0) < it.updatedAt) {
        await put(store, it.payload); pulled++;
      }
    }
    await saveSettings({ syncCursor: pr.nextCursor || s.syncCursor, lastSyncAt: Date.now() });
    return { pushed, pulled };
  } catch (e: any) {
    return { pushed, pulled, error: String(e?.message ?? e) };
  } finally {
    syncing = false;
  }
}
