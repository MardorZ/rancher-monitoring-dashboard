import test from 'node:test';
import assert from 'node:assert/strict';
import { discover, clusterPath, alertUrl } from '../src/discovery.mjs';
import { fleetUsage, unpack, unpackHistory, formatRate, snapshotQuery, usage } from '../src/metrics.mjs';
import { createClient, runPool, vmVersion } from '../src/client.mjs';
import { support } from '../src/lifecycle.mjs';
import { calendar } from '../scripts/support.mjs';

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
test('critical totals count instances of critical and crit only, preserving unknown alert data',()=>{
  const alert=(severity,n=1)=>value('alerts',n,{severity,alertname:'Pod'});
  const {metrics}=unpack(vector(alert('Critical',4),alert('CRIT',2),alert('warning',3),alert('error'),alert('fatal')));
  assert.equal(metrics.critical,6);
  assert.equal(metrics.firing,11);
  assert.equal(unpack(vector(alert('warning'))).metrics.critical,0);
  assert.equal(unpack(vector()).metrics.critical,undefined);
});
test('fleet usage weights cores and bytes independently and ignores incomplete samples',()=>{
  const rows=[
    {metrics:{cpu:100,cpuTotal:1,ram:0,ramTotal:2**40}},
    {metrics:{cpu:0,cpuTotal:9,ram:50,ramTotal:3*2**40}},
    {metrics:{cpu:33,ramTotal:2**40}},
    {metrics:{cpu:NaN,cpuTotal:200,ram:-1,ramTotal:2**40}},
  ];
  assert.deepEqual(fleetUsage(rows,'cpu'),{used:1,capacity:10,percent:10,unit:'cores',count:2});
  assert.deepEqual(fleetUsage(rows,'ram'),{used:1.5,capacity:4,percent:37.5,unit:'TiB',count:2});
  assert.equal(fleetUsage(rows.slice(2),'ram'),null);
  assert.equal(fleetUsage([],'cpu'),null);
  assert.equal(fleetUsage([{metrics:{ram:0,ramTotal:64*2**30}}],'ram').unit,'GiB');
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
  assert.deepEqual((await client.clusters())[1],{id:'c-new',name:'Future',gitVersion:undefined});
});
test('cluster version comes from Rancher even without a monitoring service',async()=>{
  const c=createClient(async path=>path.endsWith('/services')?{items:[]}:{data:[{id:'local',status:{version:{gitVersion:'v1.36.4+rke2r1'}}}]});
  const row=await c.read((await c.clusters())[0]);
  assert.equal(row.state,'absent');
  assert.equal(row.gitVersion,'v1.36.4+rke2r1');
});
test('support follows upstream minor dates at UTC boundaries, including distro builds',()=>{
  const info=date=>support('v1.35.7+k3s1',date);
  assert.equal(info('2026-12-27').phase,'standard');
  assert.equal(info('2026-12-28').phase,'maintenance');
  assert.equal(info('2027-02-27').number,'1.35.7');
  assert.match(info('2027-02-27').detail,/1 day until end of life/);
  assert.equal(info('2027-02-28').phase,'expired');
  assert.match(info('2027-02-28').detail,/today/);
  assert.match(info('2027-03-01').detail,/1 day past/);
  assert.equal(support('v1.30.3-gke.101','2026-01-01').phase,'expired');
  for(const v of ['v1.36.0-rc.2','99.0.0','invalid',undefined])assert.equal(support(v).phase,'unknown');
});
test('invalid upstream calendar entries cannot overwrite the bundled schedule',()=>{
  const archive={branches:[{release:'1.2',endOfLifeDate:'2016-10-23'}]};
  const active={release:'1.35',maintenanceModeStartDate:'2026-12-28',endOfLifeDate:'2027-02-28'};
  const make=changes=>calendar(archive,{schedules:[{...active,...changes}]});
  assert.equal(make({})['1.35'].maintenance,'2026-12-28');
  assert.throws(()=>make({endOfLifeDate:'2027-02-29'}));
  assert.throws(()=>make({release:'1.2'}));
  assert.throws(()=>make({maintenanceModeStartDate:'2028-01-01'}));
});
test('absolute usage uses the same samples as the percentages',()=>{
  const {metrics}=unpack(vector(value('cpu',10),value('cpuTotal',30),value('ram',37.5),value('ramTotal',64*2**30)));
  assert.equal(usage(metrics,'cpu'),'3 / 30 cores');
  assert.equal(usage(metrics,'ram'),'24 / 64 GiB');
  assert.equal(usage({...metrics,cpu:0},'cpu'),'0 / 30 cores');
  assert.equal(usage({...metrics,cpu:0.01},'cpu'),'<0.01 / 30 cores');
  assert.equal(usage({cpu:50},'cpu'),null);
  assert.equal(usage({ram:50,ramTotal:0},'ram'),null);
  assert.match(snapshotQuery,/count\(max by\(instance,cpu\)/);
  assert.match(snapshotQuery,/MemTotal_bytes\) and max by\(instance\) \(node_memory_MemAvailable_bytes/);
});
test('open alert rules in the same stack and escape the search parameter',()=>{
  const alert={name:'Disk / A&B?#',severity:'warning'};
  const [v,p]=discover('local',[vm,prom,svc('vmalert-stack',8080),svc('alertmanager',9093)]);
  assert.equal(alertUrl(p.alertSource),p.proxy+'alerts?state=firing');
  assert.equal(alertUrl(p.alertSource,alert),p.proxy+'alerts?state=firing&search=Disk%20%2F%20A%26B%3F%23');
  assert.match(alertUrl(v.alertSource,alert),/http:vmalert-stack:web\/proxy\/vmalert\/alerts\?state=firing&search=Disk%20/);
  const [other]=discover('local',[vm,svc('vmalert',8080,{},{},"other"),svc('alertmanager',9094),
    svc('vmalert-other',8080,{type:'ExternalName'}),svc('alertmanager-exporter',9093)]);
  assert.equal(alertUrl(other.alertSource),undefined);
});
test('Alertmanager fallback matches both name and original severity and avoids ambiguous stacks',()=>{
  const am=svc('vmalertmanager-stack',9093,{ports:[{port:9094,name:'tcp-mesh'},{port:9093,name:'http'}]});
  const [v]=discover('local',[vm,am]);
  const link=alertUrl(v.alertSource,{name:'Node"Down',severity:'critical',rawSeverity:'Critical'});
  assert.ok(link.includes('http:vmalertmanager-stack:http/proxy/#/alerts'));
  assert.ok(decodeURIComponent(link).includes('{alertname="Node\\"Down",severity="Critical"}'));
  const [mixed]=discover('local',[vm,am,svc('alertmanager-b',9093)]);
  assert.equal(mixed.alertSource,undefined);
});
test('version lookup is cached, uses the selected backend and tolerates missing permissions',async()=>{
  const [v,p]=discover('local',[vm,prom]);
  const calls=[];
  const c=createClient(async(path,signal,parse)=>{
    calls.push(path);
    if(parse) return parse(new Response('vm_app_version{version="victoria-metrics-123", short_version="v1.120.0"} 1\n'));
    return {data:{version:'3.8.1'}};
  });
  assert.deepEqual(await Promise.all([c.version(p),c.version(p),c.version(v)]),['v3.8.1','v3.8.1','v1.120.0']);
  assert.deepEqual(calls,[p.api+'status/buildinfo',v.proxy+'metrics']);
  assert.equal(await createClient(async()=>{throw Error('403')}).version(p),undefined);
  assert.equal(await vmVersion(new Response('vm_app_version{version="vmagent-123",short_version="v1.2.3"} 1')),undefined);
  const stream=new ReadableStream({start(controller){
    for (const text of ['# HELP\nvm_app_','version{short_version="v1.2.3",version="vmselect-123"} 1']) controller.enqueue(new TextEncoder().encode(text));
    controller.close();
  }});
  assert.equal(await vmVersion(new Response(stream)),'v1.2.3');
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
