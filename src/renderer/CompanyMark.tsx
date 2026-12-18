import { apiUrl } from './desktop';
import React, { useState } from 'react';

function MarkImage({ name, logo }: any) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('');
  const hue = 190 + [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 107, 0);
  const sources: any[] = [];
  if (logo) {
    const url = new URL(logo);
    const favicon = url.hostname === 'www.google.com' && url.pathname === '/s2/favicons';
    if (favicon || url.hostname === 'raw.githubusercontent.com') {
      sources.push(apiUrl('/api/company-logo?' + new URLSearchParams({ name, v: logo })));
    }
    sources.push(logo);
    const domain = favicon && url.searchParams.get('domain');
    if (domain && /^(?:[a-z0-9-]+\.)+[a-z]+$/.test(domain)) {
      sources.push('https://' + domain + '/favicon.ico');
    }
  }
  return <span aria-hidden="true" className={'company-mark' + (loaded ? ' has-image' : '')}
    style={{ '--hue': hue } as any}>
    {!loaded && (initials || '–')}
    {sources[attempt] && <img key={attempt} src={sources[attempt]} alt="" loading="lazy"
      decoding="async" referrerPolicy="no-referrer" onLoad={() => setLoaded(true)}
      onError={() => setAttempt(attempt + 1)} />}
  </span>;
}

export default function CompanyMark({ name, logo = '' }: any) {
  const source = URL.canParse(logo) && logo.startsWith('https://') ? logo : '';
  return <MarkImage key={name + source} name={name} logo={source} />;
}
