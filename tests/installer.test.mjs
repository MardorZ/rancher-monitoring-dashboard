import test from 'node:test';
import assert from 'node:assert/strict';
import { chartVersions, storageOptions, installConfig, stacks } from '../src/install-config.mjs';
import { createInstaller, officialRepo, operationState, request } from '../src/installer.mjs';
import { crdConflicts, usageSummary } from '../src/crd-conflicts.mjs';

const cluster = {id:'c-example',name:'Example'};
const storage = (name,driver,isDefault=false) => ({
  metadata:{name,uid:'uid-'+name,annotations:{'storageclass.kubernetes.io/is-default-class':String(isDefault)}},
  provisioner:driver,volumeBindingMode:'WaitForFirstConsumer'
});
const classes = [storage('fast','driver.longhorn.io',true),storage('remote','nfs.csi.k8s.io')];
const config = {stack:'vm',namespace:'monitoring',grafana:true,persistent:true,storageClass:'fast',size:20,extra:''};
const release = {name:stacks.vm.chart, version:'1.2.3', digest:'original',kubeVersion:'>=1.25.0-0'};
const repo = {metadata:{name:stacks.vm.repo,uid:'repo-uid',generation:1,state:{name:'active'}},
  spec:{url:stacks.vm.url},actions:{install:'ignored'}};

