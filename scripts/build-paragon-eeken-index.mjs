import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const stockDataPath = path.join(repoRoot, 'frontend/public/assets/stock-data.json');
const outputPath = path.join(repoRoot, 'frontend/public/assets/paragon-eeken-photo-index.json');

// Cutoff set immediately after current stock-data sync so older imageless SKUs are NEVER auto-attached.
const AUTO_LINK_CUTOFF_ISO = '2027-01-02T14:00:00.000Z';

// Keep compound/two-tone codes before generic single-word colors so e.g. BKR doesn't get collapsed to BLK.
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

async function fetchSbePhotosTree() {
  const commitRes = await fetch('https://api.github.com/repos/sahilsync07/sbe-photos/commits/main', {
    headers: { 'User-Agent': 'sbe-paragon-eeken-indexer' },
  });
  if (!commitRes.ok) throw new Error(`GitHub commits API failed: ${commitRes.status}`);
  const commitJson = await commitRes.json();
  const sha = commitJson.sha;
  const shortSha = sha.slice(0, 7);

  const treeRes = await fetch(`https://api.github.com/repos/sahilsync07/sbe-photos/git/trees/${sha}?recursive=1`, {
    headers: { 'User-Agent': 'sbe-paragon-eeken-indexer' },
  });
  if (!treeRes.ok) throw new Error(`GitHub tree API failed: ${treeRes.status}`);
  const treeJson = await treeRes.json();
  const files = (treeJson.tree || [])
    .filter((t) => t.type === 'blob' && t.path.startsWith('photos/') && /\.(jpg|jpeg|png|webp)$/i.test(t.path))
    .map((t) => t.path);

  return { sha, shortSha, files };
}

function addVariant(brandMap, code, color, size, url, sourcePriority) {
  if (!code) return;
  if (!brandMap[code]) brandMap[code] = { __meta: {} };
  const entry = brandMap[code];
  const setIfBetter = (key) => {
    const prev = entry.__meta[key];
    if (prev === undefined || sourcePriority < prev) {
      entry[key] = url;
      entry.__meta[key] = sourcePriority;
    }
  };
  if (color) {
    if (size.exact) setIfBetter(`${color}_${size.exact}`);
    if (size.bucket) setIfBetter(`${color}_${size.bucket}`);
    setIfBetter(color);
  } else {
    if (size.exact) setIfBetter(`DEFAULT_${size.exact}`);
    if (size.bucket) setIfBetter(`DEFAULT_${size.bucket}`);
    setIfBetter('DEFAULT');
  }
}

async function main() {
  const { shortSha, files } = await fetchSbePhotosTree();
  const stockData = JSON.parse(await fs.readFile(stockDataPath, 'utf-8'));

  const brands = {
    EEKEN: {},
    VERTEX: {},
    COMFY: {},
    SOLEA: {},
    PARALITE: {},
    ESCOUTE: {},
    MERIVA: {},
    MAX: {},
    PTOES: {},
    WALKAHOLIC: {},
    PARAGON: {},
  };

  const flatlite = {};
  const setFlatlite = (key, url, force = false) => {
    if (force || !flatlite[key]) flatlite[key] = url;
  };

  // Source 1 (priority 1): sbe-photos (free jsDelivr CDN)
  for (const relPath of files) {
    const base = relPath.split('/').pop().replace(/\.[^.]+$/, '');
    const url = `https://cdn.jsdelivr.net/gh/sahilsync07/sbe-photos@${shortSha}/${relPath}`;
    const brand = detectBrand(base, '');
    if (!brand) continue;

    if (brand === 'FLATLITE') {
      const upper = base.toUpperCase();
      if (/RED/.test(upper)) {
        if (/HAWAI/.test(upper)) setFlatlite('RED_HAWAI', url);
        else setFlatlite('RED', url);
      } else if (/BLU/.test(upper)) {
        setFlatlite('BLU', url);
      } else if (/LADIES|LDS/.test(upper)) {
        setFlatlite('LADIES', url);
      }
      continue;
    }

    const code = extractCode(base);
    if (!code) continue;
    const color = extractColor(base);
    const size = extractSizeInfo(base);
    addVariant(brands[brand], code, color, size, url, 1);
  }

  // Source 2 (priority 2): active Cloudinary (dieqsg5tr) URLs already verified in stock-data.json
  for (const group of stockData) {
    if (!group.products || group.groupName === '_META_DATA_') continue;
    for (const p of group.products) {
      const rawUrl = p.imageUrl || p.secondaryImageUrl || '';
      if (!rawUrl || !rawUrl.includes('res.cloudinary.com/dieqsg5tr')) continue;
      const brand = detectBrand(p.productName, group.groupName);
      if (!brand) continue;

      if (brand === 'FLATLITE') {
        const upper = p.productName.toUpperCase();
        if (/LADIES|LDS/.test(upper) && !/RED|BLU/.test(upper)) {
          setFlatlite('LADIES', rawUrl);
        } else if (/RED/.test(upper)) {
          setFlatlite(/HAWAI/.test(upper) ? 'RED_HAWAI' : 'RED', rawUrl);
        } else if (/BLU/.test(upper)) {
          setFlatlite('BLU', rawUrl);
        }
        continue;
      }

      const code = extractCode(p.productName);
      if (!code) continue;
      const color = extractColor(p.productName);
      const size = extractSizeInfo(p.productName);
      addVariant(brands[brand], code, color, size, rawUrl, 2);
    }
  }

  // Strip internal __meta and add safe DEFAULT only when article has exactly 1 unique color URL
  const counts = {};
  for (const [brand, codeMap] of Object.entries(brands)) {
    const cleanMap = {};
    const codes = Object.keys(codeMap).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    let variantsTotal = 0;
    for (const code of codes) {
      const raw = codeMap[code];
      delete raw.__meta;
      const keys = Object.keys(raw);
      const colorOnlyKeys = keys.filter((k) => !k.startsWith('DEFAULT') && !k.includes('_'));
      const uniqueUrls = new Set(Object.values(raw));
      if (!raw.DEFAULT && (uniqueUrls.size === 1 || colorOnlyKeys.length === 1)) {
        const onlyKey = colorOnlyKeys[0] || keys[0];
        if (uniqueUrls.size === 1 && onlyKey) raw.DEFAULT = raw[onlyKey];
      }
      // Sort keys cleanly
      const sortedEntry = {};
      for (const k of Object.keys(raw).sort()) {
        sortedEntry[k] = raw[k];
        variantsTotal++;
      }
      cleanMap[code] = sortedEntry;
    }
    brands[brand] = cleanMap;
    counts[brand] = { codes: codes.length, entries: variantsTotal };
  }

  const output = {
    meta: {
      generatedAt: new Date().toISOString(),
      sbePhotosCommit: shortSha,
      autoLinkCutoffIso: AUTO_LINK_CUTOFF_ISO,
      counts,
      flatliteKeys: Object.keys(flatlite).sort(),
    },
    flatlite,
    brands,
  };

  await fs.writeFile(outputPath, JSON.stringify(output, null, 2));
  console.log(`✅ Generated ${outputPath}`);
  console.log(`   sbe-photos commit: ${shortSha}`);
  console.log(`   autoLinkCutoffIso: ${AUTO_LINK_CUTOFF_ISO}`);
  console.log('   flatlite:', flatlite);
  console.log('   counts:', counts);
}

main().catch((err) => {
  console.error('❌ Failed to build index:', err);
  process.exit(1);
});
