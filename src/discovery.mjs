const dns = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const byScore = (a, b) => b.score - a.score || a.key.localeCompare(b.key);

export function clusterPath(id) {
  if (!dns.test(id) || !id) throw new Error('Ungültige Cluster-ID');
  return '/k8s/clusters/' + id;
}

function classify(name, app, port) {
  const hint = name + ' ' + app;
  if (/(?:^|[- ])(?:operator|exporter|alertmanager|alerting|reloader|pushgateway|adapter|discovery|canary|vmagent|vmalert|vminsert|vmstorage|renderer|headless)(?:[- ]|$)/.test(hint)) return;
  if (/(^|[- ])grafana($|[- ])/.test(hint) && !/loki|tempo|mimir|alloy|agent|metrics|promtail|pyroscope|oncall/.test(name)) {
    if (app === 'grafana' || [80, 443, 3000].includes(port.port) || port.name === 'grafana') return 'grafana';
  }
  if (/(^|[- ])vmselect($|[- ])/.test(hint)) return 'vmselect';
  if (/(^|[- ])vmsingle($|[- ])/.test(hint) || /victoria-?metrics/.test(hint) && (port.port === 8428 || /single-server/.test(hint))) return 'vmsingle';
  if (/(^|[- ])prometheus($|[- ])/.test(hint) &&
    (port.port === 9090 || /^prometheus(-server)?$/.test(app) || /prometheus(-server)?$/.test(name) || /prometheus-server-/.test(name))) return 'prometheus';
}

export function discover(id, services) {
  const backends = [], grafanas = [];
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
      const typical = { prometheus: [9090], grafana: [3000, 80], vmsingle: [8428], vmselect: [8481] };
      let score = typical[kind].includes(p.port) ? 25 : 0;
      if (kind.startsWith('vm')) score += 40;
      if (/^(monitoring|observability|cattle-monitoring-system)$/.test(ns)) score += 10;
      if (/^http|^web|^grafana/.test(p.name || '')) score += 3;
      if (spec.type === 'NodePort' || /-ext$|-nodeport/.test(name)) score -= 15;
      if (spec.clusterIP === 'None' || name === 'prometheus-operated') score -= 22;
      options.push({ kind, key, ns, name, port: p.port, portName: p.name, proxy, score,
        api: proxy + (kind === 'vmselect' ? 'select/0/prometheus/' : '') + 'api/v1/',
        label: kind === 'prometheus' ? 'Prometheus' : kind === 'grafana' ? 'Grafana' : 'VictoriaMetrics' });
    }
    const selected = options.sort(byScore)[0];
    if (selected) (selected.kind === 'grafana' ? grafanas : backends).push(selected);
  }
  return { backends: backends.sort(byScore), grafanas: grafanas.sort(byScore) };
}

// Never turn arbitrary Ingress annotations, regexes or credentials into links.
function publicUrl(host, path = '/') {
  if (!host || host.length > 253 || !host.includes('.') || !host.split('.').every(part => dns.test(part))) return;
  if (!/^\/[a-zA-Z0-9_/-]*$/.test(path) || path.includes('//')) return;
  return 'https://' + host + (path.endsWith('/') ? path : path + '/');
}

export function routeFor(service, routes) {
  const matches = (ref, namespace, port) => ref?.name === service.name &&
    (ref.namespace || namespace) === service.ns && (!port || port === service.port || port === service.portName);
  for (const item of routes) {
    const ns = item.metadata?.namespace;
    const spec = item.spec || {};
    for (const rule of spec.rules || []) {
      for (const path of rule.http?.paths || []) {
        const ref = path.backend?.service;
        if (matches(ref, ns, ref?.port?.number || ref?.port?.name)) {
          const url = publicUrl(rule.host, path.path || '/');
          if (url) return url;
        }
      }
      if (rule.backendRefs?.some(r => matches(r, ns, r.port))) {
        const url = publicUrl(spec.hostnames?.[0], rule.matches?.[0]?.path?.value || '/');
        if (url) return url;
      }
    }
    for (const rule of spec.routes || []) {
      if (!rule.services?.some(r => matches(r, ns, r.port))) continue;
      const match = /^Host\(\x60([^\x60]+)\x60\)(?:\s*&&\s*PathPrefix\(\x60([^\x60]+)\x60\))?$/.exec(rule.match || '');
      const url = match && publicUrl(match[1], match[2]);
      if (url) return url;
    }
  }
}

export function customUrl(input) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Bitte eine HTTPS-Adresse ohne Zugangsdaten eingeben.');
  return url.href;
}
