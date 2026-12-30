// Only these definitions block a new installation. Other members of the
// same API group provide context, but must never trigger the block alone.
const groups = [
  { title:'VictoriaMetrics', group:'operator.victoriametrics.com', blockers:['vmclusters','vmsingles'] },
  { title:'Prometheus', group:'monitoring.coreos.com', blockers:['prometheuses'] }
];

export function crdConflicts(definitions) {
  const conflicts = [];
  for (const {title,group,blockers} of groups) {
    const rows = [];
    for (const {metadata:m} of definitions) {
      const [plural,...suffix] = m.name.split('.');
      if (suffix.join('.') !== group || !/^[a-z][a-z0-9-]*$/.test(plural)) continue;
      const annotations = m.annotations || {};
      rows.push({ name:m.name, plural, blocking:blockers.includes(plural),
        release:annotations['meta.helm.sh/release-name'], namespace:annotations['meta.helm.sh/release-namespace'] });
    }
    if (rows.some(r=>r.blocking)) {
      rows.sort((a,b)=>Number(b.blocking)-Number(a.blocking) || a.name.localeCompare(b.name));
      conflicts.push({ title, group, rows });
    }
  }
  return conflicts;
}

// Discover one served version per kind. CRDs in the same group can have
// different versions. Querying every version would count resources twice.
async function endpoints({group,rows}, get) {
  const result = new Map();
  const base = '/apis/' + group;
  const api = await get(base);
  for (const {version} of api.versions || []) {
    if (!/^[a-z][a-z0-9-]*$/.test(version)) continue;
    const prefix = base + '/' + version;
    const discovery = await get(prefix);
    for (const {name, namespaced} of discovery.resources || []) {
      if (!result.has(name) && rows.some(r=>r.plural === name)) {
        result.set(name,{path:prefix+'/'+name,namespaced});
      }
    }
    if (rows.every(r=>result.has(r.plural))) break;
  }
  return result;
}

function unavailable(e) {
  return { problem:e?.status === 403 ? 'Access denied' : 'Usage unavailable' };
}

async function usage(endpoint,get,metadata) {
  if (!endpoint) return unavailable();
  try {
    const data = await get(endpoint.path+'?limit=100', metadata);
    if (data.kind !== 'PartialObjectMetadataList' || !(Array.isArray(data.items) || data.items === null)) return unavailable();
    const items = data.items || [];
    const namespaces = new Set();
    if (endpoint.namespaced) {
      for (const item of items) {
        if (!item.metadata?.namespace) return unavailable();
        namespaces.add(item.metadata.namespace);
      }
    }
    return { count:items.length, namespaces:[...namespaces].sort(), partial:!!data.metadata?.continue };
  } catch (e) { return unavailable(e); }
}

export async function inspectUsage(conflicts, get, metadata, signal) {
  // Diagnostics are read-only and optional. A failed or partial lookup must
  // never clear a conflict or imply that deleting a CRD would be safe.
  for (const entry of conflicts) {
    if (signal.aborted) return;
    let urls;
    try { urls = await endpoints(entry,get); }
    catch (e) {
      for (const row of entry.rows) row.usage = unavailable(e);
      continue;
    }
    const queue = entry.rows.slice();
    async function worker() {
      while (queue.length && !signal.aborted) {
        const row = queue.shift();
        row.usage = await usage(urls.get(row.plural),get,metadata);
      }
    }
    await Promise.all(Array.from({length:3},worker));
  }
}

export function usageSummary(rows) {
  const checked = rows.filter(r=>r.usage);
  const incomplete = checked.filter(r=>r.usage.problem || r.usage.partial);
  const total = checked.reduce((sum,r)=>sum+(r.usage.count || 0),0);
  const namespaces = [...new Set(checked.flatMap(r=>r.usage.namespaces || []))].sort();
  if (checked.length < rows.length) return 'Checking usage ('+checked.length+'/'+rows.length+')…';
  const note = incomplete.length ? 'Usage check incomplete for '+incomplete.length+' of '+rows.length+' CRDs.' : '';
  if (!total) return note || 'No custom resources found across '+rows.length+(rows.length === 1 ? ' CRD.' : ' CRDs.');
  return (note ? note+' At least ' : '') + total + (total === 1 ? ' resource' : ' resources') +
    (namespaces.length ? ' in '+namespaces.join(', ') : ' at cluster scope') + '.';
}
