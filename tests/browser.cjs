const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const path=require('node:path');
const project=path.resolve(__dirname, '..');
const {version,name}=JSON.parse(fs.readFileSync(project+'/src/plugin.json'));
const id=name+'-'+version;
const bundle=project+'/dist/catalog/plugin/'+id+'/plugin/'+id+'.umd.min.js';
const vue=project+'/node_modules/vue/dist/vue.global.prod.js';
const names=['eu-central-prod','eu-west-prod','eu-central-test','shared-services','apps-staging','analytics','core-prod','edge-demo','local'];
const html='<!doctype html><meta charset="utf-8"><style>body{margin:0;font:14px Arial,sans-serif;background:var(--body-bg,#fff)}.dark{--body-bg:#182434;--body-text:#e6eff9;--link:#91bcff}</style><div id="app"></div>';
function service(name,port,ns='monitoring') {return {metadata:{name,namespace:ns},spec:{ports:[{port,name:'http'}]}}}
function mock(url) {
 const u=new URL(url),p=u.pathname;
 if(p==='/v1/management.cattle.io.clusters')return {data:names.map((name,i)=>({spec:{displayName:name},metadata:{name:'c-'+i}}))};
 const i=+p.split('/')[3].slice(2);
 if(p.endsWith('/services'))return {items:[...(i<7?[i===1||i===3?service('vmsingle-vmks',8428):service('prometheus-server',9090)]:[]),...(i<6||i===8?[service('vmks-grafana',80)]:[])]};
 if(p.endsWith('/ingresses'))return {items:[{metadata:{namespace:'monitoring'},spec:{rules:[{host:'grafana-'+i+'.example.org',http:{paths:[{path:'/',backend:{service:{name:'vmks-grafana'}}}]}}]}}]};
 if(p.endsWith('/query')){
 const n=[18,12,6,9,5,8,21][i], alerts=[0,2,0,1,0,0,0][i],metrics={cpu:[42,66,23,56.5,31,17,48][i],ram:[67,77,32,49.5,55,26.8,61][i],nodes:n,ready:i===1?n-1:n,pods:n*21+i*7,pending:i===1?2:0,targets:n*9,down:0,alertSignal:1};
 if(alerts)metrics.alerts=alerts;
 return {status:'success',data:{result:Object.keys(metrics).map(k=>({metric:{md_stat:k,alertname:'KubePodNotReady',severity:'warning'},value:[0,String(metrics[k])]}))}};
 }
 if(p.endsWith('/query_range'))return {status:'success',data:{result:['cpu','ram'].map((key,j)=>({metric:{md_stat:key},values:Array.from({length:31},(_,k)=>[+u.searchParams.get('start')+k*(+u.searchParams.get('step')),String((j?[67,77,32,49,55,27,61]:[42,66,23,56,31,17,48])[i]+(j?6:14)*Math.sin(k*1.7+i*j+1)*Math.cos(k/3+i)+3*Math.sin(k*4.8+i))])}))}};
 throw Error(p)
}
(async()=>{
 const browser=await chromium.launch({headless:true});
 try {
 const page=await browser.newPage({viewport:{width:1510,height:720},timezoneId:'UTC'});
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 page.on('console',m=>{if(m.type()==='error')console.log(m.text())});
 await page.route('**/*',async r=>{
   const url=r.request().url();
   assert.ok(url.startsWith('https://rancher.example.org/'));
   assert.equal(r.request().method(),'GET');
   if(url.endsWith('/dashboard/monitoringdashboard'))return r.fulfill({contentType:'text/html',body:html});
   return r.fulfill({json:mock(url)});
 });
 await page.clock.setFixedTime(new Date('2026-01-01T14:35:12Z'));
 await page.goto('https://rancher.example.org/dashboard/monitoringdashboard');
 await page.addScriptTag({path:vue});
 await page.addScriptTag({path:bundle});
 await page.evaluate(id=>{
   const plugin={addProduct(p){window.product=p}};
   window[id].default(plugin);
   if(!plugin.metadata?.version||product.label!=='Monitoring Dashboard')throw Error('No metadata');
   window.app=Vue.createApp(product.component);app.mount('#app');
 },id);
 const ready=()=>page.waitForFunction(()=>document.querySelector('.md-stamp')?.textContent.includes('Updated'),{},{timeout:8000});
 await ready();
 assert.equal(await page.locator('.md-row').count(),9);
 assert.equal(await page.locator('.md-spark').count(),14);
 assert.equal(await page.locator('a').count(),7);
 assert.equal(await page.locator('.md-board').getAttribute('lang'),'en');
 assert.equal(await page.locator('.md-wrap + *').count(),0);
 assert.equal(await page.getByRole('columnheader',{name:'Ready nodes'}).count(),1);
 assert.equal(await page.getByText('No service found',{exact:true}).count(),2);
 assert.equal(await page.getByText('56.5%',{exact:true}).count(),1);
 await page.screenshot({path:project+'/dist/light.png',animations:'disabled',fullPage:true});
 await page.getByRole('button',{name:'eu-west-prod',exact:true}).click();
 await page.locator('.md-alarm').waitFor({timeout:3000});
 await page.evaluate(()=>document.body.classList.add('dark'));
 await page.screenshot({path:project+'/dist/dark.png',animations:'disabled',fullPage:true});
 const custom=page.getByLabel('Custom Grafana URL');
 await custom.fill('http://grafana.example.org/');
 await page.getByText('Save',{exact:true}).click();
 assert.equal(await page.getByText('Enter an HTTPS URL without credentials.').count(),1);
 await custom.fill('https://new.example.org/');
 await page.getByText('Save',{exact:true}).click();
 assert.equal(await page.locator('.md-active a').getAttribute('href'),'https://new.example.org/');
 await page.getByRole('button',{name:'Needs attention',exact:false}).click();
 assert.equal(await page.locator('.md-row').count(),2);
 await page.getByRole('button',{name:'All 9',exact:true}).click();
 await page.getByRole('button',{name:'CPU',exact:true}).click();
 assert.equal(await page.locator('.md-cluster').first().innerText(),'eu-west-prod');
 await page.getByPlaceholder('Search clusters').fill('local');
 assert.equal(await page.locator('.md-row').count(),1);
 await page.getByPlaceholder('Search clusters').fill('');
 await page.getByLabel('CPU and RAM history').selectOption('6');
 await ready();
 names.push('new-cluster');
 await page.getByText('Refresh',{exact:true}).click();
 await ready();
 assert.equal(await page.locator('.md-row').count(),10);
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.locator('.md-row').first().locator('td').nth(4).evaluate(el=>getComputedStyle(el,'::before').content),'"Ready nodes"');
 await page.screenshot({path:project+'/dist/mobile.png',animations:'disabled',fullPage:true});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 await page.evaluate(()=>app.unmount());
 assert.deepEqual(errors,[]);
 console.log('UI OK: Vue 3 mount, 9 rows, Grafana override, alarm details, filters, sorting, period, new cluster, mobile, unmount.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
