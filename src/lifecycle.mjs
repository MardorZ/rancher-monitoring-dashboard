import calendar from './support.json' with { type: 'json' };

const labels = {
  standard:'Standard support', maintenance:'Maintenance mode', expired:'End of life', unknown:'Schedule unavailable'
};

export function support(version, today = new Date().toISOString().slice(0, 10)) {
  const match = typeof version === 'string' && version.match(/^v?(\d+\.\d+)(\.\d+)?([-+][\w.+-]+)?$/);
  const number = match ? match[1] + (match[2] || '') : null;
  const dates = match && !/^-(alpha|beta|rc)/i.test(match[3]) && calendar[match[1]];
  let phase = 'unknown', detail = 'No published upstream support dates for this version.';
  if (dates && (dates.maintenance || today >= dates.end)) {
    const days = (Date.parse(dates.end) - Date.parse(today)) / 86400000;
    phase = days <= 0 ? 'expired' : today >= dates.maintenance ? 'maintenance' : 'standard';
    const count = Math.abs(days) + (Math.abs(days) === 1 ? ' day' : ' days');
    detail = (days === 0 ? 'End of life today' : count + (days < 0 ? ' past end of life' : ' until end of life')) + ' · ' + dates.end;
    if (phase === 'standard') detail += '\nMaintenance starts ' + dates.maintenance;
  }
  return { number, phase, label:labels[phase], detail };
}
