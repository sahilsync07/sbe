import cubixPhotoIndex from '../../public/assets/cubix-photo-index.json';

const COLOR_ALIASES = [
  [/\b(BLACK|BLK|BLCK|BK)\b/, 'BLK'],
  [/\b(BROWN|BRN|BRWN|CHOCOLATE|CHOC|CHO)\b/, 'BRN'],
  [/\b(MAROON|MEROON|MRN)\b/, 'MRN'],
  [/\b(GREY|GRAY|GRY)\b/, 'GRY'],
  [/\b(NAVY|NVY)\b/, 'NVY'],
  [/\b(BLUE|BLU)\b/, 'BLU'],
  [/\b(PEACH|PCH)\b/, 'PCH'],
  [/\b(PINK|PNK)\b/, 'PNK'],
  [/\b(LAVENDER|LAVANDER|LVNDR|LVDR|LAV)\b/, 'LVNDR'],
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

/**
 * Automatically resolves a verified sbe-photos URL for any Cubix article
 * using regex extraction of the 4/5-digit article code + normalized color.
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

  // Strip size/MRP suffix before detecting color
  const beforeMeta = upper.slice(codeMatch.index + codeMatch[0].length).split(/[\(\[]|MRP|RS/)[0];
  for (const [regex, normColor] of COLOR_ALIASES) {
    if (regex.test(beforeMeta) && variants[normColor]) {
      return variants[normColor];
    }
  }
  return variants.DEFAULT || null;
}

export default getCubixAutoImage;
