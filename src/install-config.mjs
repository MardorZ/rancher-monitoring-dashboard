import valid from 'semver/functions/valid.js';
import prerelease from 'semver/functions/prerelease.js';
import satisfies from 'semver/functions/satisfies.js';
import rcompare from 'semver/functions/rcompare.js';
import { parseDocument, stringify } from 'yaml';

export const stacks = {
  vm: {
    title:'VictoriaMetrics', chart:'victoria-metrics-k8s-stack', release:'vmks',
    repo:'victoriametrics', url:'https://victoriametrics.github.io/helm-charts/'
  },
  prom: {
    title:'Prometheus', chart:'kube-prometheus-stack', release:'kps',
    repo:'prometheus-community', url:'https://prometheus-community.github.io/helm-charts/'
  }
};
export function check(ok, message) {
  if (!ok) throw new Error(message);
}
export function name(value, label = 'Namespace') {
  check(typeof value === 'string' && value.length <= 63 && /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(value),
    label + ' must be a DNS label of 1–63 lowercase letters, digits or hyphens, starting and ending with a letter or digit.');
  return value;
}
export function chartVersions(index, chart, gitVersion) {
  const versions = index?.entries?.[chart];
  check(Array.isArray(versions), 'The selected repository does not contain ' + chart + '.');
  // Kubernetes vendors append build identifiers that are not upstream prereleases.
  const kube = gitVersion?.match(/^v?(\d+\.\d+\.\d+)/)?.[1];
  check(valid(kube), 'Cannot verify the target Kubernetes version.');
  const compatible = versions.filter(v => v.name === chart && !v.deprecated && valid(v.version) && !prerelease(v.version)
    && (!v.kubeVersion || satisfies(kube,v.kubeVersion)));
  check(compatible.length, 'No stable chart version matches Kubernetes ' + kube + '.');
  return compatible.sort((a,b) => rcompare(a.version,b.version))
    .map(({version,appVersion,digest}) => ({version,appVersion,digest}));
}

export function storageOptions(items) {
  const classes = items.filter(c => !c.metadata.deletionTimestamp).map(({metadata,provisioner,volumeBindingMode}) => ({
    name:metadata.name, uid:metadata.uid, driver:provisioner, binding:volumeBindingMode || 'Immediate',
    isDefault:['storageclass.kubernetes.io/is-default-class','storageclass.beta.kubernetes.io/is-default-class']
      .some(k => metadata.annotations?.[k] === 'true')
  })).sort((a,b) => a.name.localeCompare(b.name));
  const defaults = classes.filter(c => c.isDefault);
  return { classes, defaultClass:defaults.length === 1 ? defaults[0].name : '' };
}

function mapping(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}
function validate(value, depth = 0) {
  check(depth < 40, 'Helm values are nested too deeply.');
  if (value && typeof value === 'object') {
    for (const [k,v] of Object.entries(value)) {
      check(!['__proto__','prototype','constructor','<<'].includes(k), 'Unsupported YAML key.');
      validate(v,depth+1);
    }
  } else if (typeof value === 'number') {
    check(Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)), 'Unsupported numeric value. Quote large numbers.');
  }
}
function parseOverrides(text) {
  if (!text?.trim()) return {};
  check(text.length <= 65536, 'Additional Helm values are limited to 64 KiB.');
  let values;
  try {
    const doc = parseDocument(text, { schema:'core', stringKeys:true, prettyErrors:false, logLevel:'error' });
    if (doc.errors.length || doc.warnings.length) throw Error();
    values = doc.toJS({maxAliasCount:0});
  } catch {
    throw Error('Invalid YAML. Use one mapping with unique keys, without aliases or custom tags.');
  }
  check(mapping(values), 'Helm values must be a YAML mapping.');
  validate(values);
  return values;
}

function setManaged(values, path, value) {
  let obj = values;
  const keys = path.split('.');
  const last = keys.pop();
  for (const k of keys) {
    if (!Object.hasOwn(obj,k)) obj[k] = {};
    check(mapping(obj[k]), 'Additional values conflict with ' + path + '.');
    obj = obj[k];
  }
  check(!Object.hasOwn(obj,last), path + ' is controlled by the wizard. Remove it from additional values.');
  obj[last] = value;
}
export function installConfig(form, classes) {
  const stack = stacks[form.stack];
  check(Object.hasOwn(stacks,form.stack), 'Choose a monitoring stack.');
  const namespace = name(form.namespace);
  const values = parseOverrides(form.extra);
  check(!values.namespaceOverride && !values.global?.namespaceOverride, 'Use the namespace field instead of a namespace override.');
  setManaged(values,'grafana.enabled',!!form.grafana);
  let storage = null, storageClass = null;
  if (form.persistent) {
    storageClass = classes.find(c => c.name === form.storageClass);
    check(storageClass, 'Select a StorageClass available on the target cluster.');
    check(Number.isSafeInteger(form.size) && form.size > 0, 'Enter a positive whole number of GiB.');
    storage = { storageClassName:storageClass.name, accessModes:['ReadWriteOnce'], resources:{requests:{storage:form.size + 'Gi'}} };
  }
  if (form.stack === 'vm') {
    check(values.vmsingle?.enabled !== false && !values.vmcluster?.enabled, 'The wizard supports VMSingle. Keep VMSingle enabled and VMCluster disabled.');
    // A null override removes the chart's default VMSingle volume.
    setManaged(values,'vmsingle.spec.storage',storage);
  } else {
    check(values.prometheus?.enabled !== false, 'Keep Prometheus enabled for this installation.');
    setManaged(values,'prometheus.prometheusSpec.storageSpec',storage ? {volumeClaimTemplate:{spec:storage}} : {emptyDir:{}});
  }
  return { stack, namespace, values, storageClass, yaml:stringify(values,{lineWidth:0}) };
}
