import { clusterPath, discover } from './discovery.mjs';
import { crdConflicts, inspectUsage } from './crd-conflicts.mjs';
import { chartVersions, check, installConfig, name, stacks, storageOptions } from './install-config.mjs';

const repos = '/v1/catalog.cattle.io.clusterrepos';
const operations = '/v1/catalog.cattle.io.operations';
const apps = '/apis/catalog.cattle.io/v1/apps';
const storage = '/apis/storage.k8s.io/v1/storageclasses';
const ns = '/api/v1/namespaces';
const reviews = '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews';
const definitions = '/apis/apiextensions.k8s.io/v1/customresourcedefinitions';
const metadata = 'application/json;as=PartialObjectMetadataList;g=meta.k8s.io;v=v1';
const knownCharts = ['rancher-monitoring','kube-prometheus-stack','prometheus','victoria-metrics-single',
  'victoria-metrics-k8s-stack','victoria-metrics-cluster','victoria-metrics-operator','prometheus-operator'];
const strip = s => s?.replace(/\/+$/,'');
function repoPath(repo) {
  check(typeof repo === 'string' && repo.length <= 253 && repo.split('.').every(part=>name(part,'Repository name')),
    'Invalid repository name.');
  return repos + '/' + repo;
}

export async function request(path, {body, signal, accept} = {}) {
  const headers = { Accept:accept || 'application/json' };
  if (body) {
    headers['Content-Type'] = 'application/json';
    const csrf = document.cookie.split('; ').find(s => s.startsWith('CSRF='));
    if (csrf) headers['x-api-csrf'] = decodeURIComponent(csrf.slice(5));
  }
  const timer = AbortSignal.timeout(body ? 90000 : 45000);
  const response = await fetch(path, {
    method:body ? 'POST' : 'GET', headers, body:body ? JSON.stringify(body) : undefined,
    credentials:'same-origin', mode:'same-origin', redirect:'error', cache:'no-store',
    signal:signal ? AbortSignal.any([signal,timer]) : timer
  });
  if (!response.ok) {
    const code = response.status;
    const label = ({401:'Sign in again',403:'Access denied',404:'Resource not found',409:'Resource already exists'})[code] || 'Rancher request failed';
    // Untrusted error bodies may include user-supplied values.
    throw Object.assign(Error(label + ' (HTTP ' + code + ') for ' + path.split('?')[0] + '.'),{status:code});
  }
  return response.json();
}

export function delay(ms, signal) {
  return new Promise((resolve,reject) => {
    signal?.throwIfAborted();
    const timeout = setTimeout(() => { signal?.removeEventListener('abort',cancel); resolve(); },ms);
    function cancel() { clearTimeout(timeout); reject(signal.reason); }
    signal?.addEventListener('abort',cancel,{once:true});
  });
}
function list(response) {
  const records = response?.kind === 'PartialObjectMetadataList' && response.items == null ? [] : response?.items || response?.data;
  check(Array.isArray(records) && !response.metadata?.continue && !response.pagination?.next, 'Rancher returned an incomplete resource list.');
  return records;
}
function repoInfo(r) {
  const {name,uid,generation,state} = r.metadata;
  return { name, uid, generation, state:state?.name, install:!!r.actions?.install,
    enabled:r.spec?.enabled !== false && !r.metadata.deletionTimestamp,
    url:r.spec?.gitRepo ? '' : r.spec?.url, insecure:r.spec?.insecureSkipTLSVerify === true };
}
export function officialRepo(records,stack) {
  return records.find(r => strip(r.url) === strip(stack.url) && r.enabled && !r.insecure);
}
export function operationState(op) {
  const status = op.status || {};
  const conditions = status.conditions || [];
  const has = (key,value) => conditions.some(c => c.type === key && c.status === value);
  const state = op.metadata?.state;
  if (state?.error || ['failed','error'].includes(state?.name) || has('Stalled','True') || has('Failed','True')) return 'failed';
  if (has('Reconciling','True') || state?.transitioning) return 'waiting';
  return state?.name === 'active' || has('Succeeded','True') || (has('Reconciling','False') && has('Stalled','False')) ? 'complete' : 'waiting';
}

