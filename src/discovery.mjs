const dns = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const byScore = (a, b) => b.score - a.score || a.key.localeCompare(b.key);

export function clusterPath(id) {
  if (!dns.test(id) || !id) throw new Error('Invalid cluster ID');
  return '/k8s/clusters/' + id;
}

function classify(name, app, port) {
  const hint = name + ' ' + app;
  if (/(?:^|[- ])(?:operator|exporter|reloader|config|canary)(?:[- ]|$)/.test(hint)) return;
  const web = [80,443].includes(port.port) || /^(?:https?|web)(?:-web)?$/.test(port.name || '');
  if (/(?:^|[- ])(?:vm)?alert-?manager(?:[- ]|$)/.test(hint)) {
    if (port.port !== 9094 && (web || port.port === 9093)) return 'alertmanager';
    return;
  }
  if (/(?:^|[- ])vm-?alert(?:[- ]|$)/.test(hint)) {
    if (web || [8080,8880].includes(port.port)) return 'vmalert';
    return;
  }
  if (/(?:^|[- ])(?:alerting|pushgateway|adapter|discovery|vmagent|vminsert|vmstorage|renderer|headless)(?:[- ]|$)/.test(hint)) return;
  if (/(^|[- ])vmselect($|[- ])/.test(hint)) return 'vmselect';
  if (/(^|[- ])vmsingle($|[- ])/.test(hint) || /victoria-?metrics/.test(hint) && (port.port === 8428 || /single-server/.test(hint))) return 'vmsingle';
  if (/(^|[- ])prometheus($|[- ])/.test(hint) &&
    (port.port === 9090 || /^prometheus(-server)?$/.test(app) || /prometheus(-server)?$/.test(name) || /prometheus-server-/.test(name))) return 'prometheus';
}

const labelsByKind = {
  prometheus:'Prometheus', vmsingle:'VictoriaMetrics', vmselect:'VictoriaMetrics',
  alertmanager:'Alertmanager', vmalert:'vmalert'
};
const typical = { prometheus: [9090], vmsingle: [8428], vmselect: [8481], alertmanager:[9093], vmalert:[8080,8880] };

function alertSource(backend, services) {
  // Avoid linking to a different stack when multiple monitoring installations coexist.
  function match(kind) {
    const candidates = services.filter(s => s.kind === kind && s.ns === backend.ns &&
      (!s.instance || !backend.instance || s.instance === backend.instance));
    const same = candidates.filter(s => s.instance && s.instance === backend.instance);
    const [first, second] = (same.length ? same : candidates).sort(byScore);
    return first && first.score !== second?.score ? first : null;
  }
  const source = backend.kind === 'prometheus' ? backend : match('vmalert') || match('alertmanager');
  if (source) return { kind:source.kind, proxy:source.proxy, label:source.label };
}

export function alertUrl(source, alert) {
  if (!source) return;
  if (source.kind === 'alertmanager') {
    const base = source.proxy + '#/alerts';
    if (!alert) return base;
    const filter = '{alertname=' + JSON.stringify(alert.name) + ',severity=' + JSON.stringify(alert.rawSeverity || alert.severity) + '}';
    return base + '?filter=' + encodeURIComponent(filter) + '&silenced=true&inhibited=true&muted=true';
  }
  if (source.kind === 'prometheus' || source.kind === 'vmalert') {
    const path = source.kind === 'prometheus' ? 'alerts?state=firing' : 'vmalert/alerts?state=firing';
    return source.proxy + path + (alert ? '&search=' + encodeURIComponent(alert.name) : '');
  }
}

export function discover(id, services) {
  const backends = [], alertServices = [];
  for (const { metadata, spec } of services) {
    const { name, namespace: ns, labels = {} } = metadata || {};
    if (!name || !ns || !dns.test(name) || !dns.test(ns) || !spec || spec.type === 'ExternalName' || spec.externalName) continue;
    const app = labels['app.kubernetes.io/name'] || labels.app || '';
    const options = [];
    for (const p of spec.ports || []) {
      if ((p.protocol && p.protocol !== 'TCP') || !Number.isInteger(p.port) || p.port < 1 || p.port > 65535) continue;
      if (p.name && (!dns.test(p.name) || /grpc|reloader|admin-api|gossip|mesh|debug|sidecar|^metrics$/.test(p.name))) continue;
      const kind = classify(name, app, p);
      if (!kind) continue;
      const scheme = p.port === 443 || /^https($|-)/.test(p.name || '') || p.appProtocol === 'https' ? 'https' : 'http';
      const proxy = clusterPath(id) + '/api/v1/namespaces/' + ns + '/services/' + scheme + ':' + name + ':' + (p.name || p.port) + '/proxy/';
      const key = ns + '/' + name + ':' + p.port;
      let score = typical[kind].includes(p.port) ? 25 : 0;
      if (kind.startsWith('vm')) score += 40;
      if (/^(monitoring|observability|cattle-monitoring-system)$/.test(ns)) score += 10;
      if (/^http|^web/.test(p.name || '')) score += 3;
      if (spec.type === 'NodePort' || /-ext$|-nodeport/.test(name)) score -= 15;
      if (spec.clusterIP === 'None' || name === 'prometheus-operated') score -= 22;
      options.push({ kind, key, ns, name, port: p.port, portName: p.name, proxy, score,
        api: proxy + (kind === 'vmselect' ? 'select/0/prometheus/' : '') + 'api/v1/',
        instance:labels['app.kubernetes.io/instance'] || labels.release, label:labelsByKind[kind] });
    }
    const selected = options.sort(byScore)[0];
    if (selected) {
      if (['alertmanager','vmalert'].includes(selected.kind)) alertServices.push(selected);
      else backends.push(selected);
    }
  }
  for (const backend of backends) backend.alertSource = alertSource(backend, alertServices);
  return backends.sort(byScore);
}
