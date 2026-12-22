/**
 * Powerful Zero-Dependency Fuzzy Search Engine for Indian Business Parties,
 * Odisha Line/Route Names, Voucher/Bill Numbers, and Risk Tags.
 *
 * Handles:
 *  - Exact & prefix matches
 *  - Word-boundary & multi-token unordered matches
 *  - Acronym / initials matching (e.g. "gfs" -> "Ganesh Footwear Store")
 *  - Space-stripped compact matching (e.g. "akashcollection" -> "AKASH COLECTION")
 *  - Indian phonetic & transliteration equivalence (laxmi/lakshmi, kasipur/kashipur,
 *    parbati/parvathi, phulbani/phulbaani, jeypur/jeypore/jaypur, w/v, ph/f, etc.)
 *  - Regional alias expansion (rgda -> rayagada, b.ctc -> bissam cuttack, etc.)
 *  - Bounded Damerau-Levenshtein typo tolerance (transpositions, insertions, deletions)
 *  - Ordered subsequence matching (e.g. "rgd" -> "rayagada", "mlk" -> "malkangiri")
 *  - Character bigram Dice similarity fallback so nothing misses out
 */

// Common regional abbreviations & alternate spellings in SBE routes
const REGIONAL_ALIASES = {
  rgda: ['rayagada', 'raygada'],
  rgd: ['rayagada'],
  raygada: ['rayagada'],
  bctc: ['bissam', 'cuttack', 'b.ctc'],
  'b.ctc': ['bissam', 'cuttack'],
  bissamcuttack: ['bissam', 'cuttack'],
  pvp: ['parvathipuram', 'parvatipuram', 'parbatipuram'],
  parbati: ['parvathi', 'parvati'],
  parvathi: ['parvati', 'parbati'],
  jeypore: ['jeypur', 'jaypur'],
  jaypur: ['jeypur', 'jeypore'],
  jaipur: ['jeypur', 'jeypore'],
  mlk: ['malkangiri', 'malkangir'],
  blm: ['balimela'],
  gnp: ['gunupur', 'gunpur'],
  gunpur: ['gunupur'],
  kpt: ['koraput'],
  kasipur: ['kashipur'],
  kashipur: ['kasipur'],
  phulbani: ['phulbaani', 'fulbani'],
  phulbaani: ['phulbani', 'fulbani'],
  mng: ['muniguda', 'munigda'],
  munigda: ['muniguda'],
  plk: ['parlakhimundi', 'paralakhemundi'],
  paralakhemundi: ['parlakhimundi'],
  sklm: ['srikakulam'],
  andra: ['andhra'],
  andhra: ['andra'],
  tkr: ['tikiri', 'tikri'],
  tikri: ['tikiri'],
   ks: ['kalyansinghpur', 'kalyan', 'singhpur'],
  jk: ['jaykaypur', 'jk'],
  kd: ['kumdum', 'kd'],
  fw: ['footwear', 'f w', 'fw'],
  footwear: ['fw', 'f w', 'footwear'],
  sm: ['shoemart', 'shoe mart', 'shoe'],
  pkd: ['parlakhimundi', 'paralakhemundi', 'pkd'],
  parlakhimundi: ['pkd', 'paralakhemundi'],
  paralakhemundi: ['pkd', 'parlakhimundi']
};

/**
 * Normalize text for general matching (lowercase, clean punctuation, collapse spaces)
 */
