// Reusable for other JobTracker databases. No AI calls, notes or flags changed.
// Run without --apply to preview. --download warms the same cache used by the UI.
import { listCompanies, DB_PATH, upsertCompany } from '../server/db.js';
import { companyLogo, faviconUrl, isFaviconUrl } from '../server/company-logos.js';
import path from 'node:path';

const apply = process.argv.includes('--apply');
const companies = listCompanies();
const missing = companies.filter(c => !c.logo_url && faviconUrl(c.website));
console.log(companies.length, 'companies,', missing.length, 'missing logos with a usable website');
for (const company of missing) {
  const logo_url = faviconUrl(company.website);
  if (apply) upsertCompany(company.name, { logo_url });
  else console.log(company.name, logo_url);
}

if (process.argv.includes('--download')) {
  const directory = path.join(path.dirname(DB_PATH), 'company-logos');
  const urls = [...new Set(listCompanies().map(c => c.logo_url).filter(isFaviconUrl))];
  let cached = 0;
  async function worker() {
    while (urls.length) {
      const icon = await companyLogo(directory, urls.pop());
      if (icon) cached++;
    }
  }
  const count = urls.length;
  await Promise.all(Array.from({ length: 4 }, worker));
  console.log(cached, 'of', count, 'unique favicon lookups cached.');
  if (cached < count) process.exitCode = 1;
}
