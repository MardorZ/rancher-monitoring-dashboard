// Build-time only. No cluster information or browser requests leave Rancher.
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';

const base = 'https://raw.githubusercontent.com/kubernetes/website/main/data/releases/';
const file = new URL('../src/support.json', import.meta.url);

function date(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw Error('Invalid Kubernetes support date');
  }
  return value;
}

export function calendar(archive, current) {
  const schedule = {};
  function add(row, active) {
    const minor = row.release;
    if (!/^\d+\.\d+$/.test(minor) || schedule[minor]) throw Error('Invalid Kubernetes minor version');
    const end = date(row.endOfLifeDate);
    const maintenance = active ? date(row.maintenanceModeStartDate) : null;
    if (maintenance && maintenance >= end) throw Error('Inconsistent support dates');
    schedule[minor] = { maintenance, end };
  }
  for (const row of archive.branches) add(row, false);
  for (const row of current.schedules) add(row, true);
  if (!current.schedules.length || !archive.branches.length) throw Error('Empty Kubernetes schedule');
  return schedule;
}

async function download(name) {
  const response = await fetch(base + name + '.yaml', { signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw Error('Kubernetes schedule HTTP ' + response.status);
  const input = await response.text();
  if (input.length > 2000000) throw Error('Oversized release schedule');
  return parse(input, { maxAliasCount: 0 });
}

export async function refreshSupport() {
  const [history, active] = await Promise.all(['eol', 'schedule'].map(download));
  const next = calendar(history, active);
  const previous = JSON.parse(readFileSync(file, 'utf8'));
  if (Object.keys(previous).some(k => !next[k])) throw Error('Incomplete Kubernetes schedule');
  // The upstream archive retains EOL dates only. Keep known maintenance dates.
  for (const [key, dates] of Object.entries(previous)) {
    if (!next[key].maintenance && dates.maintenance && dates.maintenance < next[key].end) {
      next[key].maintenance = dates.maintenance;
    }
  }
  writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  console.log('Updated Kubernetes support dates for', Object.keys(next).length, 'minor releases.');
}

if (import.meta.main) await refreshSupport();
