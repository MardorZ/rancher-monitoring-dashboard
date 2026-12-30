const assert=require('node:assert/strict');

module.exports=async({browser,html,vue,bundle,id,project,mock,service})=>{
  const page=await browser.newPage({viewport:{width:1366,height:876},timezoneId:'UTC'});
  const origin='https://rancher.example.org';
  const root='/k8s/clusters/c-7';
  const repoURL='/v1/catalog.cattle.io.clusterrepos';
  const sc=(name,provisioner,isDefault)=>({metadata:{name,uid:name,annotations:{'storageclass.kubernetes.io/is-default-class':String(isDefault)}},provisioner});
  const repo=(name,url)=>({metadata:{name,uid:name,generation:1,state:{name:'active'}},spec:{url},actions:{install:'available'}});
  const repos=[repo('platform-charts','https://charts.example.org/')];
  const chart='kube-prometheus-stack',vm='victoria-metrics-k8s-stack';
  const writes=[],errors=[],unexpected=[];
  let installed=false, useDefault=true, denied=false, blocked=true;
  const crdGroup='operator.victoriametrics.com';
  const kinds=['vmclusters','vmsingles','vmrules','vmagents'];
  page.setDefaultTimeout(7500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async r=>{
    const req=r.request(),url=new URL(req.url()),p=url.pathname;
    const json=data=>r.fulfill({json:data});
    if(url.origin!==origin){unexpected.push('cross origin');return r.abort()}
    if(p==='/')return r.fulfill({contentType:'text/html',body:html});
    if(req.method()==='GET'&&!p.startsWith(root+'/'))return json(mock(req.url()));
    if(!p.startsWith(root+'/')){unexpected.push('wrong cluster');return r.abort()}
    const path=p.slice(root.length);
    if(req.method()==='POST'){
      const body=req.postDataJSON();
      if(path.endsWith('/selfsubjectaccessreviews'))return json({status:{allowed:!denied}});
      writes.push({path,body});
      if(path==='/apis/catalog.cattle.io/v1/clusterrepos'){
        const created=repo(body.metadata.name,body.spec.url);
        repos.push(created);
        return json(created);
      }
      if(path===repoURL+'/platform-charts'&&url.search==='?action=install'){
        installed=true;
        return json({operationName:'helm-operation-xyz',operationNamespace:'observability'});
      }
    }else if(req.method()==='GET'){
      if(path==='/version')return json({gitVersion:'v1.36.4+k3s1'});
      if(path==='/api/v1/services')return json({items:installed?[service('prometheus-server',9090,'observability')]:[]});
      if(path.endsWith('/customresourcedefinitions'))return json({items:blocked?kinds.map(k=>({metadata:{name:k+'.'+crdGroup}})):[]});
      if(path==='/apis/'+crdGroup)return json({versions:[{version:'v1beta1'}]});
      if(path==='/apis/'+crdGroup+'/v1beta1')return json({resources:kinds.map(name=>({name,namespaced:true}))});
      if(path.startsWith('/apis/'+crdGroup+'/v1beta1/'))return json({kind:'PartialObjectMetadataList',items:
        path.endsWith('/vmrules')?[{metadata:{namespace:'observability'}}]:null});
      if(path.endsWith('/apps') || path.endsWith('/deployments'))return json({items:[]});
      if(path.endsWith('/namespaces'))return json({items:[{metadata:{name:'observability',uid:'ns'}}]});
      if(path.endsWith('/storageclasses'))return json({items:[sc('fast-block','driver.longhorn.io',useDefault),sc('shared','nfs.csi.k8s.io',false),sc('local-volumes','directpv-min-io',false)]});
      if(path===repoURL)return json({data:repos});
      if(path.startsWith(repoURL+'/')){
        if(url.searchParams.get('link')==='index')return json({entries:{
          [chart]:[{name:chart,version:'1.0.0',digest:'test'},{name:chart,version:'1.1.0',digest:'test2'}],
          [vm]:[{name:vm,version:'1.0.0',digest:'vm'}]
        }});
        return json(repos.find(r=>r.metadata.name===path.split('/').pop()));
      }
      if(path.endsWith('/helm-operation-xyz'))return json({metadata:{state:{name:'active'}}});
      if(path.endsWith('/apps/kps'))return json({spec:{info:{status:'deployed'},chart:{metadata:{name:chart,version:'1.0.0'}}}});
      if(path.endsWith('/query')||path.endsWith('/query_range'))return json(mock(req.url().replace('c-7','c-0')));
    }
    unexpected.push(req.method()+' '+path);return r.abort();
  });
  await page.clock.install();
  await page.clock.setFixedTime(new Date('2026-12-30T14:35:12Z'));
  await page.goto(origin+'/');
  await page.addScriptTag({path:vue});
  await page.addScriptTag({path:bundle});
  await page.evaluate(id=>window[id].default({addProduct(p){window.app=Vue.createApp(p.component);app.mount('#app')}}),id);
  const dialog=page.getByRole('dialog');
  const begin=()=>page.getByRole('button',{name:'Install monitoring on edge-demo'}).click();
  const click=name=>dialog.getByRole('button',{name,exact:true}).click();
  const select=label=>dialog.getByLabel(label);
  const capture=file=>page.screenshot({path:project+'/dist/'+file+'.png',animations:'disabled'});
  await begin();
  await dialog.getByText('1 resource in observability.',{exact:true}).waitFor();
  assert.equal(await dialog.locator('.md-crdgroup > .md-crdrow').count(),2);
  assert.match(await dialog.innerText(),/vmclusters\.operator\.victoriametrics\.com/);
  assert.equal(await dialog.locator('.md-conflict a').getAttribute('href'),'/dashboard/c/c-7/explorer/apiextensions.k8s.io.customresourcedefinition');
  await capture('conflict');
  await dialog.locator('summary').click();
  assert.equal(await dialog.locator('.md-crdlist code').count(),4);
  assert.match(await dialog.locator('.md-crdlist').innerText(),/Related · 1 resource · observability/);
  await page.setViewportSize({width:360,height:700});
  assert.ok(await dialog.locator('.md-wizbody').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.equal(writes.length,0);
  blocked=false;
  await click('Retry checks');
  await page.setViewportSize({width:1366,height:876});
  await dialog.locator('.md-stackoptions').waitFor();
  await capture('source');
  assert.equal(writes.length,0);
  await click('Add repository & continue');
  await dialog.locator('.md-storage').waitFor();
  assert.equal(writes.length,1);
  assert.equal(writes[0].body.spec.url,'https://victoriametrics.github.io/helm-charts/');
  assert.equal(await select('StorageClass').inputValue(),'fast-block');
  assert.equal(await select('Size (GiB)').inputValue(),'20');
  await page.mouse.move(10,10);
  await capture('install');
  await click('Review installation');
  await dialog.locator('dl').waitFor();
  assert.match(await dialog.innerText(),/Create new/);
  await capture('review');
  await click('Cancel');
  assert.equal(writes.length,1);
  useDefault=false;
  await begin();
  await dialog.getByRole('button',{name:/Prometheus/}).click();
  await select('Chart repository').selectOption('platform-charts');
  await click('Continue');
  await select('Namespace').fill('observability');
  await select('Chart version').selectOption('1.0.0');
  await select('Include Grafana').uncheck();
  await select('Persistent storage').check();
  assert.equal(await select('StorageClass').inputValue(),'');
  await select('StorageClass').selectOption('shared');
  await select('Size (GiB)').fill('45');
  await dialog.locator('summary').click();
  await select('Additional values').fill('prometheus:\n  prometheusSpec:\n    retention: 12d');
  denied=true;
  await click('Review installation');
  await dialog.getByRole('alert').waitFor();
  assert.match(await dialog.innerText(),/Missing permission/);
  assert.equal(writes.length,1);
  denied=false;
  await page.evaluate(()=>document.body.classList.add('dark'));
  await page.setViewportSize({width:390,height:844});
  await click('Review installation');
  await dialog.locator('dl').waitFor();
  assert.match(await dialog.innerText(),/Existing/);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.equal(writes.length,1);
  await click('Install on edge-demo');
  await dialog.getByText('Monitoring is reporting',{exact:true}).waitFor();
  await click('Done');
  assert.equal(writes.length,2);
  assert.equal(writes[1].path,repoURL+'/platform-charts');
  const body=writes[1].body;
  assert.equal(body.namespace,'observability');
  assert.equal(body.charts[0].version,'1.0.0');
  const values=body.charts[0].values;
  assert.equal(values.grafana.enabled,false);
  assert.equal(values.prometheus.prometheusSpec.retention,'12d');
  const claim=values.prometheus.prometheusSpec.storageSpec.volumeClaimTemplate.spec;
  assert.equal(claim.storageClassName,'shared');
  assert.equal(claim.resources.requests.storage,'45Gi');
  assert.equal(await page.getByRole('button',{name:'Install monitoring on edge-demo'}).count(),0);
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
  await page.close();
  console.log('Installer UI OK: source consent, storage defaults, review, cancel, RBAC denial, custom values, Helm deployment and detection.');
};
