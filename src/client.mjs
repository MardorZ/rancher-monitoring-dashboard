import { clusterPath, discover } from './discovery.mjs';
import { snapshotQuery, historyQuery, unpack, unpackHistory } from './metrics.mjs';

// Read just enough of a VictoriaMetrics process's own exposition to identify it.
// The Prometheus compatibility API can return a synthetic Prometheus version.
export async function vmVersion(response) {
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let tail = '', bytes = 0;
  try {
    while (bytes < 4 * 1024 * 1024) {
      const { value, done } = await reader.read();
      bytes += value?.length || 0;
      const lines = (tail + decoder.decode(value, {stream:!done})).split('\n');
      if (!done) tail = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('vm_app_version{') || !/\bversion="(?:victoria-metrics|vmselect)-/.test(line)) continue;
        return line.match(/\bshort_version="([^"]+)"/)?.[1];
      }
      if (done || tail.length > 65536) break;
    }
  } finally { await reader.cancel(); }
}

export async function readJson(path, signal, parse) {
  const local = new AbortController();
  const cancel = () => local.abort();
  const timer = setTimeout(cancel, 12000);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    const res = await fetch(path, {
      method: 'GET', signal: local.signal, credentials: 'same-origin', mode: 'same-origin',
      cache: 'no-store', redirect: 'error', headers: { Accept: parse ? 'text/plain' : 'application/json' }
    });
    if (!res.ok) {
      const error = new Error([401, 403].includes(res.status) ? 'Access denied' : 'HTTP ' + res.status);
      error.status = res.status;
      throw error;
    }
    return await (parse ? parse(res) : res.json());
  } catch (e) {
    if (e.status) throw e;
    throw new Error(local.signal.aborted ? 'Request timed out' : 'Invalid API response');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// Work exclusively through the logged-in Rancher browser session.
export function createClient(get = readJson) {
  const cache = new Map(), history = new Map(), versions = new Map();
  async function version(backend, signal) {
    const key = backend.proxy;
    const old = versions.get(key);
    if (old && Date.now() - old.time < 300000) return old.value;
    const value = (async () => {
      const raw = backend.kind === 'prometheus'
        ? (await get(backend.api + 'status/buildinfo', signal))?.data?.version
        : await get(backend.proxy + 'metrics', signal, vmVersion);
      if (typeof raw === 'string' && /^v?\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(raw)) return 'v' + raw.replace(/^v/, '');
    })().catch(() => undefined);
    versions.set(key, { value, time:Date.now() });
    return value;
  }
  async function clusters(signal) {
    const { data, pagination } = await get('/v1/management.cattle.io.clusters?limit=-1', signal);
    if (!Array.isArray(data) || pagination?.next) throw new Error('Incomplete cluster list');
    return data.map(c => {
      const id = c.metadata?.name || c.id;
      clusterPath(id);
      const version = c.status?.version;
      const gitVersion = typeof version === 'string' ? version : typeof version?.gitVersion === 'string' ? version.gitVersion : undefined;
      return { id, name: c.spec?.displayName || c.name || id, gitVersion };
    });
  }
  async function inspect(id, signal, force) {
    const old = cache.get(id);
    if (!force && old && Date.now() - old.time < 300000) return old;
    const base = clusterPath(id);
    const { items } = await get(base + '/api/v1/services', signal);
    if (!Array.isArray(items)) throw new Error('Missing service list');
    const result = { backends: discover(id, items), time: Date.now() };
    cache.set(id, result);
    return result;
  }

  async function series(id, service, hours, signal, force) {
    const step = hours * 120;
    const end = Math.floor(Date.now() / 1000 / step) * step;
    const start = end - 30 * step;
    const key = [service.key, hours, end].join('|');
    const old = history.get(id);
    if (!force && old?.key === key) return old.values;
    const query = new URLSearchParams({ query: historyQuery, start, end, step, timeout: '10s' });
    const data = await get(service.api + 'query_range?' + query, signal);
    const values = unpackHistory(data, start, step, 31);
    history.set(id, { key, values });
    return values;
  }

  async function read(cluster, { signal, hours = 1, force = false } = {}) {
    const { id } = cluster;
    const row = { ...cluster, metrics: {}, alerts: [], history: {} };
    try {
      const { backends } = await inspect(id, signal, force);
      if (!backends.length) return { ...row, state: 'absent' };
      let issue, empty;
      const query = new URLSearchParams({ query: snapshotQuery, timeout: '10s' });
      for (const backend of backends.slice(0, 4)) {
        signal?.throwIfAborted();
        try {
          const result = unpack(await get(backend.api + 'query?' + query, signal));
          const sample = { ...row, backend, ...result, sampled: Date.now() };
          if (!Object.keys(result.metrics).length) {
            empty ||= { ...sample, state: 'empty' };
            continue;
          }
          if (result.metrics.cpu != null || result.metrics.ram != null) {
            try {
              sample.history = await series(id, backend, hours, signal, force);
            } catch { sample.historyUnavailable = true; }
          }
          return { ...sample, state: 'live' };
        } catch (e) {
          issue ||= { ...row, backend, state: 'error', error: e.message };
        }
      }
      cache.delete(id);
      return empty || issue;
    } catch (e) {
      return { ...row, state: 'error', error: e.message };
    }
  }
  return { clusters, read, version };
}

export async function runPool(items, work, signal) {
  let index = 0;
  async function worker() {
    while (index < items.length && !signal?.aborted) await work(items[index++]);
  }
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
}