export function normalizeText(str) {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[.,\/\\\-_'’"()[\]:;#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Produce an Indian phonetic / transliteration skeleton so alternate spellings match.
 * e.g. "Laxmi" & "Lakshmi" -> "lksmi", "Kashipur" & "Kasipur" -> "kasipur"
 *      "Parvathi" & "Parbati" -> "parbti", "Phulbaani" & "Fulbani" -> "fulbani"
 */
export function phoneticKey(str) {
  let s = normalizeText(str).replace(/\s+/g, '');
  if (!s) return '';

  s = s
    .replace(/x/g, 'ks')
    .replace(/q/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/ph/g, 'f')
    .replace(/bh/g, 'b')
    .replace(/dh/g, 'd')
    .replace(/gh/g, 'g')
    .replace(/kh/g, 'k')
    .replace(/th/g, 't')
    .replace(/chh/g, 'ch')
    .replace(/sh/g, 's')
    .replace(/zh/g, 'z')
    .replace(/wh/g, 'v')
    .replace(/w/g, 'v')
    .replace(/v/g, 'b') // Odia/Telugu b/v interchangeability (Parvathi/Parbati)
    .replace(/z/g, 'j')
    .replace(/y/g, 'i')
    .replace(/ee|ei|ey|ie/g, 'i')
    .replace(/oo|ou|ow/g, 'u')
    .replace(/aa+/g, 'a')
    .replace(/ai|ay/g, 'e')
    .replace(/([a-z])\1+/g, '$1');

  return s;
}

/**
 * Consonant-leaning skeleton (drops non-leading vowels) for extreme typo tolerance
 * e.g. "akash" -> "aks", "rayagada" -> "rygd", "footwear" -> "ftvr"
 */
export function consonantKey(str) {
  const p = phoneticKey(str);
  if (p.length <= 2) return p;
  return p[0] + p.slice(1).replace(/[aeiou]/g, '');
}

/**
 * Build word-initial acronym (e.g. "GANESH FOOTWEAR STORE" -> "gfs")
 */
export function buildAcronym(normalized) {
  if (!normalized) return '';
  return normalized
    .split(' ')
    .filter((t) => t && t !== 'and' && t !== 'the' && t !== 'of' && t !== 'ms')
    .map((t) => t[0])
    .join('');
}

/**
 * Bounded Damerau-Levenshtein distance (Optimal String Alignment).
 * Returns maxDist + 1 early if threshold is exceeded.
 */
export function boundedEditDistance(a, b, maxDist = 2) {
  const lenA = a.length;
  const lenB = b.length;
  if (a === b) return 0;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (lenA === 0) return lenB <= maxDist ? lenB : maxDist + 1;
  if (lenB === 0) return lenA <= maxDist ? lenA : maxDist + 1;

  // Classic 3-row OSA DP with early exit
  let prev2 = new Array(lenB + 1);
  let prev1 = new Array(lenB + 1);
  let curr = new Array(lenB + 1);

  for (let j = 0; j <= lenB; j++) prev1[j] = j;

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = i;
    const chA = a.charCodeAt(i - 1);

    for (let j = 1; j <= lenB; j++) {
      const chB = b.charCodeAt(j - 1);
      const cost = chA === chB ? 0 : 1;

      let val = prev1[j - 1] + cost; // substitute/match
      const del = prev1[j] + 1;
      const ins = curr[j - 1] + 1;
      if (del < val) val = del;
      if (ins < val) val = ins;

      // Transposition (adjacent swap)
      if (i > 1 && j > 1 && chA === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === chB) {
        const trans = prev2[j - 2] + 1;
        if (trans < val) val = trans;
      }

      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }

    if (rowMin > maxDist) return maxDist + 1;

    const tmp = prev2;
    prev2 = prev1;
    prev1 = curr;
    curr = tmp;
  }

  return prev1[lenB];
}

/**
 * Ordered subsequence check (e.g. "rgd" inside "rayagada").
 * Returns compactness ratio (0..1) or 0 if not a subsequence.
 */
function subsequenceScore(needle, haystack) {
  if (!needle || !haystack || needle.length > haystack.length) return 0;
  let ni = 0;
  let firstMatch = -1;
  let lastMatch = -1;
  let consecutiveBonus = 0;
  let prevIdx = -2;

  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack.charCodeAt(hi) === needle.charCodeAt(ni)) {
      if (firstMatch === -1) firstMatch = hi;
      if (hi === prevIdx + 1) consecutiveBonus++;
      lastMatch = hi;
      prevIdx = hi;
      ni++;
    }
  }

  if (ni !== needle.length) return 0;
  const span = lastMatch - firstMatch + 1;
  const compactness = needle.length / span;
  const bonus = consecutiveBonus / needle.length;
  // Require decent compactness so random long strings don't match noise
  if (compactness < 0.28 && needle.length <= 3) return 0;
  return compactness * 0.65 + bonus * 0.35;
}

