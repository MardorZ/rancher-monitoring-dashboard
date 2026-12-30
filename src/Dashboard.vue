<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick, h } from 'vue';
import { createClient, runPool } from './client.mjs';
import { fleetUsage, formatRate, usage } from './metrics.mjs';
import { alertUrl } from './discovery.mjs';
import { support } from './lifecycle.mjs';
import { useKiosk } from './kiosk.mjs';
import InstallWizard from './InstallWizard.vue';
import { delay } from './installer.mjs';

const paths = {
  standard:'M5 12l5 5L20 6',
  expired:'M12 3 2 21h20L12 3ZM12 10v4m0 3v.1',
  unknown:'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18zm-3 7a3 3 0 1 1 3 3v1m0 3v.1',
  tv: 'M3 4h18v13H3z M8 21h8M12 17v4',
  exit: 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4v16l13-8z',
  layers: 'M12 3 2 8l10 5 10-5z M2 12l10 5 10-5M2 16l10 5 10-5',
  nodes: 'M3 4h18v6H3z M3 14h18v6H3z M6 7h1m-1 10h1',
  pods: 'm12 2 9 5v10l-9 5-9-5V7z M3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  processor: 'M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3',
  memory: 'M2 6h20v10H2z M5 10v2m4-2v2m6-2v2m4-2v2M5 16v3m4-3v3m6-3v3m4-3v3',
  alert: 'M18 9a6 6 0 0 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8M10 21h4',
  refresh: 'M20 5v6h-6M4 19v-6h6M5 8a8 8 0 0 1 15 3M19 16a8 8 0 0 1-15-3',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0zm-2 5 6 6',
  external: 'M13 4h7v7M20 4 9 15M10 5H4v15h15v-6',
  chevron: 'm9 6 6 6-6 6',
  sort: 'M12 19V5m-6 6 6-6 6 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0zM12 7v5l3 2',
};
const Icon = ({ name, size = 16 }) => h('svg', {
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'
}, [h('path', { d: paths[name] })]);
const Spark = ({ data }) => {
  let d = '', has = false;
  for (let i = 0; i < (data?.length || 0); i++) {
    if (data[i] == null) { has = false; continue; }
    d += (has ? 'L' : 'M') + (i * 3) + ',' + (29 - Math.max(0, Math.min(100, data[i])) * 0.28);
    has = true;
  }
  if (!d) return null;
  return h('svg', { viewBox: '-1 0 92 31', class: 'md-spark', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, [
    h('path', { d:'M0 29H90', stroke:'currentColor', opacity:0.18 }),
    h('path', { d, stroke:'currentColor', 'stroke-width':1.9, 'stroke-linejoin':'round', 'stroke-linecap':'round', fill:'none' })
  ]);
};

const client = createClient();
const target = ref(null), wizard = ref(null), minimized = ref(false);
function startInstall(row) {
  if (target.value || row.state !== 'absent' || kiosk.value) return;
  hideTip();
  target.value = { id:row.id, name:row.name, gitVersion:row.gitVersion };
}
function closeInstall() {
  target.value = null;
  minimized.value = false;
}
async function detect(cluster, plan, signal) {
  const until = Date.now() + 180000;
  let reporting = false;
  do {
    const row = await client.read(cluster,{ signal, hours:hours.value, force:true });
    signal.throwIfAborted();
    const index = rows.value.findIndex(r=>r.id === cluster.id);
    if (index < 0) return false;
    rows.value[index] = row;
    reporting = row.state === 'live' && row.backend.ns === plan.namespace;
    // The first scrape can report memory before there are enough samples for a CPU rate.
    if (reporting && row.metrics.cpu != null && row.metrics.ram != null && row.metrics.nodes != null) return true;
    await delay(8000,signal);
  } while (Date.now() < until);
  return reporting;
}
const rows = ref([]), loading = ref(false), last = ref(null), problem = ref('');
const interval = ref(300), hours = ref(1), filter = ref('all'), search = ref('');
const sortKey = ref('default'), ascending = ref(true), open = ref('');
let timer, controller, destroyed = false;
const time = t => t ? new Date(t).toLocaleTimeString('en-GB') : '–';
const fmt = v => v == null ? '–' : v.toLocaleString('en-US');
const pct = v => v == null ? '–' : v.toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%';
const danger = r => r.state === 'error' || r.partial || r.metrics.firing > 0 || r.metrics.ready < r.metrics.nodes || r.metrics.down > 0;
const live = computed(() => rows.value.filter(r => r.state === 'live'));
const total = key => {
  const values = live.value.map(r => r.metrics[key]).filter(Number.isFinite);
  return values.length ? values.reduce((a,b) => a+b, 0) : null;
};
const podLimit = computed(() => {
  const reporting = live.value.filter(r => Number.isFinite(r.metrics.pods));
  if (!reporting.length || reporting.some(r => !Number.isFinite(r.metrics.podLimit))) return null;
  return reporting.reduce((sum,r) => sum + r.metrics.podLimit, 0);
});
function resourceTile(key) {
  const summary = fleetUsage(live.value, key);
  const icon = key === 'cpu' ? 'processor' : 'memory';
  const label = key === 'cpu' ? 'CPU cores' : summary ? 'RAM (' + summary.unit + ')' : 'RAM';
  if (!summary) return { icon, label };
  const { used, capacity, percent, count, unit } = summary;
  const amount = n => n > 0 && n < 0.01 ? '<0.01' : n.toLocaleString('en-US', { maximumFractionDigits:n >= 100 ? 0 : n >= 10 ? 1 : 2 });
  return { icon, label, value:amount(used), max:amount(capacity), percent:pct(percent),
    hint:fmt(used) + ' / ' + fmt(capacity) + ' ' + unit + ' · ' + count + ' of ' + live.value.length + ' reporting clusters' };
}
const tiles = computed(() => [
  { icon:'layers', label:'Reporting clusters', value:live.value.length, max:rows.value.length },
  { icon:'nodes', label:'Ready nodes', value:total('ready'), max:total('nodes') },
  { icon:'pods', label:'Running pods', value:total('pods'), max:podLimit.value },
  resourceTile('cpu'),
  resourceTile('ram'),
  { icon:'alert', label:'Firing alerts', value:total('firing'), critical:total('critical') }
]);
const tabs = computed(() => [
  ['all', 'All', () => true],
  ['live', 'Reporting', r => r.state === 'live'],
  ['attention', 'Needs attention', danger],
  ['missing', 'No data', r => ['error','absent','empty'].includes(r.state)]
]);
const columns = [['name','Cluster'],['version','Kubernetes'],['backend','Data source'],['cpu','CPU'],['ram','RAM'],['ready','Ready nodes'],['pods','Pods'],['network','Network'],['firing','Alerts']];
const hints = {
  version:'Upstream Kubernetes support · Green: standard · Yellow: maintenance · Red: end of life',
  pods:'Running pods / total pod slots across nodes',
  network:'Receive ↓ and transmit ↑ per second over 5 minutes. Sort by combined traffic.',
  firing:'Firing alerts at warning severity or higher'
};
const rank = {live:0, error:1, empty:2, absent:3, loading:4};
function sortBy(key) {
  ascending.value = sortKey.value === key ? !ascending.value : ['name','version','backend'].includes(key);
  sortKey.value = key;
}
const today = ref(new Date().toISOString().slice(0,10));
const visible = computed(() => {
  const q = search.value.toLowerCase().trim();
  const key = sortKey.value;
  const get = r => key === 'name' ? r.name : key === 'version' ? r.support.number : key === 'backend' ? r.backend?.label : r.metrics[key];
  const byName = (a,b) => a.name.localeCompare(b.name, 'en', { numeric:true });
  return rows.value.filter(tabs.value.find(([k]) => k === filter.value)[2])
    .filter(r => [r.name,r.id,r.gitVersion,r.backend?.label,r.backend?.key].some(v => v?.toLowerCase().includes(q)))
    .map(r => ({ ...r, support:support(r.gitVersion, today.value) }))
    .sort((a,b) => {
      if (key === 'default') return rank[a.state]-rank[b.state] || byName(a,b);
      const x = get(a), y = get(b);
      if (x == null || y == null) return Number(x == null) - Number(y == null) || byName(a,b);
      return (ascending.value ? 1 : -1) * (typeof x === 'string' ? x.localeCompare(y,'en',{numeric:true}) : x-y) || byName(a,b);
    });
});
const { board, space, kiosk, paused, page, pageCount, displayed, enter, leave, move } = useKiosk(visible, open);
const scope = computed(() => [filter.value !== 'all' && tabs.value.find(t => t[0] === filter.value)[1], search.value.trim()].filter(Boolean).join(' · '));
const statuses = { loading:'Loading…', absent:'No monitoring', empty:'No metrics', error:'Query failed' };
const tip = ref(null);
const lookups = new AbortController();
let dayTimer;
function updateDay() {
  today.value = new Date().toISOString().slice(0,10);
  clearTimeout(dayTimer);
  dayTimer = setTimeout(updateDay, 86400000 - Date.now() % 86400000 + 100);
}
function hideTip() { tip.value = null; }
function tipEvents(row, key) {
  function show(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.min(key === 'backend' ? 290 : 360, window.innerWidth - 24);
    const left = Math.max(12 + width/2, Math.min(rect.left + rect.width/2, window.innerWidth - width/2 - 12));
    const above = rect.top > (key === 'backend' ? 140 : 72);
    const style = { maxWidth:width+'px', left:left+'px', top:(above ? rect.top-8 : rect.bottom+8)+'px',
      transform:above ? 'translate(-50%,-100%)' : 'translateX(-50%)' };
    if (key === 'version') {
      tip.value = { style, text:row.support.detail };
    } else if (key === 'backend') {
      const { backend } = row;
      tip.value = { style, title:backend.label + ' …', text:backend.key + (row.partial ? '\nPartial response' : '') };
      const current = tip.value;
      client.version(backend, lookups.signal).then(version => {
        if (tip.value === current) current.title = backend.label + ' ' + (version || '· Version unavailable');
      });
    } else {
      tip.value = { style, text:key.toUpperCase() + ' · ' + (usage(row.metrics,key) || 'Capacity unavailable')
        + (key === 'cpu' ? ' · 5-minute average' : '') };
    }
  }
  return { mouseenter:show, focus:show, click:show, mouseleave:hideTip, blur:hideTip };
}
watch([page, kiosk, open, search, filter, sortKey, ascending, last, today], hideTip);
function toggle(r) {
  open.value = open.value === r.id ? '' : r.id;
  if (open.value) nextTick(() => board.value?.querySelector('.md-details')?.scrollIntoView({ block:'nearest' }));
}
function plan() {
  clearTimeout(timer);
  if (!destroyed && !document.hidden && interval.value && !loading.value) timer = setTimeout(() => refresh(), interval.value * 1000);
}
function visibility() {
  updateDay();
  if (!document.hidden && interval.value && Date.now() - last.value >= interval.value*1000) refresh();
  else plan();
}
async function refresh(force = false) {
  if (loading.value || destroyed) return;
  clearTimeout(timer);
  controller = new AbortController();
  const { signal } = controller;
  loading.value = true;
  problem.value = '';
  try {
    const clusters = await client.clusters(signal);
    if (signal.aborted) return;
    const previous = new Map(rows.value.map(r => [r.id, r]));
    if (open.value && !clusters.some(c => c.id === open.value)) open.value = '';
    rows.value = clusters.map(c => ({ state:'loading', metrics:{}, history:{}, ...previous.get(c.id), ...c }));
    await runPool(clusters.map((c,i) => [c,i]), async ([c,i]) => {
      const row = await client.read(c, { signal, hours: hours.value, force });
      if (!signal.aborted) rows.value[i] = row;
    }, signal);
    if (!signal.aborted) last.value = Date.now();
  } catch (e) {
    if (!signal.aborted) {
      rows.value = [];
      last.value = null;
      problem.value = 'Could not load clusters. ' + e.message;
    }
  } finally { loading.value = false; plan(); }
}
watch(interval, plan);
watch(hours, () => refresh());
onMounted(() => {
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('resize', hideTip);
  window.addEventListener('scroll', hideTip, true);
  updateDay();
  refresh();
});
onBeforeUnmount(() => {
  destroyed = true;
  controller?.abort();
  lookups.abort();
  clearTimeout(dayTimer);
  window.removeEventListener('resize', hideTip);
  window.removeEventListener('scroll', hideTip, true);
  clearTimeout(timer);
  document.removeEventListener('visibilitychange', visibility);
});
</script>

<template>
  <section ref="board" class="md-board" :class="{ 'md-kiosk':kiosk }" lang="en" aria-label="Monitoring Dashboard" @keydown.esc="hideTip">
    <InstallWizard v-if="target" ref="wizard" :cluster="target" :detect="detect" @close="closeInstall" @minimize="minimized = true"/>
    <div v-if="tip" class="md-tip" role="tooltip" :style="tip.style"><strong v-if="tip.title">{{ tip.title }}</strong>{{ tip.text }}</div>
    <div class="md-head">
      <div class="md-actions">
        <h1>Monitoring Dashboard</h1>
        <span v-if="kiosk && scope" class="md-scope">{{ scope }}</span>
      </div>
      <div class="md-actions">
        <span class="md-stamp" aria-live="polite">{{ loading ? 'Loading data…' : last ? 'Updated ' + time(last) : '' }}</span>
        <button v-if="minimized && !kiosk" class="md-install" @click="wizard.show(); minimized = false">Install status · {{ target.name }}</button>
        <div v-if="kiosk && pageCount > 1" class="md-pager">
          <button aria-label="Previous page" @click="move(-1)"><Icon class="md-prev" name="chevron"/></button>
          <span>{{ page + 1 }} / {{ pageCount }}</span>
          <button aria-label="Next page" @click="move(1)"><Icon name="chevron"/></button>
          <button :disabled="!!open" :aria-label="paused ? 'Resume rotation' : 'Pause rotation'" @click="paused = !paused">
            <Icon :name="paused || open ? 'play' : 'pause'"/>
          </button>
        </div>
        <select v-if="!kiosk" v-model.number="interval" aria-label="Auto-refresh">
          <option value="0">Manual</option><option value="30">Every 30 seconds</option><option value="60">Every minute</option><option value="300">Every 5 minutes</option>
        </select>
        <button class="md-kiosk-toggle" :aria-pressed="kiosk" :title="kiosk ? 'Exit kiosk (Esc)' : 'Show the filtered view in fullscreen'" @click="kiosk ? leave() : enter()">
          <Icon :name="kiosk ? 'exit' : 'tv'"/>{{ kiosk ? 'Exit kiosk' : 'Kiosk' }}
        </button>
        <button v-if="!kiosk" class="md-primary" :disabled="loading" @click="refresh(true)"><Icon name="refresh"/>Refresh</button>
      </div>
    </div>

    <div v-if="problem" role="alert" class="md-problem">{{ problem }}</div>
    <template v-else>
      <div class="md-totals">
        <div v-for="tile in tiles" :key="tile.icon" class="md-tile" :class="'md-' + tile.icon" :title="tile.hint">
          <span class="md-tileicon"><Icon :name="tile.icon" :size="22"/></span>
          <div>
            <span class="md-caption">{{ tile.label }}<b v-if="tile.percent"> · {{ tile.percent }}</b></span>
            <div class="md-amt">{{ fmt(tile.value) }}<span v-if="tile.max != null"> / {{ fmt(tile.max) }}</span><span v-if="tile.critical > 0" class="md-critical"> ({{ fmt(tile.critical) }} critical)</span></div>
          </div>
        </div>
      </div>
      <div v-if="!kiosk" class="md-controls">
        <div class="md-filters">
          <button v-for="[key,label,match] in tabs" :key="key" :aria-pressed="filter === key" @click="filter = key">{{ label }} <span>{{ rows.filter(match).length }}</span></button>
        </div>
        <div class="md-actions">
          <label class="md-search"><Icon name="search"/><input v-model="search" type="search" placeholder="Search clusters" aria-label="Search clusters"></label>
          <label class="md-range"><Icon name="clock"/>
            <select v-model.number="hours" aria-label="CPU and RAM history" :disabled="loading">
              <option value="1">Last hour</option><option value="6">Last 6 hours</option><option value="24">Last 24 hours</option>
            </select>
          </label>
        </div>
      </div>
      <div ref="space" class="md-space"><div class="md-wrap">
        <table aria-label="Monitoring by cluster">
          <thead><tr>
            <th v-for="[key,label] in columns" :key="key" :aria-sort="sortKey === key ? (ascending ? 'ascending':'descending') : 'none'">
              <button :title="hints[key]" @click="sortBy(key)">{{ label }}<Icon v-if="sortKey === key" name="sort" :class="{ 'md-down': !ascending }" :size="13"/></button>
            </th>
          </tr></thead>
          <tbody>
            <template v-for="r in displayed" :key="r.id">
              <tr class="md-row" :class="{'md-active':open === r.id}">
                <td><button class="md-cluster" :aria-expanded="open === r.id" :title="r.id + ' · Details'" @click="toggle(r)"><Icon name="chevron"/><span>{{ r.name }}</span></button></td>
                <td>
                  <button v-if="r.gitVersion" class="md-version" :class="'md-' + r.support.phase" v-on="tipEvents(r,'version')"
                    :aria-label="'Kubernetes ' + r.gitVersion + ' · ' + r.support.label + ' · ' + r.support.detail">
                    <Icon :name="r.support.phase === 'maintenance' ? 'clock' : r.support.phase" :size="14"/>{{ r.support.number || r.gitVersion }}
                  </button>
                  <span v-else class="md-muted" title="Kubernetes version unavailable">–</span>
                </td>
                <td>
                  <button v-if="r.state === 'live'" class="md-source" :class="{ 'md-vm': r.backend.kind !== 'prometheus' }" v-on="tipEvents(r,'backend')">
                    <i></i>{{ r.backend.label }} <b v-if="r.partial" title="Partial response">!</b>
                  </button>
                  <span v-else class="md-muted" :class="{'md-fail':r.state === 'error'}" :title="r.error">{{ r.error || statuses[r.state] }}</span>
                  <button v-if="r.state === 'absent' && !kiosk && !target" class="md-install" :aria-label="'Install monitoring on ' + r.name" @click="startInstall(r)">(Install)</button>
                </td>
                <td v-for="k in ['cpu','ram']" :key="k">
                  <button v-if="r.metrics[k] != null" class="md-load" :class="['md-' + k, { 'md-hot':r.metrics[k] >= 90 }]"
                    :aria-label="k.toUpperCase() + ' ' + pct(r.metrics[k]) + ' · ' + (usage(r.metrics,k) || 'Capacity unavailable')" v-on="tipEvents(r,k)">
                    <span>{{ pct(r.metrics[k]) }}</span><Spark :data="r.history[k]"/>
                  </button>
                  <span v-else class="md-muted">–</span>
                </td>
                <td :class="{'md-fail':r.metrics.ready < r.metrics.nodes}">{{ fmt(r.metrics.ready) }}<span v-if="r.metrics.nodes != null" class="md-muted"> / {{ fmt(r.metrics.nodes) }}</span></td>
                <td :title="'Pending: ' + fmt(r.metrics.pending)" class="md-pod-count">
                  {{ fmt(r.metrics.pods) }}<span v-if="r.metrics.podLimit != null" class="md-muted"> / {{ fmt(r.metrics.podLimit) }}</span>
                </td>
                <td :title="hints.network">
                  <div v-if="r.metrics.network != null" class="md-network">
                    <span v-for="k in ['rx','tx']" :key="k" :class="'md-' + k" :aria-label="(k === 'rx' ? 'Receive ' : 'Transmit ') + formatRate(r.metrics[k])">
                      <Icon name="sort" :class="{'md-down': k === 'rx'}" :size="14"/>{{ formatRate(r.metrics[k]) }}
                    </span>
                  </div>
                  <span v-else class="md-muted">–</span>
                </td>
                <td><button v-if="r.metrics.firing > 0" class="md-badge" :class="{'md-warning': r.alerts[0].level === 1}" :title="r.alerts[0].severity" :aria-label="r.metrics.firing + (r.metrics.firing === 1 ? ' firing alert for ' : ' firing alerts for ') + r.name" @click="toggle(r)"><Icon name="alert" :size="14"/>{{ r.metrics.firing }}</button><span v-else>{{ fmt(r.metrics.firing) }}</span></td>
              </tr>
              <tr v-if="open === r.id" class="md-details">
                <td :colspan="columns.length"><div class="md-detailgrid">
                  <div>
                    <h3>Cluster</h3>
                    <a :href="'/dashboard/c/' + r.id + '/explorer'" target="_blank" rel="noopener noreferrer">{{ r.id }} <Icon name="external" :size="14"/></a>
                    <p>{{ r.backend?.key || statuses[r.state] }}</p>
                    <p v-if="r.sampled">Last queried at {{ time(r.sampled) }}</p>
                    <p v-if="r.state === 'live'">Pending pods {{ fmt(r.metrics.pending) }} · Offline targets {{ fmt(r.metrics.down) }} / {{ fmt(r.metrics.targets) }}</p>
                    <p v-if="r.partial || r.historyUnavailable || r.error" class="md-fail">{{ r.error || (r.partial ? 'Partial monitoring data' : 'History unavailable') }}</p>
                  </div>
                  <div>
                    <h3>Firing alerts
                      <a v-if="r.backend?.alertSource" :href="alertUrl(r.backend.alertSource)" target="_blank" rel="noopener noreferrer">Open {{ r.backend.alertSource.label }} <Icon name="external" :size="14"/></a>
                    </h3>
                    <div v-for="a in r.alerts" :key="a.name + '/' + a.rawSeverity" class="md-alarm"><b>{{ a.count }} ×</b>
                      <a v-if="r.backend?.alertSource" :href="alertUrl(r.backend.alertSource,a)" target="_blank" rel="noopener noreferrer">{{ a.name }}</a>
                      <template v-else>{{ a.name }}</template>
                      <span :class="{'md-warning':a.level === 1}">{{ a.severity }}</span>
                    </div>
                    <p v-if="!r.alerts?.length">{{ r.metrics.firing === 0 ? 'No warning or higher alerts' : 'Alert data unavailable' }}</p>
                  </div>
                </div></td>
              </tr>
            </template>
            <tr v-if="!visible.length"><td class="md-empty" :colspan="columns.length">{{ loading ? 'Loading clusters…' : rows.length ? 'No clusters match your filters.' : 'No clusters are visible.' }}</td></tr>
          </tbody>
        </table>
      </div></div>
    </template>
  </section>
</template>
