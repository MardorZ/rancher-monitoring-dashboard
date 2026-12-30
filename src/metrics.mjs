// One labelled vector per cluster. CPU is weighted by core count and memory by bytes.
const cpu = '100 * (1 - avg(max by(instance,cpu) (rate(node_cpu_seconds_total{mode="idle"}[5m]))))';
const ram = '100 * (1 - sum(max by(instance) (node_memory_MemAvailable_bytes)) / sum(max by(instance) (node_memory_MemTotal_bytes)))';
const nodes = 'max by(node) (kube_node_status_condition{condition="Ready",status="true"})';
const aggregate = expressions => Object.entries(expressions)
  .map(([key, expr]) => 'label_replace((' + expr + '),"md_stat","' + key + '","","")').join(' or ');
export const historyQuery = aggregate({ cpu, ram });
export const snapshotQuery = aggregate({
  cpu, ram,
  ready: 'sum(' + nodes + ')', nodes: 'count(' + nodes + ')',
  pods: 'sum(max by(namespace,pod) (kube_pod_status_phase{phase="Running"}))',
  pending: 'sum(max by(namespace,pod) (kube_pod_status_phase{phase="Pending"}))',
  targets: 'count(up)', down: 'count(up) - sum(up)',
  alerts: 'count by(alertname,severity) (ALERTS{alertstate="firing",alertname!~"Watchdog|DeadMansSwitch"})',
  alertSignal: 'count(ALERTS)'
});

const number = v => typeof v === 'string' && v.trim() && Number.isFinite(+v) ? +v : null;
export function unpack(data) {
  if (data?.status !== 'success' || !Array.isArray(data.data?.result)) throw new Error('Ungültige Antwort der Monitoring-API');
  const metrics = {}, alerts = [];
  for (const { metric, value } of data.data.result) {
    const key = metric?.md_stat;
    const v = number(value?.[1]);
    if (v == null) continue;
    if (key === 'alerts') {
      alerts.push({ name: metric.alertname || 'Alarm', severity: metric.severity || '', count: v });
    } else if (['cpu', 'ram', 'ready', 'nodes', 'pods', 'pending', 'targets', 'down', 'alertSignal'].includes(key)) {
      metrics[key] = v;
    }
  }
  if (metrics.alertSignal != null || alerts.length) metrics.firing = alerts.reduce((n, a) => n + a.count, 0);
  alerts.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical') || b.count - a.count);
  return { metrics, alerts, partial: !!(data.isPartial || data.warnings?.length) };
}

export function unpackHistory(response, start, step, count) {
  if (response?.status !== 'success' || response.isPartial || !Array.isArray(response.data?.result)) throw new Error('Verlauf nicht verfügbar');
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
