<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, h } from 'vue';
import { createClient, runPool } from './client.mjs';
import { customUrl } from './discovery.mjs';

const paths = {
  layers: 'M12 3 2 8l10 5 10-5z M2 12l10 5 10-5M2 16l10 5 10-5',
  nodes: 'M3 4h18v6H3z M3 14h18v6H3z M6 7h1m-1 10h1',
  pods: 'm12 2 9 5v10l-9 5-9-5V7z M3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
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
const rows = ref([]), loading = ref(false), last = ref(null), problem = ref('');
const interval = ref(60), hours = ref(1), filter = ref('all'), search = ref('');
const sortKey = ref('default'), ascending = ref(true), open = ref('');
const links = ref({}), editUrl = ref(''), linkError = ref('');
let timer, controller, destroyed = false;
const time = t => t ? new Date(t).toLocaleTimeString('de-DE') : '–';
const fmt = v => v == null ? '–' : v.toLocaleString('de-DE');
const pct = v => v == null ? '–' : v.toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' %';
const danger = r => r.state === 'error' || r.partial || r.metrics.firing > 0 || r.metrics.ready < r.metrics.nodes || r.metrics.down > 0;
const live = computed(() => rows.value.filter(r => r.state === 'live'));
const total = key => {
  const values = live.value.map(r => r.metrics[key]).filter(Number.isFinite);
  return values.length ? values.reduce((a,b) => a+b, 0) : null;
};
const tiles = computed(() => [
  ['layers', 'Cluster mit Daten', live.value.length, rows.value.length],
  ['nodes', 'Nodes bereit', total('ready'), total('nodes')],
  ['pods', 'Pods in Betrieb', total('pods')],
  ['alert', 'Aktive Alarme', total('firing')]
]);
const href = r => links.value[r.id] || r.grafana?.href;
const tabs = computed(() => [
  ['all', 'Alle', () => true],
  ['live', 'Mit Daten', r => r.state === 'live'],
  ['attention', 'Auffällig', danger],
  ['missing', 'Ohne Daten', r => ['error','absent','empty'].includes(r.state)],
  ['grafana', 'Grafana', r => !!href(r)]
]);
const columns = [['name','Cluster'],['backend','Datenquelle'],['cpu','CPU'],['ram','RAM'],['ready','Nodes bereit'],['pods','Pods'],['firing','Alarme']];
const rank = {live:0, error:1, empty:2, absent:3, loading:4};
function sortBy(key) {
  ascending.value = sortKey.value === key ? !ascending.value : ['name','backend'].includes(key);
  sortKey.value = key;
}
const visible = computed(() => {
  const q = search.value.toLowerCase().trim();
  const key = sortKey.value;
  const get = r => key === 'name' ? r.name : key === 'backend' ? r.backend?.label : r.metrics[key];
  const byName = (a,b) => a.name.localeCompare(b.name, 'de', { numeric:true });
  return rows.value.filter(tabs.value.find(([k]) => k === filter.value)[2])
    .filter(r => [r.name,r.id,r.backend?.label,r.backend?.key].some(v => v?.toLowerCase().includes(q)))
    .sort((a,b) => {
      if (key === 'default') return rank[a.state]-rank[b.state] || byName(a,b);
      const x = get(a), y = get(b);
      if (x == null || y == null) return Number(x == null) - Number(y == null) || byName(a,b);
      return (ascending.value ? 1 : -1) * (typeof x === 'string' ? x.localeCompare(y,'de',{numeric:true}) : x-y) || byName(a,b);
    });
});
const statuses = { loading:'Lädt …', absent:'Kein Dienst erkannt', empty:'Keine Messwerte', error:'Abfrage fehlgeschlagen' };
function toggle(r) {
  open.value = open.value === r.id ? '' : r.id;
  editUrl.value = links.value[r.id] || '';
  linkError.value = '';
}
function saveLink(id) {
  try {
    const dest = editUrl.value.trim() ? customUrl(editUrl.value.trim()) : '';
    if (dest) links.value[id] = dest;
    else delete links.value[id];
    try {
      if (dest) sessionStorage.setItem('md.grafana.' + id, dest);
      else sessionStorage.removeItem('md.grafana.' + id);
    } catch { /* use in-memory setting */ }
    linkError.value = '';
  } catch { linkError.value = 'Bitte eine HTTPS-Adresse ohne Zugangsdaten eingeben.'; }
}
function plan() {
  clearTimeout(timer);
  if (!destroyed && !document.hidden && interval.value && !loading.value) timer = setTimeout(() => refresh(), interval.value * 1000);
}
function visibility() {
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
    rows.value = clusters.map(c => {
      try {
        const saved = sessionStorage.getItem('md.grafana.' + c.id);
        if (saved) links.value[c.id] = customUrl(saved);
      } catch { /* storage unavailable */ }
      return { state: 'loading', metrics: {}, history: {}, ...previous.get(c.id), ...c };
    });
    await runPool(clusters.map((c,i) => [c,i]), async ([c,i]) => {
      const row = await client.read(c, { signal, hours: hours.value, force });
      if (!signal.aborted) rows.value[i] = row;
    }, signal);
    if (!signal.aborted) last.value = Date.now();
  } catch (e) {
    if (!signal.aborted) {
      rows.value = [];
      last.value = null;
      problem.value = 'Clusterliste konnte nicht geladen werden. ' + e.message;
    }
  } finally { loading.value = false; plan(); }
}
watch(interval, plan);
watch(hours, () => refresh());
onMounted(() => { document.addEventListener('visibilitychange', visibility); refresh(); });
onBeforeUnmount(() => {
  destroyed = true;
  controller?.abort();
  clearTimeout(timer);
  document.removeEventListener('visibilitychange', visibility);
});
</script>