/**
 * Character bigram Dice coefficient (0..1)
 */
function bigramSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  const map = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }

  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = map.get(bg) || 0;
    if (count > 0) {
      hits++;
      map.set(bg, count - 1);
    }
  }

  return (2 * hits) / (a.length - 1 + (b.length - 1));
}

/**
 * Precompute a search index object for a party record (run once when data loads!)
 */
export function buildPartySearchIndex(party) {
  const nameNorm = normalizeText(party.ledgerName);
  const nameCompact = nameNorm.replace(/\s+/g, '');
  // Also preserve slash-joined abbreviations (e.g. "F/W" -> "fw", "B.CTC" -> "bctc")
  const slashCompact = String(party.ledgerName || '')
    .toLowerCase()
    .replace(/\b([a-z]{1,3})[./]([a-z]{1,4})\b/g, '$1$2');
  const slashExtraTokens = normalizeText(slashCompact).split(' ').filter(Boolean);
  const nameTokens = [...new Set([...(nameNorm ? nameNorm.split(' ') : []), ...slashExtraTokens])];
  const namePhoneticTokens = nameTokens.map(phoneticKey);
  const namePhonetic = phoneticKey(nameNorm);
  const nameConsonants = nameTokens.map(consonantKey);
  const nameAcronym = buildAcronym(nameNorm);

  const groupNorm = normalizeText(party.groupName);
  const groupCompact = groupNorm.replace(/\s+/g, '');
  const groupTokens = groupNorm ? groupNorm.split(' ') : [];
  const groupPhoneticTokens = groupTokens.map(phoneticKey);
  const groupPhonetic = phoneticKey(groupNorm);
  const groupAcronym = buildAcronym(groupNorm);

  // Collect voucher/bill numbers + tags + notes
  const billTokens = [];
  if (Array.isArray(party.pendingBills)) {
    for (const b of party.pendingBills) {
      if (b.voucherNo) {
        const clean = String(b.voucherNo).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (clean) billTokens.push(clean);
        // Also extract pure number part e.g. "Bill #1613/26-27" -> "1613"
        const numMatch = String(b.voucherNo).match(/\d+/);
        if (numMatch) billTokens.push(numMatch[0]);
      }
    }
  }

  const tagParts = [];
  if (party.partyType) tagParts.push(party.partyType);
  if (party.creditStatus === 'bad_debt') tagParts.push('bad debt baddebt defaulters risky');
  if (party.settlementStatus === 'settled_unaccounted') tagParts.push('settled unaccounted');
  if (party.settlementNote) tagParts.push(party.settlementNote);
  if (party.riskCategory === 'critical') tagParts.push('critical overdue red 90+ 180+ high risk');
  else if (party.riskCategory === 'due') tagParts.push('due watch orange 31-60 61-90');
  else tagParts.push('current fresh green 0-30 prompt');

  const metaNorm = normalizeText(tagParts.join(' '));
  const metaTokens = metaNorm ? metaNorm.split(' ') : [];

  return {
    nameNorm,
    nameCompact,
    nameTokens,
    namePhoneticTokens,
    namePhonetic,
    nameConsonants,
    nameAcronym,
    groupNorm,
    groupCompact,
    groupTokens,
    groupPhoneticTokens,
    groupPhonetic,
    groupAcronym,
    billTokens: [...new Set(billTokens)],
    metaNorm,
    metaTokens
  };
}

/**
 * Score a single query token against a precomputed party search index.
 * Returns { score, field, matchType }
 */
