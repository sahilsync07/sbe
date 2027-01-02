import cubixPhotoIndex from '../../public/assets/cubix-photo-index.json';

const COLOR_ALIASES = [
  [/\b(BLACK[\s\/\-_]+RED|BKR)\b/, 'BKR'],
  [/\b(BLACK[\s\/\-_]+TAN|BKT)\b/, 'BKT'],
  [/\b(BROWN[\s\/\-_]+BEIGE|BNB)\b/, 'BNB'],
  [/\b(GREY[\s\/\-_]+ORANGE|GRAY[\s\/\-_]+ORANGE|GRO)\b/, 'GRO'],
  [/\b(NAVY[\s\/\-_]+BLUE[\s\/\-_]+ORANGE|NBO)\b/, 'NBO'],
  [/\b(NAVY[\s\/\-_]+RED|NVR)\b/, 'NVR'],
  [/\b(MILITARY[\s\/\-_]+GREEN|MIG)\b/, 'MIG'],
  [/\b(TURQUOISE[\s\/\-_]+NAVY|TQUN|TQN)\b/, 'TQN'],
  [/\b(ONION|ONN)\b/, 'ONN'],
  [/\b(OLIVE[\s\/\-_]+BEIGE|OBE)\b/, 'OBE'],
  [/\b(SUEDE[\s\/\-_]+BROWN|S\.?\s*BRN|SBRN)\b/, 'SBRN'],
  [/\b(SILKY[\s\/\-_]+BLUE|SK\.?\s*BLUE|SK\.?\s*BLU|SKBLU)\b/, 'SKBLU'],
  [/\b(ROSE[\s\/\-_]+GOLD|R\.?\s*GLD|RGLD)\b/, 'RGLD'],
  [/\b(DARK[\s\/\-_]+PINK|D\.?\s*PINK|D\.?\s*PNK|DPNK)\b/, 'DPNK'],
  [/\b(BLACK|BLK|BLCK|BK)\b/, 'BLK'],
  [/\b(BROWN|BRN|BRWN|CHOCOLATE|CHOC|CHO)\b/, 'BRN'],
  [/\b(MAROON|MEROON|MRN)\b/, 'MRN'],
  [/\b(GREY|GRAY|GRY)\b/, 'GRY'],
  [/\b(NAVY|NVY)\b/, 'NVY'],
  [/\b(BLUE|BLU)\b/, 'BLU'],
  [/\b(PEACH|PCH)\b/, 'PCH'],
  [/\b(PINK|PNK)\b/, 'PNK'],
  [/\b(LAVENDER|LAVANDER|LVNDR|LVDER|LVDR|LAV)\b/, 'LVNDR'],
  [/\b(GRAPE|GRP)\b/, 'GRP'],
  [/\b(PURPLE|PPL)\b/, 'PPL'],
  [/\b(SILVER|SLV)\b/, 'SLV'],
  [/\b(GOLD|GLD)\b/, 'GLD'],
  [/\b(COFFEE|CFE|COF)\b/, 'CFE'],
  [/\b(CHERRY|CHRY)\b/, 'CHRY'],
  [/\b(PISTA|P\s*GRN)\b/, 'PISTA'],
  [/\b(MEHANDI|MEHNDI|MHD)\b/, 'MHD'],
  [/\b(OLIVE|OLV)\b/, 'OLV'],
  [/\b(GREEN|GRN)\b/, 'GRN'],
  [/\b(D\.?\s*TAN|TAN)\b/, 'TAN'],
  [/\b(BISCUIT|BKT)\b/, 'BISCUIT'],
  [/\b(BEIGE|BEG)\b/, 'BEIGE'],
  [/\b(IVORY|IVRY)\b/, 'IVRY'],
  [/\b(CREAM|CRM)\b/, 'CRM'],
  [/\b(CHIKU|CHIKKU|CKU)\b/, 'CKU'],
  [/\b(LEMON)\b/, 'LEMON'],
  [/\b(YELLOW|YLW)\b/, 'YLW'],
  [/\b(WHITE|WHT)\b/, 'WHT'],
  [/\b(RED)\b/, 'RED'],
];

function extractSizeInfo(upper) {
  const m = upper.match(/\b(\d{1,2})\s*[*X\-]\s*(\d{1,2})\b/);
  if (!m) return { exact: null, bucket: null };
  const a = parseInt(m[1], 10);
  const b = parseInt(m[2], 10);
  const exact = `${a}X${b}`;
  let bucket = null;
  if ((a === 1 && b <= 5) || (a >= 9 && b <= 13 && a < 11)) bucket = 'KIDS';
  else if ((a === 10 || a === 11) && (b === 12 || b === 13 || b === 14)) bucket = 'XL';
  else if ((a === 6 || a === 7) && (b === 10 || b === 11 || b === 12)) bucket = 'GENTS';
  else if ((a >= 4 && a <= 6) && (b === 8 || b === 9)) bucket = 'LADIES';
  return { exact, bucket };
}

/**
 * Automatically resolves a verified sbe-photos URL for any Cubix article
 * using regex extraction of the 4/5-digit article code, normalized color,
 * and optional size (exact size -> size bucket -> generic color fallback).
 */
export function getCubixAutoImage(productName) {
  if (!productName) return null;
  const upper = String(productName).toUpperCase();
  if (!/(CBX|CUBIX|CB\s)/.test(upper)) return null;

  const codeMatch = upper.match(/(?:^|[^A-Z0-9])[A-Z]?(\d{4,5})(?!\d)/);
  if (!codeMatch) return null;
  const code = codeMatch[1];

  const variants = cubixPhotoIndex[code];
  if (!variants) return null;

  const { exact: sizeExact, bucket: sizeBucket } = extractSizeInfo(upper);

  // Strip size/MRP suffix before detecting color
  const beforeMeta = upper.slice(codeMatch.index + codeMatch[0].length).split(/[\(\[]|MRP|RS/)[0];
  for (const [regex, normColor] of COLOR_ALIASES) {
    if (regex.test(beforeMeta)) {
      if (sizeExact && variants[`${normColor}_${sizeExact}`]) return variants[`${normColor}_${sizeExact}`];
      if (sizeBucket && variants[`${normColor}_${sizeBucket}`]) return variants[`${normColor}_${sizeBucket}`];
      if (variants[normColor]) return variants[normColor];
    }
  }
  return (sizeExact && variants[`DEFAULT_${sizeExact}`]) || variants.DEFAULT || null;
}

export default getCubixAutoImage;
