<script setup>
import { ref, computed, reactive, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { createInstaller, officialRepo } from './installer.mjs';
import { stacks } from './install-config.mjs';
import { usageSummary } from './crd-conflicts.mjs';

const props = defineProps({ cluster:{type:Object,required:true}, detect:{type:Function,required:true} });
const emit = defineEmits(['close','minimize']);
const controller = new AbortController();
const installer = createInstaller(props.cluster, controller.signal);
const dialog = ref(null), body = ref(null), phase = ref(0), busy = ref(''), error = ref('');
const info = ref(null), choices = ref([]), selected = ref(''), version = ref(''), plan = ref(null);
const form = reactive({ stack:'vm', namespace:'monitoring', persistent:false, storageClass:'', size:20, grafana:true, extra:'' });
const stack = computed(() => stacks[form.stack]);
const repo = computed(() => info.value?.repos.find(r=>r.name === selected.value));
const storage = computed(() => info.value?.classes.find(c=>c.name === form.storageClass));
const official = computed(() => info.value && officialRepo(info.value.repos,stack.value));
const steps = ['Source','Configure','Review','Install'];
const operation = ref(''), stage = ref(''), result = ref('');
const current = computed(() => choices.value.find(v=>v.version === version.value));
const conflicts = ref([]);
let inspection;
function clearConflict() {
  inspection?.abort();
  conflicts.value = [];
}
function usageLabel(usage) {
  if (!usage) return 'Checking…';
  if (usage.problem) return usage.problem;
  const where = usage.namespaces.length ? ' · '+usage.namespaces.join(', ') : '';
  return usage.count + (usage.partial ? '+' : '') + (usage.count === 1 && !usage.partial ? ' resource' : ' resources') + where;
}

function go(step) {
  clearConflict();
  phase.value = step;
  error.value = '';
  nextTick(() => { if (body.value) { body.value.scrollTop = 0; body.value.focus(); } });
}
async function run(label, action) {
  if (busy.value) return;
  clearConflict();
  busy.value = label;
  error.value = '';
  try { await action(); }
  catch (e) {
    if (controller.signal.aborted) return;
    if (e.conflicts) {
      conflicts.value = e.conflicts;
      inspection = new AbortController();
      void installer.usage(conflicts.value,inspection.signal);
      nextTick(()=>{ if (body.value) body.value.scrollTop = 0; });
    } else error.value = e.message || 'The request could not be completed.';
  } finally { busy.value = ''; }
}
function select(key) {
  if (key !== form.stack) {
    form.extra = '';
    form.stack = key;
  }
  selected.value = official.value?.name || '';
  error.value = '';
}
function load() {
  run('Checking cluster resources',async()=>{
    info.value = await installer.prepare();
    form.storageClass = info.value.defaultClass;
    form.persistent = !!form.storageClass;
    select(form.stack);
  });
}
function configure() {
  run(repo.value ? 'Checking chart versions' : 'Adding repository and waiting for its index', async()=>{
    if (!repo.value) {
      const created = await installer.addRepo(form.stack,info.value.repos);
      info.value.repos.push(created);
      selected.value = created.name;
    }
    choices.value = await installer.versions(repo.value,stack.value,info.value.version);
    version.value = choices.value[0].version;
    go(1);
  });
}
function review() {
  run('Verifying permissions and target', async()=>{
    plan.value = await installer.review(form,repo.value,current.value);
    go(2);
  });
}
function install() {
  if (phase.value !== 2 || busy.value) return;
  go(3);
  run('Installing',async()=>{
    await installer.install(plan.value, form, (label, op) => {
      stage.value = label;
      if (op) operation.value = op;
    });
    stage.value = 'Waiting for monitoring data';
    const reporting = await props.detect(props.cluster, plan.value, controller.signal);
    result.value = reporting ? 'Reporting' : 'Deployed';
    stage.value = reporting ? 'Monitoring is reporting' : 'Helm deployment complete';
  });
}
function close() {
  if (busy.value && phase.value === 3) {
    dialog.value.close();
    emit('minimize');
  } else if (!busy.value || !info.value) {
    emit('close');
  }
}
function show() { dialog.value?.showModal(); }
defineExpose({ show });
onMounted(()=>{ show(); load(); });
onBeforeUnmount(()=>{ controller.abort(); dialog.value?.close(); });
</script>

<template>
  <dialog ref="dialog" class="md-wizard" aria-labelledby="md-install-title" @cancel.prevent="close">
    <header>
      <div>
        <h2 id="md-install-title">Install monitoring</h2>
        <div class="md-target">{{ cluster.name }} <span>· {{ cluster.id }}</span></div>
      </div>
      <button type="button" class="md-dismiss" :disabled="!!busy && !!info && phase !== 3" :aria-label="phase === 3 && busy ? 'Minimize' : 'Close'" @click="close">{{ phase === 3 && busy ? '−' : '×' }}</button>
    </header>
    <ol class="md-steps" aria-label="Installation steps">
      <li v-for="(label,i) in steps" :key="label" :aria-current="phase === i ? 'step' : undefined" :class="{ 'md-done':phase > i || result }">
        <b>{{ phase > i || result ? '✓' : i + 1 }}</b>{{ label }}
      </li>
    </ol>
    <div ref="body" class="md-wizbody" tabindex="-1">
      <section v-if="conflicts.length" class="md-conflict">
        <h3 role="alert">Monitoring CRDs already exist</h3>
        <p>These definitions block installation cluster-wide. Changing the namespace won’t resolve the conflict.</p>
        <div v-for="group in conflicts" :key="group.group" class="md-crdgroup">
          <strong>{{ group.title }}</strong>
          <div v-for="row in group.rows.filter(r=>r.blocking)" :key="row.name" class="md-crdrow">
            <code>{{ row.name }}</code>
            <small v-if="row.release || row.namespace">Helm release · {{ row.release || 'Unknown' }} · Namespace · {{ row.namespace || 'Unknown' }}</small>
          </div>
          <small v-if="!group.rows.some(r=>r.blocking && (r.release || r.namespace))">No Helm release or namespace recorded on the blocking CRDs.</small>
          <p class="md-usage" role="status">{{ usageSummary(group.rows) }}</p>
          <details class="md-crdlist">
            <summary>CRDs and usage ({{ group.rows.length }})</summary>
            <div v-for="row in group.rows" :key="row.name" class="md-crdrow">
              <code>{{ row.name }}</code>
              <small>{{ row.blocking ? 'Blocking' : 'Related' }} · {{ usageLabel(row.usage) }}</small>
              <small v-if="row.release || row.namespace">Helm release · {{ row.release || 'Unknown' }} · Namespace · {{ row.namespace || 'Unknown' }}</small>
            </div>
          </details>
        </div>
        <p>Helm can leave CRDs behind after uninstall. Verify ownership before removing any CRD. Deleting it also deletes its custom resources.</p>
        <a :href="'/dashboard/c/'+cluster.id+'/explorer/apiextensions.k8s.io.customresourcedefinition'" target="_blank" rel="noopener noreferrer">Open CRDs in Rancher ↗</a>
      </section>
      <template v-else-if="phase === 0 && info">
        <h3>Monitoring stack</h3>
        <div class="md-stackoptions">
          <button v-for="(item,k) in stacks" :key="k" type="button" :aria-pressed="form.stack === k" :disabled="!!busy" @click="select(k)">
            <strong><i></i>{{ item.title }}</strong>
            <small>{{ item.chart }}</small>
          </button>
        </div>
        <label>Chart repository
          <select v-model="selected" :disabled="!!busy" @change="error = ''">
            <option v-if="!official" value="">Add official repository · {{ stack.repo }}</option>
            <option v-for="r in info.repos" :key="r.name" :value="r.name" :disabled="!r.enabled || r.state !== 'active' || !r.install">
              {{ r.name }}{{ r.name === official?.name ? ' · Official' : '' }}
            </option>
          </select>
        </label>
        <div v-if="!repo" class="md-callout">
          <strong>Add a cluster-wide Helm repository</strong>
          <p>{{ stack.url }}</p>
          <p>This creates a repository on {{ cluster.name }}. It remains if you cancel the next step. No chart is installed yet.</p>
        </div>
        <div v-else class="md-callout">
          <strong>{{ repo.name === official?.name ? 'Official repository' : 'Existing repository' }}</strong>
          <p v-if="repo.name !== official?.name">Verify that you trust this source and that it contains {{ stack.chart }}.</p>
          <p v-if="repo.insecure" class="md-fail">TLS verification is disabled for this repository.</p>
          <p>Only stable versions compatible with Kubernetes {{ info.version }} are offered.</p>
        </div>
      </template>
      <template v-else-if="phase === 1">
        <div class="md-wizpair">
          <label>Namespace<input v-model.trim="form.namespace" maxlength="63" :disabled="!!busy" autocomplete="off"></label>
          <label>Chart version
            <select v-model="version" :disabled="!!busy">
              <option v-for="(item,i) in choices" :key="item.version" :value="item.version">{{ item.version }}{{ i === 0 ? ' · Latest stable' : '' }}</option>
            </select>
          </label>
        </div>
        <div class="md-context">{{ stack.title }} · {{ repo.name }} / {{ stack.chart }}</div>
        <label class="md-check"><input v-model="form.grafana" type="checkbox" :disabled="!!busy">Include Grafana</label>
        <label class="md-check"><input v-model="form.persistent" type="checkbox" :disabled="!!busy || !info.classes.length">Persistent storage for metrics</label>
        <template v-if="form.persistent">
          <div class="md-wizpair md-storage">
            <label>StorageClass
              <select v-model="form.storageClass" :disabled="!!busy">
                <option disabled value="">Choose a StorageClass</option>
                <option v-for="sc in info.classes" :key="sc.name" :value="sc.name">{{ sc.name }}{{ sc.isDefault ? ' · Default' : '' }}</option>
              </select>
            </label>
            <label>Size (GiB)<input v-model.number="form.size" type="number" step="1" min="1" :disabled="!!busy"></label>
          </div>
          <div v-if="storage" class="md-context">{{ storage.driver }} · {{ storage.binding }} · ReadWriteOnce</div>
        </template>
        <div v-else class="md-context">{{ !info.classes.length ? 'No StorageClass available. ' : '' }}Metrics are stored on ephemeral storage and can be lost when pods are replaced.</div>
        <details class="md-advanced" :open="!!form.extra">
          <summary>Advanced Helm values</summary>
          <label>Additional values (YAML)
            <textarea v-model="form.extra" rows="6" maxlength="65536" :disabled="!!busy" spellcheck="false" :placeholder="form.stack === 'vm' ? 'vmsingle:\n  spec:\n    retentionPeriod: &quot;1&quot;' : 'prometheus:\n  prometheusSpec:\n    retention: 10d'"></textarea>
          </label>
          <div class="md-context">Use trusted values only. Reference existing Secrets instead of pasting credentials. Changing stacks clears these values.</div>
        </details>
      </template>
      <template v-else-if="phase === 2">
        <h3>Review installation</h3>
        <dl>
          <dt>Cluster</dt><dd>{{ cluster.name }} · {{ plan.kubernetes }}</dd>
          <dt>Namespace</dt><dd>{{ plan.namespace }} {{ plan.namespaceUID ? '· Existing' : '· Create new' }}</dd>
          <dt>Helm chart</dt><dd>{{ plan.repo.name }}/{{ plan.stack.chart }} · {{ plan.version.version }}</dd>
          <dt>Release</dt><dd>{{ plan.stack.release }}</dd>
          <dt>Grafana</dt><dd>{{ form.grafana ? 'Included' : 'Disabled' }}</dd>
          <dt>Metrics storage</dt><dd>{{ form.persistent ? form.size + ' GiB · ' + form.storageClass : 'Ephemeral' }}</dd>
        </dl>
        <details class="md-advanced"><summary>Helm values</summary><pre>{{ plan.yaml }}</pre></details>
        <div class="md-callout">This installs workloads, cluster-wide permissions and custom resource definitions. Volumes and definitions may remain after uninstall.</div>
      </template>
      <template v-else-if="phase === 3">
        <h3 class="md-progress" role="status"><i v-if="busy" class="md-spinner"></i>{{ error ? 'Installation not confirmed' : stage }}</h3>
        <p>{{ plan.stack.title }} · {{ plan.namespace }}/{{ plan.stack.release }}</p>
        <p v-if="operation">Operation · {{ operation }}</p>
        <p v-if="busy">You can minimize this window. A submitted Helm operation continues in Rancher.</p>
        <p v-if="result === 'Deployed'">Metrics are not available yet. The dashboard will check again on its next refresh.</p>
        <p v-if="error">Check Apps → Recent Operations and Installed Apps before retrying. No resources are deleted automatically.</p>
        <a :href="'/dashboard/c/'+cluster.id+'/apps/catalog.cattle.io.app'" target="_blank" rel="noopener noreferrer">Open Installed Apps ↗</a>
      </template>
      <p v-if="busy && phase !== 3" class="md-progress" role="status"><i class="md-spinner"></i>{{ busy }}…</p>
    </div>
    <div v-if="error" class="md-wizerror" role="alert">{{ error }}</div>
    <footer>
      <button v-if="phase === 3" class="md-primary" @click="close">{{ busy ? 'Minimize' : 'Done' }}</button>
      <template v-else>
        <button class="md-secondary" :disabled="!!busy && !!info" @click="close">Cancel</button>
        <button v-if="phase > 0" class="md-secondary" :disabled="!!busy" @click="go(phase-1)">Back</button>
        <button v-if="!info" class="md-primary" :disabled="!!busy" @click="load">Retry checks</button>
        <button v-else-if="phase === 0" class="md-primary" :disabled="!!busy" @click="configure">{{ repo ? 'Continue' : 'Add repository & continue' }}</button>
        <button v-else-if="phase === 1" class="md-primary" :disabled="!!busy" @click="review">Review installation</button>
        <button v-else class="md-primary" :disabled="!!busy" @click="install">Install on {{ cluster.name }}</button>
      </template>
    </footer>
  </dialog>
</template>