test('a single default is preselected, independent of provisioner and binding mode',()=>{
  const all=[...classes,storage('block','linstor.csi.linbit.com'),storage('local','directpv-min-io')];
  const options=storageOptions(all);
  assert.equal(options.classes.length,4);
  assert.equal(options.defaultClass,'fast');
  assert.equal(options.classes[0].binding,'WaitForFirstConsumer');
  assert.equal(storageOptions(all.slice(1)).defaultClass,'');
  assert.equal(storageOptions([...all,storage('more','other',true)]).defaultClass,'');
  assert.equal(storageOptions([]).defaultClass,'');
});
test('chart selection excludes deprecated, prerelease and unsupported versions and sorts semantically',()=>{
  const chart=stacks.vm.chart;
  const entries=['1.1.0','1.9.9','1.12.0','2.0.0-beta.3','bad'].map(version=>({...release,version}));
  entries.push({...release,version:'3.0.0',deprecated:true},{...release,version:'4.0.0',kubeVersion:'>=1.37.0'});
  const index={entries:{[chart]:entries}};
  assert.deepEqual(chartVersions(index,chart,'v1.36.4+rke2r1').map(c=>c.version),['1.12.0','1.9.9','1.1.0']);
  assert.throws(()=>chartVersions(index,chart,'v1.23.1'));
  assert.throws(()=>chartVersions(index,stacks.prom.chart,'v1.35.0'));
});
test('only enabled official HTTPS repositories are selected automatically',()=>{
  const good={url:stacks.prom.url.replace(/\/$/,''),enabled:true};
  assert.equal(officialRepo([{...good,enabled:false},{...good,insecure:true},{...good,url:good.url+'.example.org'},good],stacks.prom),good);
});
test('each chart gets its own PVC structure, Grafana toggle and optional ephemeral override',()=>{
  const sc=storageOptions(classes).classes;
  const claim={storageClassName:'fast',accessModes:['ReadWriteOnce'],resources:{requests:{storage:'20Gi'}}};
  assert.deepEqual(installConfig(config,sc).values.vmsingle.spec.storage,claim);
  assert.equal(installConfig({...config,persistent:false},[]).values.vmsingle.spec.storage,null);
  const prom={...config,stack:'prom',grafana:false,extra:'prometheus:\n  prometheusSpec:\n    retention: 12d'};
  const values=installConfig(prom,sc).values;
  assert.equal(values.grafana.enabled,false);
  assert.equal(values.prometheus.prometheusSpec.retention,'12d');
  assert.deepEqual(values.prometheus.prometheusSpec.storageSpec.volumeClaimTemplate.spec,claim);
  assert.deepEqual(installConfig({...prom,persistent:false},[]).values.prometheus.prometheusSpec.storageSpec,{emptyDir:{}});
});
test('invalid namespaces, storage and unsafe or contradictory Helm values are rejected',()=>{
  for (const change of [{namespace:'Bad/path'},{namespace:'x'.repeat(64)},{size:0},{size:1.2},{storageClass:'missing'}]) {
    assert.throws(()=>installConfig({...config,...change},storageOptions(classes).classes));
  }
  for(const extra of ['key: [','a: 1\na: 2','---\na: b\n---\nc: d','[a,b]','__proto__: {bad: 1}','a: &k yes\nb: *k','namespaceOverride: other','grafana: {enabled: false}','vmsingle: {spec: {storage: {}}}']){
    assert.throws(()=>installConfig({...config,persistent:false,extra},[]),extra);
  }
  assert.equal({}.bad,undefined);
});
function fixture() {
  const calls=[],state={list:[],storage:structuredClone(classes),index:structuredClone(release),ns:[],allowed:true,conflict:false,crds:[],operation:'active'};
  const api=createInstaller(cluster,undefined,async (path,{body})=>{
    const prefix='/k8s/clusters/c-example';
    assert.ok(path.startsWith(prefix+'/'));
    const route=path.slice(prefix.length);
    if(body) calls.push([route,body]);
    if(route.endsWith('/services') || route.endsWith('/deployments'))return {items:[]};
    if(route.endsWith('/apps'))return {items:state.conflict?[{metadata:{name:'stack',namespace:'ops'},spec:{chart:{metadata:{name:stacks.prom.chart}}}}]:[]};
    if(route.endsWith('/customresourcedefinitions'))return {items:state.crds};
    if(route.endsWith('/storageclasses'))return {items:state.storage};
    if(route.endsWith('/namespaces'))return body?{metadata:body.metadata}:{items:state.ns};
    if(route==='/version')return {gitVersion:'v1.36.0'};
    if(route.endsWith('clusterrepos?limit=-1'))return {data:state.list};
    if(route.endsWith('/selfsubjectaccessreviews'))return {status:{allowed:state.allowed}};
    if(route.endsWith('/clusterrepos'))return repo;
    if(route.endsWith('/victoriametrics'))return repo;
    if(route.endsWith('?link=index'))return {entries:{[stacks.vm.chart]:[state.index]}};
    if(route.endsWith('?action=install'))return {operationNamespace:'monitoring',operationName:'helm-operation-xyz'};
    if(route.endsWith('/helm-operation-xyz'))return {metadata:{state:{name:state.operation}}};
    if(route.endsWith('/apps/vmks'))return {spec:{info:{status:'deployed'},chart:{metadata:release}}};
    throw Error('Unexpected request '+route);
  },async()=>{});
  return {api,state,writes:()=>calls.filter(([k])=>!k.endsWith('/selfsubjectaccessreviews'))};
}
test('repository addition requires access and cannot replace an existing source',async()=>{
  const {api,state,writes}=fixture();
  const info=await api.prepare();
  assert.equal(writes().length,0);
  state.allowed=false;
  await assert.rejects(api.addRepo('vm',info.repos),/Missing permission/);
  state.allowed=true;
  await assert.rejects(api.addRepo('vm',[{name:'victoriametrics'}]),/already exists/);
  assert.equal(writes().length,0);
  const added=await api.addRepo('vm',info.repos);
  assert.equal(added.name,'victoriametrics');
  assert.deepEqual(writes().map(([path,data])=>[path,data.spec.url]),[['/apis/catalog.cattle.io/v1/clusterrepos',stacks.vm.url]]);
});
test('preflight refuses conflicting releases, CRDs and missing permissions before persistent writes',async()=>{
  const {api,state,writes}=fixture();
  state.conflict=true;
  await assert.rejects(api.prepare(),/kube-prometheus-stack is already installed as ops\/stack/);
  state.conflict=false;
  state.crds=[{metadata:{name:'vmsingles.operator.victoriametrics.com'}}];
  await assert.rejects(api.prepare(),/CRDs already exist: vmsingles\.operator\.victoriametrics\.com/);
  state.crds=[];
  state.list=[repo];
  const info=await api.prepare();
  state.allowed=false;
  await assert.rejects(api.review(config,info.repos[0],release),/Missing permission/);
  assert.equal(writes().length,0);
});
const crd = (name,annotations) => ({metadata:{name,annotations}});
test('only actual blockers activate group diagnostics, preserving Helm metadata when present',()=>{
  const alert=crd('alertmanagers.monitoring.coreos.com');
  const rule=crd('vmrules.operator.victoriametrics.com');
  const prom=crd('prometheuses.monitoring.coreos.com',{'meta.helm.sh/release-name':'my-stack','meta.helm.sh/release-namespace':'platform'});
  const vm=crd('vmclusters.operator.victoriametrics.com');
  const other=crd('vmsingles.operator.victoriametrics.com.example');
  assert.deepEqual(crdConflicts([alert,rule,other]),[]);
  const [v,p]=crdConflicts([alert,rule,other,vm,prom]);
  assert.deepEqual(v.rows.map(r=>r.name),[vm.metadata.name,rule.metadata.name]);
  assert.equal(v.rows[0].namespace,undefined);
  assert.deepEqual(p.rows.map(r=>r.blocking),[true,false]);
  assert.equal(p.rows[0].release,'my-stack');
  assert.equal(p.rows[0].namespace,'platform');
});
test('usage discovery counts each kind once and distinguishes resources, partial responses and denied access',async()=>{
  const group='operator.victoriametrics.com';
  const definitions=['vmsingles','vmclusters','vmrules','vmusers'].map(k=>crd(k+'.'+group));
  const conflicts=crdConflicts(definitions);
  const seen=[];
  const lookup=async(path,{accept,body})=>{
    assert.equal(body,undefined);
    const root='/k8s/clusters/c-example/apis/'+group;
    assert.ok(path.startsWith(root));
    const route=path.slice(root.length);
    if (!route) return {versions:[{version:'v1'},{version:'v1beta1'}]};
    if (route==='/v1'||route==='/v1beta1') {
      const names=route==='/v1'?['vmsingles','vmrules']:['vmsingles','vmclusters','vmusers'];
      return {resources:names.map(name=>({name,namespaced:true}))};
    }
    assert.match(accept,/PartialObjectMetadataList/);
    seen.push(route);
    if(route.includes('vmclusters'))throw Object.assign(Error(),{status:403});
    const result={kind:'PartialObjectMetadataList',items:null};
    if(route.includes('vmrules'))result.items=['team-a','team-b','team-a'].map(namespace=>({metadata:{namespace}}));
    if(route.includes('vmusers'))result.metadata={continue:'next'};
    return result;
  };
  const api=createInstaller(cluster,undefined,lookup);
  await api.usage(conflicts,new AbortController().signal);
  assert.equal(seen.length,4);
  assert.ok(seen.includes('/v1/vmsingles?limit=100'));
  const rows=conflicts[0].rows;
  assert.equal(rows[0].usage.problem,'Access denied');
  assert.equal(rows[1].usage.count,0);
  assert.match(usageSummary(rows),/incomplete for 2 of 4 CRDs.*3 resources in team-a, team-b/);
  assert.match(usageSummary([rows[1]]),/No custom resources found/);
  const failure=crdConflicts(definitions);
  await createInstaller(cluster,undefined,async()=>{throw Error()}).usage(failure,new AbortController().signal);
  assert.match(usageSummary(failure[0].rows),/incomplete for 4 of 4/);
});
test('recheck rejects changed chart, access, storage, namespace or values after review',async()=>{
  for(const change of ['chart','permission','storage','namespace','values']){
    const {api,state,writes}=fixture();
    state.list=[repo];
    const info=await api.prepare();
    const plan=await api.review(config,info.repos[0],release);
    if(change==='chart')state.index.digest='changed';
    if(change==='permission')state.allowed=false;
    if(change==='storage')state.storage[0].metadata.uid='changed';
    if(change==='namespace')state.ns=[{metadata:{name:'monitoring',uid:'existing'}}];
    await assert.rejects(api.install(plan,{...config,grafana:change!=='values'},()=>{}));
    assert.equal(writes().length,0);
  }
});
test('create a namespace only if missing, submit one pinned install and wait for the corresponding App',async()=>{
  for(const existing of [false,true]){
    const {api,state,writes}=fixture();
    state.list=[repo];
    if(existing)state.ns=[{metadata:{name:'monitoring',uid:'existing'}}];
    const info=await api.prepare();
    const plan=await api.review(config,info.repos[0],release);
    assert.equal(writes().length,0);
    await api.install(plan,config,()=>{});
    await assert.rejects(api.install(plan,config,()=>{}),/already submitted/);
    const install='/v1/catalog.cattle.io.clusterrepos/victoriametrics?action=install';
    assert.deepEqual(writes().map(([path])=>path),existing?[install]:['/api/v1/namespaces',install]);
    assert.equal(writes().at(-1)[1].charts[0].version,release.version);
  }
});
test('operation errors and an uncertain result never submit a second Helm action',async()=>{
  assert.equal(operationState({status:{conditions:[{type:'Stalled',status:'True'}]}}),'failed');
  assert.equal(operationState({metadata:{state:{name:'active',transitioning:true}}}),'waiting');
  for(const operation of ['error','in-progress']){
    const {api,state,writes}=fixture();
    state.list=[repo];state.operation=operation;
    const plan=await api.review(config,(await api.prepare()).repos[0],release);
    await assert.rejects(api.install(plan,config,()=>{}),/failure|not confirmed/);
    assert.equal(writes().filter(([path])=>path.includes('action=install')).length,1);
  }
});
test('Rancher writes stay on the same origin and send the CSRF cookie header without logging error bodies',async t=>{
  globalThis.document={cookie:'test=x; CSRF=example%20value'};
  t.after(()=>delete globalThis.document);
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    assert.equal(options.headers['x-api-csrf'],'example value');
    assert.equal(options.mode,'same-origin');
    assert.equal(options.credentials,'same-origin');
    assert.equal(options.redirect,'error');
    return new Response('sensitive content',{status:403});
  });
  await assert.rejects(request('/test',{body:{}}),e=>e.status===403&&!e.message.includes('sensitive'));
});
