import test from 'node:test';
import assert from 'node:assert/strict';
import { discover, routeFor, clusterPath, customUrl } from '../src/discovery.mjs';
import { unpack, unpackHistory } from '../src/metrics.mjs';
import { createClient, runPool } from '../src/client.mjs';

const cluster = {id:'c-test',name:'Test'};
const svc = (name,port,extra={},labels={},ns='telemetry') => ({
  metadata:{name,namespace:ns,labels},spec:{ports:[{port,name:'web'}],...extra}
});
const vector = (...result) => ({ status:'success',data:{result} });
const value = (key,n,labels={}) => ({metric:{md_stat:key,...labels},value:[123,String(n)]});
const vm = svc('vmsingle-custom',8428), prom = svc('prometheus-operated',9090,{clusterIP:'None'});
const graf = svc('grafana-admin-service',3000);
test('VM, Prometheus and Grafana are discovered without fixed releases or namespaces',()=>{
  const {backends,grafanas}=discover(cluster.id,[vm,prom,graf,svc('app',80,{}, {'app.kubernetes.io/name':'grafana'},'tools')]);
  assert.deepEqual(backends.map(s=>s.kind),['vmsingle','prometheus']);
  assert.equal(grafanas.length,2);
  assert.equal(backends[0].api,'/k8s/clusters/c-test/api/v1/namespaces/telemetry/services/http:vmsingle-custom:web/proxy/api/v1/');
});
test('exclude unrelated services, exporters, non-HTTP ports and external aliases',()=>{
  const invalid = [svc('web-console',9090),svc('grafana-operator',3000),svc('grafana-admin-alerting',9094),
    svc('prometheus-node-exporter',9090),svc('prometheus',9090,{type:'ExternalName'}),
    svc('prometheus-operator',9090),svc('vmagent-test',8429),svc('my-dashboard',3000),
    svc('vmsingle-x',8428,{ports:[{name:'grpc',port:8428}]}),svc('grafana',80,{externalName:'outside'}),
    svc('prometheus',9090,{ports:[{port:9090,protocol:'UDP'}]})];
  assert.deepEqual(discover('local',invalid),{backends:[],grafanas:[]});
});
test('VMSelect uses the Prometheus frontend of tenant 0',()=>{
  const {backends}=discover('local',[svc('vmselect-stack',8481)]);
  assert.match(backends[0].api,/proxy\/select\/0\/prometheus\/api\/v1\/$/);
});
test('choose the web port of the labelled service, prefer regular service to headless alternative',()=>{
  const {backends}=discover('local',[prom,svc('custom',9090,{ports:[{name:'reloader-web',port:8080},{name:'http-web',port:9090}]},{'app.kubernetes.io/name':'prometheus'})]);
  assert.equal(backends[0].name,'custom');
  assert.match(backends[0].api,/http:custom:http-web/);
});
test('standard Ingress, Traefik and HTTPRoute have to refer to the correct backend',()=>{
  const service=discover('local',[graf]).grafanas[0];
  const ref = {name:service.name,port:3000}, host='grafana.example.org';
  const route=spec=>({metadata:{namespace:'telemetry'},spec});
  const ing=route({rules:[{host,http:{paths:[{path:'/dash',backend:{service:{name:service.name,port:{name:'web'}}}}]}}]});
  const traefik=route({routes:[{match:'Host(\x60grafana.example.org\x60)',services:[ref]}]});
  const http=route({hostnames:[host],rules:[{backendRefs:[ref]}]});
  for (const r of [ing,traefik,http]) {
    assert.equal(routeFor(service,[r]),'https://grafana.example.org/'+(r===ing?'dash/':''));
    assert.equal(routeFor({...service,ns:'other'},[r]),undefined);
  }
  assert.equal(routeFor(service,[route({hostnames:['example.org@bad.example.org'],rules:[{backendRefs:[ref]}]})]),undefined);
});
test('reject unsafe handles and custom links',()=>{
  for (const id of ['../other','x/y','https://invalid','']) assert.throws(()=>clusterPath(id));
  for (const link of ['javascript:1','//example.org','https://alice:xyz@example.org','http://example.org']) assert.throws(()=>customUrl(link));
  assert.equal(customUrl('https://example.org/dash'),'https://example.org/dash');
});
test('missing alerts, NaN and missing history samples do not become zero',()=>{
  const {metrics}=unpack(vector(value('nodes',3),value('ram','NaN')));
  assert.deepEqual(metrics,{nodes:3});
  assert.equal(unpack(vector(value('alertSignal',1))).metrics.firing,0);
  assert.deepEqual(unpackHistory(vector({metric:{md_stat:'ram'},values:[[0,'30'],[120,'40']]}),0,60,3),{ram:[30,null,40]});
});
test('count alert instances, retain severity and partial response marker',()=>{
  const r=unpack({...vector(value('alerts',2,{alertname:'Pod',severity:'warning'}),value('alerts',1,{alertname:'Node',severity:'critical'})),isPartial:true});
  assert.equal(r.metrics.firing,3);
  assert.equal(r.alerts[0].name,'Node');
  assert.equal(r.partial,true);
});
test('a new cluster appears when the list is refreshed',async()=>{
  const data=[{id:'local'}], client=createClient(async()=>({data}));
  assert.equal((await client.clusters()).length,1);
  data.push({metadata:{name:'c-new'},spec:{displayName:'Future'}});
  assert.deepEqual((await client.clusters())[1],{id:'c-new',name:'Future'});
});
test('Grafana link works without metrics and no optional route permissions',async()=>{
  const r=await createClient(async path=>{
    if(path.endsWith('/services'))return {items:[graf]};
    throw Error('403');
  }).read(cluster);
  assert.equal(r.state,'absent');
  assert.match(r.grafana.href,/grafana-admin-service:web\/proxy\/$/);
});
test('switch to working backend and retain metrics if query_range fails',async()=>{
  const r=await createClient(async path=>{
    if(path.endsWith('/services'))return {items:[vm,prom]};
    if(path.includes('vmsingle')||path.includes('query_range'))throw Error('timeout');
    return vector(value('cpu',20));
  }).read(cluster);
  assert.equal(r.state,'live');
  assert.equal(r.backend.kind,'prometheus');
  assert.equal(r.metrics.cpu,20);
  assert.equal(r.historyUnavailable,true);
});
test('an empty vector differs from a forbidden connection and from absent monitoring',async()=>{
  const read=get=>createClient(get).read(cluster);
  assert.equal((await read(async()=>{throw Error('403')})).state,'error');
  assert.equal((await read(async()=>({items:[]}))).state,'absent');
  assert.equal((await read(async p=>p.endsWith('/services')?{items:[prom]}:vector())).state,'empty');
});
test('limit concurrent cluster requests to three and stop when cancelled',async()=>{
  let total=0,inflight=0,max=0;
  const controller=new AbortController();
  await runPool(Array(50),async()=>{
    total++;inflight++;max=Math.max(inflight,max);
    await new Promise(resolve=>setTimeout(resolve,2));
    inflight--;controller.abort();
  },controller.signal);
  assert.equal(max,3);
  assert.equal(total,3);
});
