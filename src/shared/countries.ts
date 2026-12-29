// The countries a job search can name, stored as ISO 3166-1 two-letter codes. Loaded by core and
// the renderer, like search-criteria.ts.

const CODES = ('AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ '
  + 'DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP '
  + 'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ '
  + 'OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ '
  + 'UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');

const names = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = (code: string): string => names.of(code) ?? code;

/** [code, English name], by name. */
export const COUNTRIES: readonly (readonly [string, string])[] = CODES
  .map(c => [c, countryName(c)] as const)
  .sort((a, b) => a[1].localeCompare(b[1], 'en'));

const known = new Map<string, string>([
  ...COUNTRIES.flatMap(([code, name]) => [[code.toLowerCase(), code], [name.toLowerCase(), code]] as [string, string][]),
  ['usa', 'US'], ['united states of america', 'US'], ['uk', 'GB'], ['great britain', 'GB'],
]);

/** The code for a code or English name, or '' for anything else. */
export const countryCode = (text: unknown): string => (typeof text === 'string' ? known.get(text.trim().toLowerCase()) ?? '' : '');
