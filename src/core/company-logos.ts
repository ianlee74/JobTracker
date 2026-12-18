import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Never pass a posting path, credentials or query string to an icon service.
export function publicHost(value) {
  try {
    if (typeof value !== 'string' || !value.trim()) return '';
    const url = new URL(value.includes('://') ? value : 'https://' + value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || /[\s@]/.test(value)) return '';
    const host = url.hostname.replace(/^www\./, '');
    if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(host) || /\.(local|localhost|internal|test|invalid|example|home|lan)$/.test(host)) return '';
    return host;
  } catch { return ''; }
}

export function faviconUrl(website) {
  const host = publicHost(website);
  return host ? 'https://www.google.com/s2/favicons?domain=' + host + '&sz=128' : '';
}

export function logoUrl(value) {
  const url = String(value || '').trim();
  return url.length <= 2048 && /^https:\/\//i.test(url) && publicHost(url) ? new URL(url).href : '';
}

export function isFaviconUrl(source) {
  if (!source || !URL.canParse(source)) return false;
  const domain = new URL(source).searchParams.get('domain');
  return Boolean(domain) && source === faviconUrl('https://' + domain);
}

export function logoKey(url) {
  return createHash('sha256').update(url).digest('hex');
}

// Only fixed icon-service URLs can trigger server requests. Direct logos from
// research load as images in the browser. Never proxy arbitrary URLs.
const pending = new Map();
const failures = new Map();
const png = Buffer.from('89504e470d0a1a0a', 'hex');

async function downloadIcon(url) {
  const signal = AbortSignal.timeout(6000);
  let response = await fetch(url, { signal, redirect: 'manual' });
  if (response.status >= 300 && response.status < 400) {
    const target = new URL(response.headers.get('location')!, url);
    if (!/^https:\/\/(?:t\d+|www)\.gstatic\.com\//.test(target.href)) return null;
    response = await fetch(target, { signal, redirect: 'error' });
  }
  if (!response.ok || !response.body) return null;
  const chunks: any[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 512 * 1024) return null;
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  return bytes.length > 32 && bytes.subarray(0, 8).equals(png) ? bytes : null;
}

export async function companyLogo(directory, source) {
  if (!source) return null;
  const key = logoKey(source);
  const base = path.join(directory, key);
  // SVGs are locally imported brand files only. Network responses must be PNG.
  const favicon = isFaviconUrl(source);
  const file = base + (favicon ? '.png' : '.svg');
  try {
    return { bytes: await readFile(file), type: favicon ? 'image/png' : 'image/svg+xml' };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!favicon || failures.get(key) > Date.now()) return null;
  if (!pending.has(key)) {
    const task = downloadIcon(source).catch(() => null).then(async bytes => {
      if (!bytes) {
        failures.set(key, Date.now() + 15 * 60_000);
        return null;
      }
      failures.delete(key);
      await mkdir(directory, { recursive: true });
      await writeFile(file, bytes);
      return { bytes, type: 'image/png' };
    }).finally(() => pending.delete(key));
    pending.set(key, task);
  }
  return pending.get(key);
}