<template>
  <section class="md-board" lang="de" aria-label="Monitoring Dashboard">
    <div class="md-head">
      <h1>Monitoring Dashboard</h1>
      <div class="md-actions">
        <span class="md-stamp" aria-live="polite">{{ loading ? 'Daten werden geladen …' : last ? 'Stand ' + time(last) : '' }}</span>
        <select v-model.number="interval" aria-label="Automatische Aktualisierung">
          <option value="0">Manuell</option><option value="30">Alle 30 Sek.</option><option value="60">Jede Minute</option><option value="300">Alle 5 Min.</option>
        </select>
        <button class="md-primary" :disabled="loading" @click="refresh(true)"><Icon name="refresh"/>Aktualisieren</button>
      </div>
    </div>

    <div v-if="problem" role="alert" class="md-problem">{{ problem }}</div>
    <template v-else>
      <div class="md-totals">
        <div v-for="[icon, label, value, max] in tiles" :key="icon" class="md-tile" :class="'md-' + icon">
          <span class="md-tileicon"><Icon :name="icon" :size="22"/></span>
          <div><span class="md-caption">{{ label }}</span><div class="md-amt">{{ fmt(value) }}<span v-if="max != null"> / {{ fmt(max) }}</span></div></div>
        </div>
      </div>
      <div class="md-controls">
        <div class="md-filters">
          <button v-for="[key,label,match] in tabs" :key="key" :aria-pressed="filter === key" @click="filter = key">{{ label }} <span>{{ rows.filter(match).length }}</span></button>
        </div>
        <div class="md-actions">
          <label class="md-search"><Icon name="search"/><input v-model="search" type="search" placeholder="Cluster suchen" aria-label="Cluster suchen"></label>
          <label class="md-range"><Icon name="clock"/>
            <select v-model.number="hours" aria-label="Zeitraum für CPU und RAM" :disabled="loading">
              <option value="1">Letzte Stunde</option><option value="6">Letzte 6 Std.</option><option value="24">Letzte 24 Std.</option>
            </select>
          </label>
        </div>
      </div>
      <div class="md-wrap">
        <table aria-label="Monitoring nach Cluster">
          <thead><tr>
            <th v-for="[key,label] in columns" :key="key" :aria-sort="sortKey === key ? (ascending ? 'ascending':'descending') : 'none'">
              <button @click="sortBy(key)">{{ label }}<Icon v-if="sortKey === key" name="sort" :class="{ 'md-down': !ascending }" :size="13"/></button>
            </th>
            <th>Grafana</th>
          </tr></thead>
          <tbody>
            <template v-for="r in visible" :key="r.id">
              <tr class="md-row" :class="{'md-active':open === r.id}">
                <td><button class="md-cluster" :aria-expanded="open === r.id" :title="r.id + ' · Details'" @click="toggle(r)"><Icon name="chevron"/><span>{{ r.name }}</span></button></td>
                <td>
                  <span v-if="r.state === 'live'" class="md-source" :class="{ 'md-vm': r.backend.kind !== 'prometheus' }" :title="r.backend.key">
                    <i></i>{{ r.backend.label }} <b v-if="r.partial" title="Unvollständige Antwort">!</b>
                  </span>
                  <span v-else class="md-muted" :class="{'md-fail':r.state === 'error'}" :title="r.error">{{ r.error || statuses[r.state] }}</span>
                </td>
                <td v-for="k in ['cpu','ram']" :key="k">
                  <div class="md-load" :class="['md-' + k, { 'md-hot':r.metrics[k] >= 90 }]" :title="r.historyUnavailable ? 'Verlauf nicht verfügbar' : 'Verlauf über ' + hours + ' h · Skala 0–100 %'">
                    <span>{{ pct(r.metrics[k]) }}</span><Spark :data="r.history[k]"/>
                  </div>
                </td>
                <td :class="{'md-fail':r.metrics.ready < r.metrics.nodes}">{{ fmt(r.metrics.ready) }}<span v-if="r.metrics.nodes != null" class="md-muted"> / {{ fmt(r.metrics.nodes) }}</span></td>
                <td :title="'Pending: ' + fmt(r.metrics.pending)">{{ fmt(r.metrics.pods) }}</td>
                <td><button v-if="r.metrics.firing > 0" class="md-badge" :aria-label="r.metrics.firing + ' Alarme für ' + r.name" @click="toggle(r)"><Icon name="alert" :size="14"/>{{ r.metrics.firing }}</button><span v-else>{{ fmt(r.metrics.firing) }}</span></td>
                <td><a v-if="href(r)" :href="href(r)" target="_blank" rel="noopener noreferrer" :title="href(r)">Grafana <Icon name="external" :size="14"/></a><span v-else class="md-muted">–</span></td>
              </tr>
              <tr v-if="open === r.id" class="md-details">
                <td colspan="8"><div class="md-detailgrid">
                  <div>
                    <h3>Cluster</h3>
                    <a :href="'/dashboard/c/' + r.id + '/explorer'" target="_blank" rel="noopener noreferrer">{{ r.id }} <Icon name="external" :size="14"/></a>
                    <p>{{ r.backend?.key || statuses[r.state] }}</p>
                    <p v-if="r.sampled">Abgefragt um {{ time(r.sampled) }}</p>
                    <p v-if="r.state === 'live'">Pending-Pods {{ fmt(r.metrics.pending) }} · Targets offline {{ fmt(r.metrics.down) }} / {{ fmt(r.metrics.targets) }}</p>
                    <p v-if="r.partial || r.historyUnavailable || r.error" class="md-fail">{{ r.error || (r.partial ? 'Monitoring-Antwort unvollständig' : 'Verlauf nicht verfügbar') }}</p>
                  </div>
                  <div>
                    <h3>Aktive Alarme</h3>
                    <div v-for="a in r.alerts" :key="a.name + '/' + a.severity" class="md-alarm"><b>{{ a.count }} ×</b> {{ a.name }} <span>{{ a.severity }}</span></div>
                    <p v-if="!r.alerts?.length">{{ r.metrics.firing === 0 ? 'Keine aktiven Alarme' : 'Keine ALERTS-Messwerte verfügbar' }}</p>
                  </div>
                  <div>
                    <h3>Grafana</h3><p>{{ links[r.id] ? 'Eigene Adresse' : r.grafana?.source || 'Kein Grafana-Dienst erkannt' }}</p>
                    <p v-if="href(r)" class="md-url">{{ href(r) }}</p>
                    <form @submit.prevent="saveLink(r.id)">
                      <input v-model="editUrl" type="url" aria-label="Eigene Grafana-Adresse" placeholder="https://grafana.example.org">
                      <button>Speichern</button>
                    </form>
                    <p v-if="linkError" class="md-fail">{{ linkError }}</p>
                    <p>Gilt für diesen Tab. Leer speichern setzt die Adresse zurück.</p>
                  </div>
                </div></td>
              </tr>
            </template>
            <tr v-if="!visible.length"><td class="md-empty" colspan="8">{{ loading ? 'Cluster werden geladen …' : rows.length ? 'Keine Treffer für diese Auswahl.' : 'Keine sichtbaren Cluster.' }}</td></tr>
          </tbody>
        </table>
      </div>
      <div class="md-note"><span>CPU über 5 Min. · RAM nach verfügbarem Speicher · Pods im Status Running · Alarme ohne Watchdog und DeadMansSwitch</span><span>– Keine Messwerte</span></div>
    </template>
  </section>
</template>
