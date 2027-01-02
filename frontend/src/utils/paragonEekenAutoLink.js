import photoIndex from '../../public/assets/paragon-eeken-photo-index.json';

// Only auto-attach for future stock entries (created after the index cutoff).
// Older imageless SKUs already in stock-data.json are intentionally left untouched.
export const AUTO_LINK_CUTOFF_ISO = photoIndex?.meta?.autoLinkCutoffIso || '2027-01-02T14:00:00.000Z';

const COLOR_ALIASES = [
  [/\b(BLACK[\s\/\-_]+RED|BKR)\b/, 'BKR'],
  [/\b(BLACK[\s\/\-_]+TAN|BKT)\b/, 'BKT'],
  [/\b(BLACK[\s\/\-_]+BEIGE|BBG)\b/, 'BBG'],
  [/\b(BLACK[\s\/\-_]+GREY|BLACK[\s\/\-_]+GRAY|BKG)\b/, 'BKG'],
  [/\b(BLACK[\s\/\-_]+WHITE|BKW)\b/, 'BKW'],
  [/\b(BROWN[\s\/\-_]+BLACK|BRB)\b/, 'BRB'],
  [/\b(BROWN[\s\/\-_]+TAN|BRT)\b/, 'BRT'],
  [/\b(BROWN[\s\/\-_]+RED|BNR)\b/, 'BNR'],
  [/\b(BROWN[\s\/\-_]+BEIGE|BNB)\b/, 'BNB'],
  [/\b(NAVY[\s\/\-_]+BLUE[\s\/\-_]+ORANGE|NBO)\b/, 'NBO'],
  [/\b(NAVY[\s\/\-_]+RED|NVR)\b/, 'NVR'],
  [/\b(GREY[\s\/\-_]+ORANGE|GRAY[\s\/\-_]+ORANGE|GRO)\b/, 'GRO'],
  [/\b(OLIVE[\s\/\-_]+BEIGE|OBE)\b/, 'OBE'],
  [/\b(SUEDE[\s\/\-_]+BROWN|S\.?\s*BRN|SBRN)\b/, 'SBRN'],
  [/\b(SILKY[\s\/\-_]+BLUE|SK\.?\s*BLUE|SK\.?\s*BLU|SKBLU)\b/, 'SKBLU'],
  [/\b(ROSE[\s\/\-_]+GOLD|R\.?\s*GLD|RGLD)\b/, 'RGLD'],
  [/\b(DARK[\s\/\-_]+PINK|D\.?\s*PINK|D\.?\s*PNK|DPNK)\b/, 'DPNK'],
  [/\b(BLUE[\s\/\-_]+GREY|BGY)\b/, 'BGY'],
  [/\b(GREY[\s\/\-_]+BLUE|GYB)\b/, 'GYB'],
  [/\b(GREY[\s\/\-_]+NAVY|GNY)\b/, 'GNY'],
  [/\b(OLIVE[\s\/\-_]+BLACK|OBK)\b/, 'OBK'],
  [/\b(GREY[\s\/\-_]+BLACK|GBK)\b/, 'GBK'],
  [/\b(TURQUOISE[\s\/\-_]+NAVY|TQUN|TQN)\b/, 'TQN'],
  [/\b(MILITARY[\s\/\-_]+GREEN|MIG)\b/, 'MIG'],
  [/\b(FOREST[\s\/\-_]+GREEN|F\.?\s*GRN|F\.?\s*GREEN|FGRN|FGN)\b/, 'FGN'],
  [/\b(DARK[\s\/\-_]+GREEN|DKG|DGN)\b/, 'DKG'],
  [/\b(DARK[\s\/\-_]+GREY|D\.?\s*GRY|D\.?\s*GREY|DGRY|DGY)\b/, 'DGY'],
  [/\b(LIGHT[\s\/\-_]+GREY|L\.?\s*GRY|L\.?\s*GREY|LGRY|LGY)\b/, 'LGY'],
  [/\b(NAVY[\s\/\-_]+BLUE|NAVY|NVY|NYB|NBY|NAV)\b/, 'NVY'],
  [/\b(ROYAL[\s\/\-_]+BLUE|R\.?\s*BLU|R\.?\s*BLUE|RYB)\b/, 'RYB'],
  [/\b(SKY[\s\/\-_]+BLUE|SBL|SKY)\b/, 'SKY'],
  [/\b(JEANS[\s\/\-_]+BLUE|J\.?\s*BLU|JBL)\b/, 'JBL'],
  [/\b(FULL[\s\/\-_]+BLACK|F\.?\s*BLK|FBK)\b/, 'BLK'],
  [/\b(FULL[\s\/\-_]+WHITE|F\.?\s*WHT|FWT)\b/, 'WHT'],
  [/\b(BLACK|BLK|BLCK|BK)\b/, 'BLK'],
  [/\b(CHOCOLATE|CHOC|CHO)\b/, 'CHOC'],
  [/\b(BROWN|BRN|BRWN|DBN)\b/, 'BRN'],
  [/\b(LTB)\b/, 'LTB'],
  [/\b(D\.?\s*TAN|S\.?\s*TAN|TANN|TAN)\b/, 'TAN'],
  [/\b(MAROON|MEROON|MRN|MAR)\b/, 'MRN'],
  [/\b(CHERRY|CHRY|CHR)\b/, 'CHRY'],
  [/\b(WINE|WNE)\b/, 'WINE'],
  [/\b(GRAPE|GRP)\b/, 'GRP'],
  [/\b(GREY|GRAY|GRY)\b/, 'GRY'],
  [/\b(BLUE|BLU)\b/, 'BLU'],
  [/\b(OLIVE[\s\/\-_]+GREEN|OGN|OLIVE|OLV)\b/, 'OLV'],
  [/\b(MEHANDI|MEHNDI|MHND|MHD)\b/, 'MHD'],
  [/\b(PISTA|PST|PSA)\b/, 'PISTA'],
  [/\b(SAGE[\s\/\-_]+GREEN|SGN|SAG)\b/, 'SGN'],
  [/\b(GREEN|GRN|GRNN)\b/, 'GRN'],
  [/\b(PEACH|PCH)\b/, 'PCH'],
  [/\b(ONION|ONN)\b/, 'ONN'],
  [/\b(PINK|PNK|BP)\b/, 'PNK'],
  [/\b(LAVENDER|LAVANDER|LVNDR|LVDER|LVDR|LAV)\b/, 'LAV'],
  [/\b(PURPLE|PPL)\b/, 'PPL'],
  [/\b(PLUM|PLM)\b/, 'PLM'],
  [/\b(MAGENTA|MAJ)\b/, 'MAJ'],
  [/\b(BEIGE|BEG|BGE)\b/, 'BEIGE'],
  [/\b(CREAM|CRM)\b/, 'CRM'],
  [/\b(CHIKOO|CHIKKU|CHIKU|CKU|CJK|CHK)\b/, 'CKU'],
  [/\b(CAMEL|CML)\b/, 'CML'],
  [/\b(KHAKI|KAKKI|KKI)\b/, 'KKI'],
  [/\b(SAND|SND)\b/, 'SND'],
  [/\b(BISCUIT|BISCUITE|BIS)\b/, 'BIS'],
  [/\b(FOSSIL|FSL)\b/, 'FSL'],
  [/\b(COFFEE|COFFE|CFE|COF)\b/, 'CFE'],
  [/\b(SILVER|SLVR|SLV)\b/, 'SLV'],
  [/\b(GOLD|GOLDEN|GLD)\b/, 'GLD'],
  [/\b(COPPER|CPR)\b/, 'CPR'],
  [/\b(MUSTARD|MST|MSD)\b/, 'MST'],
  [/\b(LEMON)\b/, 'LEMON'],
  [/\b(YELLOW|YLW|YEL)\b/, 'YLW'],
  [/\b(ORANGE|ORG)\b/, 'ORG'],
  [/\b(WHITE|WHT|WT)\b/, 'WHT'],
  [/\b(RED|RD)\b/, 'RED'],
  [/\b(DGL)\b/, 'DGL'],
  [/\b(MIX|MULTI)\b/, 'MIX'],
];

