import { mkdirSync, rmSync, readFileSync, writeFileSync, cpSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const read = file => readFileSync(file, 'utf8');
const run = (tool, args) => execFileSync(tool, args, { stdio:'inherit' });
if (process.env.GITHUB_ACTIONS === 'true') {
  try {
    const { refreshSupport } = await import('./support.mjs');
    await refreshSupport();
  } catch (err) {
    console.warn('::warning::Using bundled Kubernetes support dates. ' + err.message);
  }
}
const metadata = JSON.parse(read('src/plugin.json'));
const { name, version, description, rancher: { annotations } } = metadata;
const id = name + '-' + version;
if (!/^[a-z0-9-]+$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid release identifier');
const imageName = 'rancher-' + name;
const catalog = 'http://' + imageName + '-svc.cattle-ui-plugin-system.svc:8080/plugin/';
const endpoint = catalog + id;
const root = 'dist/catalog';
const plugin = root + '/plugin/' + id;
const chart = 'dist/chart';
rmSync('dist', { recursive:true, force:true });
for (const dir of [plugin + '/plugin', root + '/plugin/' + name, chart]) mkdirSync(dir, {recursive:true});
const css = await transform(read('src/dashboard.css'), {loader:'css', minify:true});
const notices = ['yaml','semver'].map(pkg => '/*! '+pkg+'\n'+read('node_modules/'+pkg+'/LICENSE')+'*/\n').join('');
const banner = notices + '(function(){const style=document.createElement("style");style.setAttribute("data-extension",' +
  JSON.stringify(name) + ');style.textContent=' + JSON.stringify(css.code) + ';document.head.appendChild(style);';
await build({
  entryPoints:['src/index.mjs'], bundle:true, minify:true, format:'iife', target:'es2021',
  define:{'process.env.NODE_ENV':'"production"','process.env.NODE_DEBUG':'undefined'},
  globalName:'rancherPlugin', outfile:plugin + '/plugin/' + id + '.umd.min.js',
  banner:{js:banner}, footer:{js:'window['+JSON.stringify(id)+']=rancherPlugin;})();'},
  plugins:[{name:'rancher-vue',setup(b) {
    b.onResolve({filter:/^vue$/}, () => ({path:'vue',namespace:'rancher'}));
    b.onLoad({filter:/.*/,namespace:'rancher'}, () => ({contents:'module.exports=window.Vue;'}));
    b.onLoad({filter:/\.vue$/}, ({path}) => {
      const {descriptor,errors} = parse(read(path),{filename:path});
      if(errors.length) throw errors[0];
      return {contents:compileScript(descriptor,{id:name,inlineTemplate:true}).content,loader:'js'};
    });
  }}]
});
cpSync('src/plugin.json', plugin + '/plugin/package.json');
function list(dir) {
  const files = readdirSync(dir+'/plugin',{recursive:true,withFileTypes:true}).filter(f => f.isFile())
    .map(f => (f.parentPath + '/' + f.name).slice(dir.length+1)).sort();
  writeFileSync(dir+'/files.txt',files.join('\n')+'\n');
}
list(plugin);
mkdirSync('dist/archive');
cpSync(plugin, 'dist/archive/'+version, {recursive:true});
run('tar',['-czf',root + '/plugin/' + id + '.tgz','-C','dist/archive',version]);
cpSync('chart/templates',chart+'/templates',{recursive:true});
// Rancher fetches Chart.icon through a server-side HTTP proxy.
cpSync('src/icon.png', root + '/plugin/icon.png');
const icon = catalog + 'icon.png';
const yaml = (obj,indent='') => Object.entries(obj).map(([k,v])=>indent+k+': '+JSON.stringify(v)+'\n').join('');
writeFileSync(chart+'/Chart.yaml',yaml({apiVersion:'v2',type:'application',name,version,appVersion:version,description,icon})+
  'annotations:\n'+yaml({
    'catalog.cattle.io/namespace':'cattle-ui-plugin-system',
    'catalog.cattle.io/os':'linux',
    'catalog.cattle.io/permits-os':'linux, windows',
    'catalog.cattle.io/scope':'management',
    'catalog.cattle.io/ui-component':'plugins', ...annotations
  },'  '));
writeFileSync(chart+'/values.yaml', 'plugin:\n'+yaml({endpoint,compressedEndpoint:endpoint+'.tgz'},'  ') +
  '  metadata:\n'+yaml(annotations,'    '));
run('helm',['lint',chart]);
run('helm',['package',chart,'--destination',root+'/plugin/'+name]);
run('helm',['repo','index',root+'/plugin','--url','plugin/']);
cpSync(root+'/plugin/index.yaml',root+'/index.yaml');
writeFileSync(root+'/plugin/package.json', JSON.stringify({name:imageName,version,description},null,2));
list(root);
console.log('Built',imageName+':'+version);