export function createInstaller(cluster, signal, call=request, pause=delay) {
  const root = clusterPath(cluster.id);
  const get = (path,accept) => call(root+path,{signal,accept});
  const post = (path,body) => call(root+path,{signal,body});
  async function optional(path) {
    try { return await get(path); }
    catch (e) { if (e.status !== 404) throw e; }
  }
  async function allowed(verb,resource,group='',namespace) {
    const r = await post(reviews,{apiVersion:'authorization.k8s.io/v1',kind:'SelfSubjectAccessReview',
      spec:{ resourceAttributes:{verb,group,resource,namespace} }});
    check(r.status?.allowed === true,'Missing permission to ' + verb + ' ' + resource + (namespace ? ' in ' + namespace : '') + '.');
  }
  async function permissions(namespace, createNS, persistent) {
    await Promise.all([
      allowed('create','apps','catalog.cattle.io',namespace),
      allowed('create','clusterroles','rbac.authorization.k8s.io'),
      allowed('create','customresourcedefinitions','apiextensions.k8s.io'),
      allowed('create','deployments','apps',namespace),
      allowed('get','operations','catalog.cattle.io',namespace),
      createNS && allowed('create','namespaces'),
      persistent && allowed('create','persistentvolumeclaims','',namespace)
    ]);
  }
  async function inspect() {
    const [services, releases, crds, namespaces, classes, server, workloads] = await Promise.all([
      get('/api/v1/services'),get(apps),get(definitions,metadata),get(ns,metadata),get(storage),get('/version'),
      get('/apis/apps/v1/deployments',metadata)
    ]);
    const active = list(releases);
    const conflict = active.find(app => knownCharts.includes(app.spec?.chart?.metadata?.name));
    if (conflict) throw Error('Monitoring chart '+conflict.spec.chart.metadata.name+' is already installed as '+
      conflict.metadata.namespace+'/'+conflict.metadata.name+'. Check Apps → Installed Apps before continuing.');
    const service = discover(cluster.id,list(services))[0];
    if (service) throw Error('A monitoring service already exists at '+service.ns+'/'+service.name+'. Refresh the dashboard.');
    const operator = list(workloads).find(({metadata:m}) =>
      /(?:^|[- ])(?:prometheus-operator|victoria-metrics-operator|vmoperator)(?:[- ]|$)/.test(
        [m.name,m.labels?.['app.kubernetes.io/name']].join(' ')));
    if (operator) throw Error('A monitoring operator already exists. Review the deployment '+
      operator.metadata.namespace+'/'+operator.metadata.name+' in Rancher.');
    const conflicts = crdConflicts(list(crds));
    if (conflicts.length) {
      const names = conflicts.flatMap(group=>group.rows.filter(r=>r.blocking).map(r=>r.name));
      throw Object.assign(Error('Monitoring CRDs already exist: '+names.join(', ')),{conflicts});
    }
    return { ...storageOptions(list(classes)), version:server.gitVersion, namespaces:list(namespaces).map(n=>n.metadata),
      releases:active.map(a=>a.metadata.namespace+'/'+a.metadata.name) };
  }
  async function prepare() {
    const [info,records] = await Promise.all([inspect(),get(repos+'?limit=-1')]);
    return {...info,repos:list(records).map(repoInfo)};
  }
  async function addRepo(key,records) {
    check(Object.hasOwn(stacks,key),'Unknown stack.');
    const stack = stacks[key];
    check(!records.some(r => r.name === stack.repo || strip(r.url) === strip(stack.url)),
      'A repository with this name or URL already exists. Check Apps → Repositories and refresh the wizard.');
    await Promise.all([allowed('create','clusterrepos','catalog.cattle.io'),
      allowed('create','clusterroles','rbac.authorization.k8s.io'),
      allowed('create','customresourcedefinitions','apiextensions.k8s.io')]);
    const created = await post('/apis/catalog.cattle.io/v1/clusterrepos',{
      apiVersion:'catalog.cattle.io/v1',kind:'ClusterRepo',metadata:{name:stack.repo},spec:{url:stack.url}
    });
    for (let i=0;i<60;i++) {
      const current = await optional(repoPath(stack.repo));
      if (current) {
        const repo = repoInfo(current);
        check(repo.uid === created.metadata.uid && officialRepo([repo],stack),'Repository identity changed. Review Apps → Repositories.');
        if (repo.state === 'active') return repo;
        // A newly created repository can briefly report an error before its first download.
        if (i >= 15) check(!current.metadata.state?.error,'Rancher could not synchronize the new repository. Check Apps → Repositories.');
      }
      await pause(2000,signal);
    }
    throw Error('The repository has been added but is not ready yet. Check Apps → Repositories and reopen this wizard.');
  }
  async function versions(repo, stack, kube) {
    const now = repoInfo(await get(repoPath(repo.name)));
    check(now.uid && now.uid === repo.uid && now.generation === repo.generation && now.enabled && now.state === 'active',
      'The selected repository is not active or has changed. Reopen this wizard.');
    check(now.install,'Rancher does not allow chart installation from this repository.');
    return chartVersions(await get(repoPath(repo.name)+'?link=index'),stack.chart,kube);
  }
  async function review(form,repo,version) {
    const info = await inspect();
    const config = installConfig(form,info.classes);
    const target = info.namespaces.find(n => n.name === config.namespace);
    check(!target?.deletionTimestamp,'This namespace is terminating.');
    check(!info.releases.includes(config.namespace+'/'+config.stack.release),'That Helm release already exists in this namespace.');
    const [choices] = await Promise.all([
      versions(repo,config.stack,info.version),
      permissions(config.namespace,!target,form.persistent)
    ]);
    const found = choices.find(c => c.version === version.version);
    check(found && found.digest === version.digest,'The chart version changed. Reload the available versions.');
    return {...config, repo, version:found, namespaceUID:target?.uid, kubernetes:info.version};
  }
  async function submit(plan, progress) {
    if (!plan.namespaceUID) {
      progress('Creating namespace');
      await post(ns,{apiVersion:'v1',kind:'Namespace',metadata:{name:plan.namespace}});
    }
    const {stack,repo,version,namespace,values} = plan;
    progress('Submitting Helm installation');
    const result = await post(repoPath(repo.name)+'?action=install',{
      namespace,timeout:'600s',wait:true,noHooks:false,skipCRDs:false,disableOpenAPIValidation:false,
      charts:[{chartName:stack.chart,releaseName:stack.release,version:version.version,values,
        annotations:{'catalog.cattle.io/ui-source-repo-type':'cluster','catalog.cattle.io/ui-source-repo':repo.name}}]
    });
    const operation = name(result.operationNamespace,'Operation namespace') + '/' + name(result.operationName,'Operation');
    progress('Waiting for Helm',operation);
    for (let i=0;i<155;i++) {
      const op = await optional(operations+'/'+operation);
      if (op) {
        check((!op.status?.releaseName || op.status.releaseName === stack.release) &&
          (!op.status?.namespace || op.status.namespace === namespace),'Unexpected Helm operation. Verify the release in Rancher.');
        const state = operationState(op);
        check(state !== 'failed','Helm reported a failure. Review the operation logs in Apps → Recent Operations.');
        if (state === 'complete') {
          const app = await optional('/apis/catalog.cattle.io/v1/namespaces/'+namespace+'/apps/'+stack.release);
          const status = app?.spec?.info?.status;
          check(status !== 'failed','The release failed. Check Apps → Installed Apps.');
          if (status === 'deployed' && app.spec.chart?.metadata?.name === stack.chart && app.spec.chart.metadata.version === version.version) return;
        }
      }
      await pause(4500,signal);
    }
    throw Error('Rancher has not confirmed the deployment. Check Apps → Recent Operations before retrying.');
  }
  let started = false;
  async function install(plan,form,progress) {
    check(!started,'An installation was already submitted.');
    started = true;
    progress('Rechecking cluster and access');
    const fresh = await review(form,plan.repo,plan.version);
    check(fresh.namespaceUID === plan.namespaceUID && fresh.storageClass?.uid === plan.storageClass?.uid &&
      fresh.namespace === plan.namespace && fresh.stack.chart === plan.stack.chart && fresh.yaml === plan.yaml &&
      fresh.kubernetes === plan.kubernetes, 'Target or settings changed. Review the installation again.');
    return submit(fresh,progress);
  }
  function usage(conflicts, cancel) {
    const scope = signal ? AbortSignal.any([signal,cancel]) : cancel;
    return inspectUsage(conflicts,(path,accept)=>call(root+path,{signal:scope,accept}),metadata,scope);
  }
  return {prepare, addRepo, versions, review, install, usage};
}
