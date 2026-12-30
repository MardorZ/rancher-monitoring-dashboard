import test from 'node:test';
import assert from 'node:assert/strict';
import { discover, clusterPath } from '../src/discovery.mjs';
import { unpack, unpackHistory, formatRate, snapshotQuery } from '../src/metrics.mjs';
import { createClient, runPool } from '../src/client.mjs';

const cluster = {id:'c-test',name:'Test'};
const svc = (name,port,extra={},labels={},ns='telemetry') => ({
  metadata:{name,namespace:ns,labels},spec:{ports:[{port,name:'web'}],...extra}
});
const vector = (...result) => ({ status:'success',data:{result} });
const value = (key,n,labels={}) => ({metric:{md_stat:key,...labels},value:[123,String(n)]});
const vm = svc('vmsingle-custom',8428), prom = svc('prometheus-operated',9090,{clusterIP:'None'});
test('discover VM and Prometheus without fixed releases or namespaces',()=>{
  const backends=discover(cluster.id,[vm,prom,svc('app',80,{}, {'app.kubernetes.io/name':'grafana'},'tools')]);
  assert.deepEqual(backends.map(s=>s.kind),['vmsingle','prometheus']);
  assert.equal(backends[0].api,'/k8s/clusters/c-test/api/v1/namespaces/telemetry/services/http:vmsingle-custom:web/proxy/api/v1/');
});
test('exclude unrelated services, exporters, non-HTTP ports and external aliases',()=>{
  const invalid = [svc('web-console',9090),svc('grafana-operator',3000),svc('grafana-admin-alerting',9094),
    svc('prometheus-node-exporter',9090),svc('prometheus',9090,{type:'ExternalName'}),
    svc('prometheus-operator',9090),svc('vmagent-test',8429),svc('my-dashboard',3000),
    svc('vmsingle-x',8428,{ports:[{name:'grpc',port:8428}]}),svc('grafana',80,{externalName:'outside'}),
    svc('prometheus',9090,{ports:[{port:9090,protocol:'UDP'}]})];
  assert.deepEqual(discover('local',invalid),[]);
});
test('VMSelect uses the Prometheus frontend of tenant 0',()=>{
  const backends=discover('local',[svc('vmselect-stack',8481)]);
  assert.match(backends[0].api,/proxy\/select\/0\/prometheus\/api\/v1\/$/);
});
test('choose the web port of the labelled service, prefer regular service to headless alternative',()=>{
  const backends=discover('local',[prom,svc('custom',9090,{ports:[{name:'reloader-web',port:8080},{name:'http-web',port:9090}]},{'app.kubernetes.io/name':'prometheus'})]);
  assert.equal(backends[0].name,'custom');
  assert.match(backends[0].api,/http:custom:http-web/);
});
test('reject unsafe handles',()=>{
  for (const id of ['../other','x/y','https://invalid','']) assert.throws(()=>clusterPath(id));
});
test('only warning and higher severities contribute to counts and details',()=>{
  const alert=(severity,n=1,alertname='Pod')=>value('alerts',n,{severity,alertname});
  const data=unpack(vector(value('alertSignal',9),alert('none',40),alert('info',2),alert('debug'),alert(''),alert(undefined),
    alert('WARNING',3),alert('error'),alert('Critical'),alert('warning',2,'Watchdog'),alert('warn',2,'DeadMansSwitch')));
  assert.equal(data.metrics.firing,5);
  assert.deepEqual(data.alerts.map(a=>a.severity),['critical','error','warning']);
  assert.equal(unpack(vector(value('alertSignal',2),alert('none'),alert('info'))).metrics.firing,0);
  assert.match(snapshotQuery,/severity=~"[^"]+warning/);
});
test('format network traffic as decimal bytes per second and preserve missing samples',()=>{
  const {metrics}=unpack(vector(value('rx',1234000),value('tx',98700)));
  assert.equal(metrics.network,1332700);
  assert.deepEqual([metrics.rx,metrics.tx,0,null,1200000000].map(formatRate),['1.2 MB/s','99 kB/s','0 B/s','–','1.2 GB/s']);
  assert.equal(unpack(vector(value('tx','NaN'))).metrics.network,undefined);
  assert.match(snapshotQuery,/node_network_receive_bytes_total/);
  assert.match(snapshotQuery,/node_network_transmit_bytes_total/);
});
test('hide incomplete pod limits and keep usable running counts',()=>{
  const rows=[value('nodes',4),value('pods',105),value('podLimit',400)];
  assert.equal(unpack(vector(...rows,value('limitNodes',4))).metrics.podLimit,400);
  const partial=unpack(vector(...rows,value('limitNodes',3))).metrics;
  assert.equal(partial.podLimit,undefined);
  assert.equal(partial.pods,105);
  assert.match(snapshotQuery,/kube_node_status_allocatable/);
  assert.match(snapshotQuery,/kube_node_status_capacity/);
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
test('service discovery does not request routing resources',async()=>{
  const requests=[];
  const r=await createClient(async path=>{
    requests.push(path);
    return {items:[svc('grafana',3000)]};
  }).read(cluster);
  assert.equal(r.state,'absent');
  assert.deepEqual(requests,['/k8s/clusters/c-test/api/v1/services']);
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
