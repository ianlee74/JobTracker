import { listCompanies, upsertCompany } from "./db.js";
import { companyLogo, faviconUrl, isFaviconUrl } from "./company-logos.js";
import { files } from "./paths.js";

/**
 * Settings → Data → Fill missing logos (was scripts/backfill-logos.mjs): companies with a
 * website but no logo get the site's favicon. No AI calls; notes and flags are untouched.
 * Without apply it only lists what it would change.
 */
export async function fillMissingLogos({ apply }: { apply: boolean }) {
  const companies = listCompanies();
  const missing = companies.filter((c: any) => !c.logo_url && faviconUrl(c.website)).map((c: any) => ({ name: c.name, logo_url: faviconUrl(c.website) }));
  if (!apply) return { total: companies.length, missing };
  for (const m of missing) upsertCompany(m.name, { logo_url: m.logo_url });
  // Warm the cache the UI reads from.
  const urls = [...new Set(missing.map((m) => m.logo_url).filter(isFaviconUrl))];
  let cached = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (urls.length) if (await companyLogo(files.logos(), urls.pop()).catch(() => null)) cached++;
    }),
  );
  return { total: companies.length, updated: missing.length, cached };
}
