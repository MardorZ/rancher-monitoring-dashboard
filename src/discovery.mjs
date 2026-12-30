const dns = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const byScore = (a, b) => b.score - a.score || a.key.localeCompare(b.key);

export function clusterPath(id) {
  if (!dns.test(id) || !id) throw new Error('Invalid cluster ID');
  return '/k8s/clusters/' + id;
}

function classify(name, app, port) {
  const hint = name + ' ' + app;
  if (/(?:^|[- ])(?:operator|exporter|alertmanager|alerting|reloader|pushgateway|adapter|discovery|canary|vmagent|vmalert|vminsert|vmstorage|renderer|headless)(?:[- ]|$)/.test(hint)) return;
  if (/(^|[- ])vmselect($|[- ])/.test(hint)) return 'vmselect';
  if (/(^|[- ])vmsingle($|[- ])/.test(hint) || /victoria-?metrics/.test(hint) && (port.port === 8428 || /single-server/.test(hint))) return 'vmsingle';
  if (/(^|[- ])prometheus($|[- ])/.test(hint) &&
    (port.port === 9090 || /^prometheus(-server)?$/.test(app) || /prometheus(-server)?$/.test(name) || /prometheus-server-/.test(name))) return 'prometheus';
}

export function discover(id, services) {
  const backends = [];
  for (const { metadata, spec } of services) {
    const { name, namespace: ns, labels = {} } = metadata || {};
    if (!name || !ns || !dns.test(name) || !dns.test(ns) || !spec || spec.type === 'ExternalName' || spec.externalName) continue;
    const app = labels['app.kubernetes.io/name'] || labels.app || '';
    const options = [];
    for (const p of spec.ports || []) {
      if ((p.protocol && p.protocol !== 'TCP') || !Number.isInteger(p.port) || p.port < 1 || p.port > 65535) continue;
      if (p.name && (!dns.test(p.name) || /grpc|reloader|admin-api|gossip|debug|sidecar|^metrics$/.test(p.name))) continue;
      const kind = classify(name, app, p);
      if (!kind) continue;
      const scheme = p.port === 443 || /^https($|-)/.test(p.name || '') || p.appProtocol === 'https' ? 'https' : 'http';
      const proxy = clusterPath(id) + '/api/v1/namespaces/' + ns + '/services/' + scheme + ':' + name + ':' + (p.name || p.port) + '/proxy/';
      const key = ns + '/' + name + ':' + p.port;
      const typical = { prometheus: [9090], vmsingle: [8428], vmselect: [8481] };
      let score = typical[kind].includes(p.port) ? 25 : 0;
      if (kind.startsWith('vm')) score += 40;
      if (/^(monitoring|observability|cattle-monitoring-system)$/.test(ns)) score += 10;
      if (/^http|^web/.test(p.name || '')) score += 3;
      if (spec.type === 'NodePort' || /-ext$|-nodeport/.test(name)) score -= 15;
      if (spec.clusterIP === 'None' || name === 'prometheus-operated') score -= 22;
      options.push({ kind, key, ns, name, port: p.port, portName: p.name, proxy, score,
        api: proxy + (kind === 'vmselect' ? 'select/0/prometheus/' : '') + 'api/v1/',
        label: kind === 'prometheus' ? 'Prometheus' : 'VictoriaMetrics' });
    }
    const selected = options.sort(byScore)[0];
    if (selected) backends.push(selected);
  }
  return backends.sort(byScore);
}