function scoreToken(rawTok, idx) {
  const tok = rawTok;
  const tokPh = phoneticKey(tok);
  const tokCons = consonantKey(tok);
  const tokClean = tok.replace(/[^a-z0-9]/g, '');
  const len = tok.length;

  let best = { score: 0, field: null, matchType: null };
  const consider = (score, field, matchType) => {
    if (score > best.score) {
      best = { score, field, matchType };
    }
  };

  // Expand regional alias if any
  const aliasTerms = REGIONAL_ALIASES[tok] || REGIONAL_ALIASES[tokClean] || null;
  if (aliasTerms) {
    for (const al of aliasTerms) {
      if (idx.nameTokens.some((t) => t.startsWith(al)) || idx.nameNorm.includes(al)) {
        consider(88, 'name', 'alias');
      }
      if (idx.groupTokens.some((t) => t.startsWith(al)) || idx.groupNorm.includes(al)) {
        consider(80, 'line', 'alias');
      }
    }
  }

  // 1. Party Name matching (highest weight)
  for (let i = 0; i < idx.nameTokens.length; i++) {
    const wt = idx.nameTokens[i];
    const wp = idx.namePhoneticTokens[i];
    const wc = idx.nameConsonants[i];

    if (wt === tok) {
      consider(100, 'name', 'exact');
      break;
    }
    if (wt.startsWith(tok)) {
      consider(92, 'name', 'prefix');
    } else if (len >= 2 && wt.includes(tok)) {
      consider(78, 'name', 'contains');
    }

    // Phonetic exact / prefix / contains (e.g. laxmi <-> lakshmi)
    if (tokPh && tokPh.length >= 2) {
      if (wp === tokPh) consider(90, 'name', 'phonetic');
      else if (wp.startsWith(tokPh)) consider(82, 'name', 'phonetic');
      else if (tokPh.length >= 3 && wp.includes(tokPh)) consider(70, 'name', 'phonetic');
    }

    // Consonant skeleton match (e.g. rygd <-> rayagada)
    if (tokCons && tokCons.length >= 3 && wc) {
      if (wc === tokCons) consider(74, 'name', 'phonetic');
      else if (wc.startsWith(tokCons)) consider(66, 'name', 'phonetic');
    }

    // Bounded Damerau-Levenshtein typo tolerance
    if (len >= 3) {
      const maxDist = len <= 4 ? 1 : len <= 8 ? 2 : 3;
      const dist = boundedEditDistance(tok, wt, maxDist);
      if (dist <= maxDist) {
        const s = Math.max(46, 84 - dist * 16);
        consider(s, 'name', 'fuzzy');
      } else if (tokPh && tokPh.length >= 3) {
        const pMax = tokPh.length <= 4 ? 1 : 2;
        const pDist = boundedEditDistance(tokPh, wp, pMax);
        if (pDist <= pMax) {
          const s = Math.max(44, 78 - pDist * 16);
          consider(s, 'name', 'phonetic');
        }
      }
    }

    // Bigram Dice similarity on individual word
    if (len >= 3 && wt.length >= 3 && best.score < 58) {
      const sim = bigramSimilarity(tok, wt);
      if (sim >= 0.55) {
        consider(Math.round(sim * 68), 'name', 'fuzzy');
      }
    }
  }

  // Space-stripped name match (e.g. "akashcollection")
  if (len >= 4 && idx.nameCompact.includes(tokClean)) {
    consider(86, 'name', 'compact');
  } else if (tokPh && tokPh.length >= 4 && idx.namePhonetic.includes(tokPh)) {
    consider(76, 'name', 'phonetic');
  }

  // Acronym match (e.g. "gfs" -> Ganesh Footwear Store)
  if (len >= 2 && len <= 6 && idx.nameAcronym) {
    if (idx.nameAcronym === tokClean) consider(84, 'name', 'acronym');
    else if (idx.nameAcronym.startsWith(tokClean)) consider(70, 'name', 'acronym');
  }

  // Subsequence fuzzy match on compact name (e.g. "rgd", "akcl")
  if (len >= 3 && best.score < 50) {
    const sub = subsequenceScore(tokClean, idx.nameCompact);
    if (sub >= 0.42) {
      consider(Math.round(35 + sub * 30), 'name', 'fuzzy');
    }
  }

  // 2. Group / Line Name matching
  if (best.score < 95) {
    for (let i = 0; i < idx.groupTokens.length; i++) {
      const gt = idx.groupTokens[i];
      const gp = idx.groupPhoneticTokens[i];

      if (gt === tok) consider(82, 'line', 'exact');
      else if (gt.startsWith(tok)) consider(75, 'line', 'prefix');
      else if (len >= 2 && gt.includes(tok)) consider(64, 'line', 'contains');

      if (tokPh && tokPh.length >= 3) {
        if (gp === tokPh) consider(74, 'line', 'phonetic');
        else if (gp.startsWith(tokPh)) consider(66, 'line', 'phonetic');
      }

      if (len >= 4) {
        const maxDist = len <= 5 ? 1 : 2;
        const dist = boundedEditDistance(tok, gt, maxDist);
        if (dist <= maxDist) {
          consider(Math.max(42, 68 - dist * 14), 'line', 'fuzzy');
        }
      }
    }

    if (len >= 4 && idx.groupCompact.includes(tokClean)) {
      consider(72, 'line', 'compact');
    }
    if (len >= 2 && len <= 5 && idx.groupAcronym && idx.groupAcronym.startsWith(tokClean)) {
      consider(62, 'line', 'acronym');
    }
    if (len >= 3 && best.score < 42) {
      const sub = subsequenceScore(tokClean, idx.groupCompact);
      if (sub >= 0.5) {
        consider(Math.round(30 + sub * 24), 'line', 'fuzzy');
      }
    }
  }

  // 3. Bill / Voucher Number matching
  if (tokClean.length >= 2 && /\d/.test(tokClean)) {
    for (const bill of idx.billTokens) {
      if (bill === tokClean) {
        consider(94, 'bill', 'exact');
        break;
      } else if (bill.includes(tokClean)) {
        consider(80, 'bill', 'contains');
      }
    }
  }

  // 4. Tags / Status / Notes matching
  if (best.score < 60 && len >= 3) {
    if (idx.metaNorm.includes(tok)) {
      consider(60, 'tag', 'contains');
    } else {
      for (const mt of idx.metaTokens) {
        if (mt.length >= 4 && boundedEditDistance(tok, mt, 1) <= 1) {
          consider(48, 'tag', 'fuzzy');
          break;
        }
      }
    }
  }

  return best;
}

