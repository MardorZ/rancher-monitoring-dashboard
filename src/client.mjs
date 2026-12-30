import { clusterPath, discover, routeFor } from './discovery.mjs';
import { snapshotQuery, historyQuery, unpack, unpackHistory } from './metrics.mjs';

export async function readJson(path, signal) {
  const local = new AbortController();
  const cancel = () => local.abort();
  const timer = setTimeout(cancel, 12000);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    const res = await fetch(path, {
      method: 'GET', signal: local.signal, credentials: 'same-origin', mode: 'same-origin',
      cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' }
    });
    if (!res.ok) {
      const error = new Error([401, 403].includes(res.status) ? 'Zugriff verweigert' : 'HTTP ' + res.status);
      error.status = res.status;
      throw error;
    }
    return await res.json();
  } catch (e) {
    if (e.status) throw e;
    throw new Error(local.signal.aborted ? 'Zeitüberschreitung' : 'Keine gültige API-Antwort');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// Work exclusively through the logged-in Rancher browser session.
export function createClient(get = readJson) {
  const cache = new Map(), history = new Map();
  async function clusters(signal) {
    const { data, pagination } = await get('/v1/management.cattle.io.clusters?limit=-1', signal);
    if (!Array.isArray(data) || pagination?.next) throw new Error('Unvollständige Clusterliste');
    return data.map(c => {
      const id = c.metadata?.name || c.id;
      clusterPath(id);
      return { id, name: c.spec?.displayName || c.name || id };
    });
  }
  async function findGrafana(base, services, signal) {
    if (!services.length) return null;
    // Query only routing resources we can read. A missing CRD is normal.
    for (const resource of ['networking.k8s.io/v1/ingresses','traefik.io/v1alpha1/ingressroutes','gateway.networking.k8s.io/v1/httproutes']) {
      signal?.throwIfAborted();
      try {
        const { items } = await get(base + '/apis/' + resource, signal);
        for (const service of services) {
          const href = routeFor(service, items || []);
          if (href) return { ...service, href, source: 'HTTPS-Route' };
        }
      } catch { /* Optional, use the service proxy below. */ }
    }
    return { ...services[0], href: services[0].proxy, source: 'Rancher-Proxy' };
  }

  async function inspect(id, signal, force) {
    const old = cache.get(id);
    if (!force && old && Date.now() - old.time < 300000) return old;
    const base = clusterPath(id);
    const { items } = await get(base + '/api/v1/services', signal);
    if (!Array.isArray(items)) throw new Error('Service-Liste fehlt');
    const { backends, grafanas } = discover(id, items);
    const grafana = await findGrafana(base, grafanas, signal);
    const result = { backends, grafana, time: Date.now() };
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
      const { backends, grafana } = await inspect(id, signal, force);
      row.grafana = grafana;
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
  return { clusters, read };
}

export async function runPool(items, work, signal) {
  let index = 0;
  async function worker() {
    while (index < items.length && !signal?.aborted) await work(items[index++]);
  }
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
}
