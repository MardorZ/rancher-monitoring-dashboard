import Dashboard from './Dashboard.vue';
import metadata from './plugin.json';

export default function init(extension) {
  extension.metadata = metadata;
  extension.addProduct({
    name: 'monitoringdashboard',
    label: 'Monitoring Dashboard',
    sideBar: { icon: { name: 'monitoring' }, weight: 5 },
    appHeader: { hideKubeConfig: true, hideCopyConfig: true, hideKubeShell: true },
    component: Dashboard
  });
}