/**
 * Match and rank a list of parties using the fuzzy search engine.
 * Each party must have `party._searchIndex` (auto-built if missing).
 *
 * Returns array of parties augmented with `_matchScore`, `_matchField`, `_matchType`, `_matchIsFuzzy`.
 */
export function fuzzyFilterAndRank(parties, rawQuery) {
  const queryNorm = normalizeText(rawQuery);
  if (!queryNorm) return parties;

  const queryCompact = queryNorm.replace(/\s+/g, '');
  const queryPhonetic = phoneticKey(queryNorm);
  const tokens = queryNorm.split(' ').filter(Boolean);
  if (tokens.length === 0) return parties;

  const strictMatches = [];
  const relaxedMatches = [];

  for (const party of parties) {
    const idx = party._searchIndex || buildPartySearchIndex(party);

    // Whole-phrase fast bonuses
    let phraseBonus = 0;
    let phraseField = null;
    let phraseType = null;

    if (idx.nameNorm === queryNorm) {
      phraseBonus = 150;
      phraseField = 'name';
      phraseType = 'exact';
    } else if (idx.nameNorm.startsWith(queryNorm)) {
      phraseBonus = 110;
      phraseField = 'name';
      phraseType = 'prefix';
    } else if (idx.nameNorm.includes(queryNorm)) {
      phraseBonus = 85;
      phraseField = 'name';
      phraseType = 'contains';
    } else if (queryCompact.length >= 4 && idx.nameCompact.includes(queryCompact)) {
      phraseBonus = 70;
      phraseField = 'name';
      phraseType = 'compact';
    } else if (queryPhonetic.length >= 4 && idx.namePhonetic.includes(queryPhonetic)) {
      phraseBonus = 60;
      phraseField = 'name';
      phraseType = 'phonetic';
    } else if (idx.groupNorm.includes(queryNorm)) {
      phraseBonus = 50;
      phraseField = 'line';
      phraseType = 'contains';
    } else if (tokens.length >= 1 && idx.metaNorm.includes(queryNorm) && ['bad debt', 'baddebt', 'settled', 'wholesaler', 'retailer', 'critical', 'overdue'].includes(queryNorm)) {
      phraseBonus = 95;
      phraseField = 'tag';
      phraseType = 'exact';
    }

    // Score each token
    let totalScore = 0;
    let matchedCount = 0;
    let primaryField = phraseField;
    let primaryType = phraseType;
    let anyFuzzy = false;

    for (const tok of tokens) {
      const res = scoreToken(tok, idx);
      if (res.score >= 38) {
        matchedCount++;
        totalScore += res.score;
        if (!primaryField || res.field === 'bill' || (primaryField !== 'name' && res.field === 'name')) {
          primaryField = res.field;
          primaryType = res.matchType;
        }
        if (res.matchType === 'fuzzy' || res.matchType === 'phonetic' || res.matchType === 'acronym' || res.matchType === 'alias') {
          anyFuzzy = true;
        }
      }
    }

    const avgScore = totalScore / tokens.length;

    // Whole-query fuzzy fallback (catches heavy typos like "akashcolectionraygada")
    let wholeBigram = 0;
    if (matchedCount < tokens.length && queryCompact.length >= 4) {
      wholeBigram = Math.max(
        bigramSimilarity(queryCompact, idx.nameCompact),
        bigramSimilarity(queryPhonetic, idx.namePhonetic),
        bigramSimilarity(queryCompact, idx.groupCompact) * 0.85
      );
    }

    if (matchedCount === tokens.length || phraseBonus >= 85) {
      strictMatches.push({
        party,
        _matchScore: Math.round(avgScore + phraseBonus),
        _matchField: primaryField || 'name',
        _matchType: primaryType || 'fuzzy',
        _matchIsFuzzy: anyFuzzy && phraseBonus < 85
      });
    } else if (
      (tokens.length > 1 && matchedCount >= Math.ceil(tokens.length * 0.6)) ||
      wholeBigram >= 0.42
    ) {
      const fallbackScore = Math.round(Math.max(avgScore * 0.65, wholeBigram * 72));
      if (fallbackScore >= 28) {
        relaxedMatches.push({
          party,
          _matchScore: fallbackScore,
          _matchField: primaryField || (wholeBigram > 0 ? 'name' : 'line'),
          _matchType: 'fuzzy',
          _matchIsFuzzy: true
        });
      }
    }
  }

  // Combine strict matches first; add relaxed matches only if strict list is thin (< 8)
  const combined =
    strictMatches.length >= 8
      ? strictMatches
      : [...strictMatches, ...relaxedMatches];

  combined.sort((a, b) => b._matchScore - a._matchScore);

  return combined.map((m) => ({
    ...m.party,
    _matchScore: m._matchScore,
    _matchField: m._matchField,
    _matchType: m._matchType,
    _matchIsFuzzy: m._matchIsFuzzy
  }));
}

/**
 * Safely escape HTML and highlight matched tokens in a display string.
 * Returns array of segments: [{ text, highlight }] so Vue renders without v-html XSS risk!
 */
export function getHighlightSegments(text, rawQuery) {
  const source = String(text || '');
  const q = normalizeText(rawQuery);
  if (!source || !q) return [{ text: source, highlight: false }];

  const tokens = q.split(' ').filter((t) => t.length >= 2);
  if (tokens.length === 0) return [{ text: source, highlight: false }];

  const escaped = tokens
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  try {
    const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
    const parts = source.split(regex).filter((p) => p !== '');
    const lowerSet = new Set(tokens);
    return parts.map((part) => ({
      text: part,
      highlight: lowerSet.has(part.toLowerCase()) || tokens.some((t) => part.toLowerCase() === t)
    }));
  } catch {
    return [{ text: source, highlight: false }];
  }
}