const PARAGON_SUBBRANDS = [
  'VERTEX',
  'COMFY',
  'SOLEA',
  'PARALITE',
  'ESCOUTE',
  'MERIVA',
  'MAX',
  'WALKAHOLIC',
  'PTOES',
];

function extractColor(str) {
  const beforeMeta = str
    .toUpperCase()
    .replace(/_/g, ' ')
    .replace(/\bP[\s\-\.]*TOES?\b/g, ' ')
    .replace(/\bPOLO\b/g, ' ')
    .split(/[\(\[]|MRP|RS\.?\s*\d|@/)[0];
  for (const [re, norm] of COLOR_ALIASES) {
    if (re.test(beforeMeta)) return norm;
  }
  const full = str
    .toUpperCase()
    .replace(/_/g, ' ')
    .replace(/\bP[\s\-\.]*TOES?\b/g, ' ')
    .replace(/\bPOLO\b/g, ' ');
  for (const [re, norm] of COLOR_ALIASES) {
    if (re.test(full)) return norm;
  }
  return null;
}

function extractSizeInfo(str) {
  const upper = str.toUpperCase().replace(/_/g, ' ');
  const m = upper.match(/\b(\d{1,2})\s*[*X\-]\s*(\d{1,2})\b/);
  let exact = null;
  let bucket = null;
  if (m) {
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    exact = `${a}X${b}`;
    if ((a === 6 || a === 7) && (b >= 9 && b <= 12)) bucket = 'GENTS';
    else if ((a >= 4 && a <= 6) && (b === 8 || b === 9)) bucket = 'LADIES';
    else if ((a >= 1 && a <= 4 && b <= 5) || (a >= 8 && a <= 10 && b <= 13) || (a === 11 && b <= 13)) bucket = 'KIDS';
    else if ((a === 10 || a === 11) && b >= 12) bucket = 'XL';
  }
  if (!bucket || (exact === '6X9' && /\b(LADIES?|LDS|LADY|GENTS?|GNTS?|GNT)\b/.test(upper))) {
    if (/\b(XL)\b/.test(upper)) bucket = 'XL';
    else if (/\b(GENTS?|GNTS?|GNT|MEN|MENS)\b/.test(upper)) bucket = 'GENTS';
    else if (/\b(LADIES?|LDS|LADY|WOMEN|WOMENS)\b/.test(upper)) bucket = 'LADIES';
    else if (/\b(KIDS?|BOYS?|GIRLS?|BOY|GIRL|JR)\b/.test(upper)) bucket = 'KIDS';
  }
  return { exact, bucket };
}

function extractCode(str) {
  const cleaned = str
    .toUpperCase()
    .replace(/_/g, ' ')
    .replace(/MRP\s*[\d\.]+|RS\.?\s*[\d\.]+|@\s*[\d\.]+|\(\s*\d+\s*[X*\-]\s*\d+\s*\)|\b\d+\s*[X*\-]\s*\d+\b|\b\d+\s*PAIRS?\b|\b\d+\s*%/g, ' ')
    .replace(/\b20\d{2}\b/g, ' ')
    .replace(/\b\d{2}\s+\d{2}\s+\d{2}\b/g, ' ');
  const m = cleaned.match(/(?:^|[^A-Z0-9])[A-Z]?(\d{3,6})(?!\d)/);
  if (!m) return null;
  const num = m[1].replace(/^0+/, '');
  return num || m[1];
}

function detectBrand(str, groupName = '') {
  const u = (str || '').toUpperCase().replace(/_/g, ' ');
  const g = (groupName || '').toUpperCase();
  if (/FLAT\s*LITE/.test(u)) return 'FLATLITE';
  if (g === 'EEKEN' || /\bEEKEN\b/.test(u)) return 'EEKEN';
  if (/\b(VERTEX+|VEREX|VERTE)\b/.test(u)) return 'VERTEX';
  if (/\bCOMFY\b/.test(u)) return 'COMFY';
  if (/\b(SOLEA|SOLA)\b/.test(u) || g === 'SOLA' || g.includes('SOLEA')) return 'SOLEA';
  if (/\bPARALITE\b/.test(u) || g.startsWith('PARALITE')) return 'PARALITE';
  if (/\b(ESCOUTE|ESCOTE|ESCOUT)\b/.test(u) || g === 'ESCOUTE') return 'ESCOUTE';
  if (/\b(MERIVA|MERIV)\b/.test(u)) return 'MERIVA';
  if (/\bMAX\b/.test(u) || g === 'MAX') return 'MAX';
  if (/\bWALKAH?OLIC\b/.test(u) || g === 'WALKAHOLIC') return 'WALKAHOLIC';
  if (/\bP[\s\-]?TOES?\b/.test(u) || g === 'P-TOES') return 'PTOES';
  if (/\b(PARAGON|PRG|PG|PGN|BLOT)\b/.test(u) || g.startsWith('PARAGON')) return 'PARAGON';
  return null;
}

function resolveVariant(variants, color, size, requireColor = false) {
  if (!variants) return null;
  if (color) {
    if (size.exact && variants[`${color}_${size.exact}`]) return variants[`${color}_${size.exact}`];
    if (size.bucket && variants[`${color}_${size.bucket}`]) return variants[`${color}_${size.bucket}`];
    if (variants[color]) return variants[color];
    // Never return a wrong-color photo when the product explicitly specifies a color
    return null;
  }
  if (requireColor) return null;
  if (size.exact && variants[`DEFAULT_${size.exact}`]) return variants[`DEFAULT_${size.exact}`];
  if (size.bucket && variants[`DEFAULT_${size.bucket}`]) return variants[`DEFAULT_${size.bucket}`];
  return variants.DEFAULT || null;
}

/**
 * Only future stock entries (created on/after AUTO_LINK_CUTOFF_ISO) are eligible.
 * Older imageless SKUs already in stock-data.json are intentionally skipped.
 */
export function isEligibleForFutureAutoLink(product) {
  if (!product || product.imageUrl || !product.productName || !product.firstSeenAt) return false;
  return product.firstSeenAt >= AUTO_LINK_CUTOFF_ISO;
}

/**
 * Resolves a verified sbe-photos or active Cloudinary (dieqsg5tr) image URL for
 * Eeken, Paragon, Vertex, Comfy, Solea, Paralite, Flatlite, Escoute, Meriva, Max,
 * P-Toes, and Walkaholic articles.
 */
export function getParagonEekenAutoImage(productName, groupName = '') {
  if (!productName) return null;
  const upper = String(productName).toUpperCase().replace(/_/g, ' ');
  const brand = detectBrand(upper, groupName);
  if (!brand) return null;

  // Explicit rule for Flatlite (lives in Hawai Chappal and has no numeric article code)
  if (brand === 'FLATLITE') {
    const flat = photoIndex?.flatlite || {};
    const color = extractColor(upper);
    if (color === 'RED') {
      if (/\bHAWAI\b/.test(upper) && flat.RED_HAWAI) return flat.RED_HAWAI;
      return flat.RED || flat.RED_HAWAI || null;
    }
    if (color === 'BLU' || color === 'NVY' || color === 'RYB') {
      return flat.BLU || null;
    }
    if (!color && /\b(LADIES?|LDS|LADY)\b/.test(upper)) {
      return flat.LADIES || null;
    }
    // Never guess Blue vs Red when a Flatlite Gents entry omits color
    return null;
  }

  const code = extractCode(upper);
  if (!code) return null;

  const color = extractColor(upper);
  const size = extractSizeInfo(upper);
  const brands = photoIndex?.brands || {};

  // 1. Exact brand match (Eeken stays strictly isolated from Paragon numeric codes)
  const exactHit = resolveVariant(brands[brand]?.[code], color, size, false);
  if (exactHit) return exactHit;

  // 2. If generic PARAGON entry (e.g. "PG 6729 BRN" or typo like "VEREX 6729 BRN"),
  // allow safe lookup inside Paragon sub-brands ONLY with matching color & compatible size bucket.
  if (brand === 'PARAGON' && color) {
    for (const sub of PARAGON_SUBBRANDS) {
      const variants = brands[sub]?.[code];
      if (!variants) continue;
      if (size.exact && variants[`${color}_${size.exact}`]) return variants[`${color}_${size.exact}`];
      if (size.bucket && variants[`${color}_${size.bucket}`]) return variants[`${color}_${size.bucket}`];
      // Only fall back to unsized color key if this isn't a KIDS vs GENTS mismatch
      if (variants[color] && (!size.bucket || sub !== 'PTOES')) {
        return variants[color];
      }
    }
  }

  return null;
}

export default getParagonEekenAutoImage;
