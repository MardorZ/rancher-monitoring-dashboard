// One labelled vector per cluster. CPU is weighted by core count and memory by bytes.
const idle = 'max by(instance,cpu) (rate(node_cpu_seconds_total{mode="idle"}[5m]))';
const cpu = '100 * (1 - avg(' + idle + '))';
const total = 'max by(instance) (node_memory_MemTotal_bytes)';
const available = 'max by(instance) (node_memory_MemAvailable_bytes)';
// Only include instances with both samples, so a missing gauge never counts as 100% used.
const ramTotal = 'sum(' + total + ' and ' + available + ')';
const ram = '100 * (1 - sum(' + available + ' and ' + total + ') / ' + ramTotal + ')';
const nodes = 'max by(node) (kube_node_status_condition{condition="Ready",status="true"})';
// Fall back to the reported capacity only on nodes without an allocatable series.
const podSlots = 'max by(node) (kube_node_status_allocatable{resource="pods"}) or max by(node) (kube_node_status_capacity{resource="pods"})';
// Count common host interfaces once per instance. Use a bond/team only if no
// physical ports are exported for that instance. Ignore CNI, VLAN and loopback.
function traffic(direction) {
  const rates = devices => 'max by(instance,device) (rate(node_network_' + direction +
    '_bytes_total{device=~"' + devices + '"}[5m]))';
  const ports = rates('eth[0-9]+|en[a-zA-Z0-9_]+|em[0-9]+|p[0-9]+p[0-9]+|ib[0-9]+|wl[a-zA-Z0-9_]+');
  return 'sum(' + ports + ' or on(instance) ' + rates('(bond|team)[0-9]+') + ')';
}
const levels = { warning:1, warn:1, error:2, high:2, major:2, critical:3, crit:3, fatal:3, emergency:3, emerg:3, disaster:3 };
const severities = Object.keys(levels).join('|');
const aggregate = expressions => Object.entries(expressions)
  .map(([key, expr]) => 'label_replace((' + expr + '),"md_stat","' + key + '","","")').join(' or ');
export const historyQuery = aggregate({ cpu, ram });
export const snapshotQuery = aggregate({
  cpu, ram, cpuTotal: 'count(' + idle + ')', ramTotal,
  ready: 'sum(' + nodes + ')', nodes: 'count(' + nodes + ')',
  pods: 'sum(max by(namespace,pod) (kube_pod_status_phase{phase="Running"}))',
  podLimit: 'sum(' + podSlots + ')', limitNodes: 'count(' + podSlots + ')',
  rx: traffic('receive'), tx: traffic('transmit'),
  pending: 'sum(max by(namespace,pod) (kube_pod_status_phase{phase="Pending"}))',
  targets: 'count(up)', down: 'count(up) - sum(up)',
  alerts: 'count by(alertname,severity) (ALERTS{alertstate="firing",severity=~"(?i)(' + severities + ')",alertname!~"Watchdog|DeadMansSwitch"})',
  alertSignal: 'count(ALERTS)'
});

const number = v => typeof v === 'string' && v.trim() && Number.isFinite(+v) ? +v : null;
export function unpack(data) {
  if (data?.status !== 'success' || !Array.isArray(data.data?.result)) throw new Error('Invalid monitoring API response');
  const metrics = {}, alerts = [];
  for (const { metric, value } of data.data.result) {
    const key = metric?.md_stat;
    const v = number(value?.[1]);
    if (v == null) continue;
    if (key === 'alerts') {
      const severity = String(metric.severity || '').toLowerCase();
      if (Object.hasOwn(levels, severity) && !['Watchdog', 'DeadMansSwitch'].includes(metric.alertname) && v > 0) {
        alerts.push({ name: metric.alertname || 'Alert', severity, rawSeverity:metric.severity, count: v, level: levels[severity] });
      }
    } else if (['cpu', 'ram', 'cpuTotal', 'ramTotal', 'ready', 'nodes', 'pods', 'podLimit', 'limitNodes', 'rx', 'tx', 'pending', 'targets', 'down', 'alertSignal'].includes(key)) {
      metrics[key] = v;
    }
  }
  if (metrics.cpu == null) delete metrics.cpuTotal;
  if (metrics.ram == null) delete metrics.ramTotal;
  if (metrics.limitNodes != null && metrics.nodes != null && metrics.limitNodes !== metrics.nodes) {
    delete metrics.podLimit;
  }
  if (metrics.rx != null || metrics.tx != null) metrics.network = (metrics.rx ?? 0) + (metrics.tx ?? 0);
  if (metrics.alertSignal != null || alerts.length) {
    metrics.firing = alerts.reduce((n, a) => n + a.count, 0);
    metrics.critical = alerts.reduce((n, a) => n + (['critical','crit'].includes(a.severity) ? a.count : 0), 0);
  }
  alerts.sort((a, b) => b.level - a.level || b.count - a.count);
  return { metrics, alerts, partial: !!(data.isPartial || data.warnings?.length) };
}

export function unpackHistory(response, start, step, count) {
  if (response?.status !== 'success' || response.isPartial || !Array.isArray(response.data?.result)) throw new Error('History unavailable');
  const history = {};
  for (const { metric, values } of response.data.result) {
    if (!['cpu', 'ram'].includes(metric?.md_stat)) continue;
    const line = Array(count).fill(null);
    for (const [timestamp, value] of values) {
      const index = Math.round((timestamp - start) / step);
      if (index >= 0 && index < count) line[index] = number(value);
    }
    history[metric.md_stat] = line;
  }
  return history;
}

function resource(metrics, key) {
  const percent = metrics[key], capacity = metrics[key + 'Total'];
  if (!Number.isFinite(capacity) || capacity <= 0 || !Number.isFinite(percent) || percent < 0 || percent > 100) return null;
  return { used:capacity * percent / 100, capacity };
}

// Sum unrounded usage and capacity from the same clusters for each metric.
export function fleetUsage(rows, key) {
  let used = 0, capacity = 0, count = 0;
  for (const row of rows) {
    const sample = resource(row.metrics, key);
    if (!sample) continue;
    used += sample.used;
    capacity += sample.capacity;
    count++;
  }
  if (!count) return null;
  const [unit, scale] = key === 'cpu' ? ['cores',1] : capacity >= 2 ** 40 ? ['TiB',2 ** 40]
    : capacity >= 2 ** 30 ? ['GiB',2 ** 30] : ['MiB',2 ** 20];
  return { used:used/scale, capacity:capacity/scale, percent:100*used/capacity, unit, count };
}

export function usage(metrics, key) {
  const sample = resource(metrics, key);
  if (!sample) return null;
  const { used, capacity } = sample;
  const memory = key === 'ram';
  const divisor = memory ? (capacity >= 2 ** 30 ? 2 ** 30 : 2 ** 20) : 1;
  const unit = memory ? (divisor === 2 ** 30 ? 'GiB' : 'MiB') : 'cores';
  const format = n => n > 0 && n < 0.01 ? '<0.01' : n.toLocaleString('en-US', { maximumFractionDigits:2 });
  return format(used / divisor) + ' / ' + format(capacity / divisor) + ' ' + unit;
}

export function formatRate(value) {
  if (!Number.isFinite(value) || value < 0) return '–';
  const units = ['B/s', 'kB/s', 'MB/s', 'GB/s', 'TB/s'];
  let i = 0;
  while (value >= 999.5 && i < units.length - 1) { value /= 1000; i++; }
  const digits = value < 10 && i ? 1 : 0;
  return (value > 0 && value < 1 && !i ? '<1' : value.toFixed(digits)) + ' ' + units[i];
}
