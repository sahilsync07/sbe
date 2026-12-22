import { ref, computed } from 'vue';
import { useLedgerData } from '@/composables/useLedgerData';
import { buildPartySearchIndex, fuzzyFilterAndRank } from '@/utils/fuzzySearch';

/**
 * Composable for the Line Debtors Analyzer (SBE Hub).
 * - Strictly separates Dr (Receivables / Debtors) from Cr (Advances).
 * - Categorizes every party into 3 clear color-coded risk categories:
 *     - 'critical' (RED):         90+ days overdue OR tagged Bad Debt
 *     - 'due'      (DARK ORANGE): 31–90 days overdue
 *     - 'current'  (GREEN):       0–30 days fresh / current
 * - Also preserves granular 5-bucket aging (0-30, 31-60, 61-90, 91-180, 180+).
 * - Powers multi-stage fuzzy/phonetic/typo/acronym/bill search via fuzzySearch.js.
 */
export function useAnalyzerData() {
  const {
    ledgerData,
    loading,
    isSyncing,
    error,
    lastLedgerSync,
    lastFetchedAt,
    dataSource,
    loadLedgerData
  } = useLedgerData();

  const viewMode = ref('Party View'); // 'Party View' | 'Group View'
  const searchQuery = ref('');
  const selectedGroups = ref([]);
  // 'all' | 'critical' | 'due' | 'current' | '180plus' | '90_180' | '61_90' | '31_60' | '0_30' | 'bad_debt' | 'settled' | 'wholesaler' | 'advances'
  const activeAgingFilter = ref('all');
  // 'overdue_desc' | 'oldest_desc' | 'balance_desc' | 'balance_asc' | 'name_asc' | 'name_desc'
  const sortBy = ref('overdue_desc');

  // ─── Date Parsing Helpers ──────────────────────────────────────────────
  const monthMap = {
    Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11
  };

  const dateCache = new Map();
  const parseDate = (dateStr) => {
    if (!dateStr) return null;
    if (dateCache.has(dateStr)) return dateCache.get(dateStr);
    const parts = String(dateStr).split('-');
    if (parts.length !== 3) return null;
    const [day, monthStr, yearShort] = parts;
    const month = monthMap[monthStr];
    if (month === undefined) return null;
    let year = parseInt(yearShort, 10);
    year = year < 50 ? 2000 + year : 1900 + year;
    const d = new Date(year, month, parseInt(day, 10));
    d.setHours(0, 0, 0, 0);
    dateCache.set(dateStr, d);
    return d;
  };

  // Reference date: max(today midnight, latest entry date in ledger)
  const referenceDate = computed(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let latest = today;
    if (ledgerData.value && Array.isArray(ledgerData.value)) {
      for (const group of ledgerData.value) {
        if (!group.ledgers) continue;
        for (const ledger of group.ledgers) {
          if (!ledger.entries) continue;
          for (const e of ledger.entries) {
            const d = parseDate(e.date);
            if (d && d > latest) {
              latest = d;
            }
          }
        }
      }
    }
    return latest;
  });

  // ─── Strictly Allowed Line Debtors Groups (+ Rayagada Local) ───────────
  const ALLOWED_LINE_GROUPS_SET = new Set([
    'ANDRA LINE PARVATHIPURAM',
    'BALIMELA,CHITROKUNDA,MALKANGIRI',
    'Bissam Cuttack',
    'DURGI-KD-THERUBALI-JK LINE',
    'GUDARI & GUNUPUR',
    'Gunupur Line',
    'Jeypur',
    'Jk Line',
    'JK LINE',
    'KALYAN SINGHPUR LINE',
    'Kashipur Line',
    'KORAPUT LINE',
    'Kotpeta Line',
    'MUNIGUDA & B.CTC LINE',
    'Parlakhimundi Line',
    'PARVATHIPURAM',
    'PHULBAANI LINE',
    'RAYAGADA LOCAL',
    'Srikakulam Line',
    'TIKIRI & KASIPUR LINE'
  ].map((g) => g.toLowerCase().trim()));

  const isAllowedLineGroup = (gName) => {
    const name = (gName || '').toLowerCase().trim();
    return ALLOWED_LINE_GROUPS_SET.has(name);
  };

  const isExcludedLedger = (lName) => {
    const name = (lName || '').trim();
    if (!name) return true;
    return /^(profit|loss|cash|tcs|tds|gst|sale@|purchase@|round off|staff|bank|capital|drawings|freight|discount|expenses|insurance)/i.test(name) || /^\d{2,4}$/.test(name);
  };

  // ─── Core Processing: Separate Debtors (Dr) vs Advances (Cr) ───────────
  const processedData = computed(() => {
    if (!ledgerData.value || !Array.isArray(ledgerData.value)) {
      return { debtors: [], advances: [] };
    }

    const refDate = referenceDate.value;
    const debtors = [];
    const advances = [];

    for (const group of ledgerData.value) {
      if (!isAllowedLineGroup(group.groupName) || !group.ledgers) continue;

      for (const ledger of group.ledgers) {
        if (isExcludedLedger(ledger.ledgerName)) continue;
        const closing = Number(ledger.closingBalance || 0);
        if (Math.abs(closing) < 0.01) continue;

        const isDebtor = closing < -0.01; // Tally convention: Negative = Dr (owes us), Positive = Cr (advance)
        const totalOutstanding = Math.abs(closing);

        const entries = (ledger.entries || [])
          .map((e) => ({
            ...e,
            parsedDate: parseDate(e.date)
          }))
          .filter((e) => e.parsedDate !== null);

        // Newest first for FIFO pending invoice allocation
        entries.sort((a, b) => b.parsedDate - a.parsedDate);

        if (!isDebtor) {
          // Advance / Credit balance party — kept separate so it NEVER pollutes overdue debt KPIs!
          const advRecord = {
            ledgerName: ledger.ledgerName || 'Unknown Party',
            groupName: group.groupName || 'Rayagada Local',
            closingBalance: closing,
            totalOutstanding,
            isDebtor: false,
            isAdvance: true,
            partyType: ledger.partyType || 'retailer',
            creditStatus: ledger.creditStatus || 'normal',
            settlementStatus: ledger.settlementStatus || 'normal',
            settlementNote: ledger.settlementNote || '',
            settledAmount: ledger.settledAmount || 0,
            riskCategory: 'current', // GREEN (Advance / Cr)
            primaryBucket: 'advance',
            oldestDays: 0,
            lastPaymentDate: entries.find((e) => e.drCr === 'Cr')?.date || null,
            lastInvoiceDate: entries.find((e) => e.drCr === 'Dr')?.date || null,
            rawLedger: ledger,
            b_1m: 0,
            b_2m: 0,
            b_3m: 0,
            b_6m: 0,
            b_9m: 0,
            b_1y_plus: 0,
            aging: {
              b0_30: 0, b31_60: 0, b61_90: 0, b90_180: 0, b180_plus: 0,
              pct0_30: 0, pct31_60: 0, pct61_90: 0, pct90_180: 0, pct180_plus: 0,
              greenAmount: 0, orangeAmount: 0, redAmount: 0,
              overdueTotal: 0, criticalTotal: 0
            },
            pendingBills: [],
            entries: entries.slice(0, 8),
            totalEntriesCount: entries.length
          };
          advRecord._searchIndex = buildPartySearchIndex(advRecord);
          advances.push(advRecord);
          continue;
        }

        // ─── Debtor (Dr) FIFO Aging Calculation ─────────────────────────
        let unallocatedBalance = totalOutstanding;
        let b_1m = 0;      // 0-30d (GREEN)
        let b_2m = 0;      // 31-60d (DARK ORANGE)
        let b_3m = 0;      // 61-90d (DARK ORANGE)
        let b_6m = 0;      // 91-180d (RED)
        let b_9m = 0;      // 181-270d (RED)
        let b_1y_plus = 0; // 271+d (RED)
        const pendingBills = [];

        const invoiceEntries = entries.filter(
          (e) => e.drCr === 'Dr' && (Number(e.amount) || 0) > 0
        );

        for (const inv of invoiceEntries) {
          if (unallocatedBalance <= 0.01) break;

          const daysOld = Math.max(
            0,
            Math.floor((refDate - inv.parsedDate) / (1000 * 60 * 60 * 24))
          );
          const amountToAllocate = Math.min(unallocatedBalance, Number(inv.amount) || 0);

          let bucket = '0–30 Days';
          let risk = 'current';
          if (daysOld <= 30) {
            b_1m += amountToAllocate;
            bucket = '0–30 Days';
            risk = 'current';
          } else if (daysOld <= 60) {
            b_2m += amountToAllocate;
            bucket = '31–60 Days';
            risk = 'due';
          } else if (daysOld <= 90) {
            b_3m += amountToAllocate;
            bucket = '61–90 Days';
            risk = 'due';
          } else if (daysOld <= 180) {
            b_6m += amountToAllocate;
            bucket = '91–180 Days';
            risk = 'critical';
          } else if (daysOld <= 270) {
            b_9m += amountToAllocate;
            bucket = '181–270 Days';
            risk = 'critical';
          } else {
            b_1y_plus += amountToAllocate;
            bucket = '270+ Days';
            risk = 'critical';
          }

          pendingBills.push({
            date: inv.date,
            voucherNo: inv.voucherNo ? `Bill #${inv.voucherNo}` : (inv.type || 'Invoice'),
            amount: amountToAllocate,
            fullAmount: Number(inv.amount) || 0,
            daysOld,
            bucket,
            risk,
            parsedDate: inv.parsedDate
          });

          unallocatedBalance -= amountToAllocate;
        }

        // Remainder older than recorded invoices falls into Prior / 180+ Days (RED)
        if (unallocatedBalance > 0.01) {
          b_1y_plus += unallocatedBalance;
          pendingBills.push({
            date: 'Prior Balance',
            voucherNo: 'Opening / Prior Balance',
            amount: unallocatedBalance,
            fullAmount: unallocatedBalance,
            daysOld: 271,
            bucket: 'Prior / 270+d',
            risk: 'critical',
            parsedDate: new Date(2000, 0, 1)
          });
        }

        // Sort pending bills oldest to newest
        pendingBills.sort((a, b) => a.parsedDate - b.parsedDate);

        const oldestDays = pendingBills.length > 0 ? pendingBills[0].daysOld : 0;
        const lastPaymentDate = entries.find((e) => e.drCr === 'Cr')?.date || null;
        const lastInvoiceDate = invoiceEntries.length > 0 ? invoiceEntries[0].date : null;

        const b0_30 = b_1m;
        const b31_60 = b_2m;
        const b61_90 = b_3m;
        const b90_180 = b_6m;
        const b180_plus = b_9m + b_1y_plus;

        // 3-Color Semantic Totals
        const greenAmount = b0_30;                     // GREEN: 0–30d Current
        const orangeAmount = b31_60 + b61_90;          // DARK ORANGE: 31–90d Due
        const redAmount = b90_180 + b180_plus;         // RED: 90+d Critical

        const pct0_30 = totalOutstanding > 0 ? (b0_30 / totalOutstanding) * 100 : 0;
        const pct31_60 = totalOutstanding > 0 ? (b31_60 / totalOutstanding) * 100 : 0;
        const pct61_90 = totalOutstanding > 0 ? (b61_90 / totalOutstanding) * 100 : 0;
        const pct90_180 = totalOutstanding > 0 ? (b90_180 / totalOutstanding) * 100 : 0;
        const pct180_plus = totalOutstanding > 0 ? (b180_plus / totalOutstanding) * 100 : 0;
        const pctGreen = totalOutstanding > 0 ? (greenAmount / totalOutstanding) * 100 : 0;
        const pctOrange = totalOutstanding > 0 ? (orangeAmount / totalOutstanding) * 100 : 0;
        const pctRed = totalOutstanding > 0 ? (redAmount / totalOutstanding) * 100 : 0;

        // Mutually Exclusive Primary 5-Bucket
        let primaryBucket = '0_30';
        if (b180_plus > 100) primaryBucket = '180plus';
        else if (b90_180 > 100) primaryBucket = '90_180';
        else if (b61_90 > 100) primaryBucket = '61_90';
        else if (b31_60 > 100) primaryBucket = '31_60';
        else primaryBucket = '0_30';

        // 3-Color Category (RED / DARK ORANGE / GREEN)
        let riskCategory = 'current'; // GREEN
        if (ledger.creditStatus === 'bad_debt' || redAmount > 100) {
          riskCategory = 'critical'; // RED
        } else if (orangeAmount > 100) {
          riskCategory = 'due'; // DARK ORANGE
        }

        const partyRecord = {
          ledgerName: ledger.ledgerName || 'Unknown Party',
          groupName: group.groupName || 'Rayagada Local',
          closingBalance: closing,
          totalOutstanding,
          partyType: ledger.partyType || 'retailer',
          creditStatus: ledger.creditStatus || 'normal',
          settlementStatus: ledger.settlementStatus || 'normal',
          settlementNote: ledger.settlementNote || '',
          settledAmount: ledger.settledAmount || 0,
          isDebtor: true,
          isAdvance: false,
          primaryBucket,
          riskCategory,
          oldestDays,
          lastPaymentDate,
          lastInvoiceDate,
          rawLedger: ledger,
          b_1m,
          b_2m,
          b_3m,
          b_6m,
          b_9m,
          b_1y_plus,
          aging: {
            b_1m, b_2m, b_3m, b_6m, b_9m, b_1y_plus,
            b0_30, b31_60, b61_90, b90_180, b180_plus,
            greenAmount, orangeAmount, redAmount,
            pct0_30, pct31_60, pct61_90, pct90_180, pct180_plus,
            pctGreen, pctOrange, pctRed,
            overdueTotal: b31_60 + b61_90 + b90_180 + b180_plus,
            criticalTotal: redAmount
          },
          pendingBills,
          entries: entries.slice(0, 8),
          totalEntriesCount: entries.length
        };

        // Precompute fuzzy search index ONCE per ledger load
        partyRecord._searchIndex = buildPartySearchIndex(partyRecord);
        debtors.push(partyRecord);
      }
    }

    return { debtors, advances };
  });

  const currentList = computed(() => processedData.value.debtors);
  const advanceList = computed(() => processedData.value.advances);

  // Unique Line Groups List with 3-color breakdown
  const groupList = computed(() => {
    const map = new Map();
    for (const item of currentList.value) {
      if (!map.has(item.groupName)) {
        map.set(item.groupName, {
          groupName: item.groupName,
          count: 0,
          totalAmount: 0,
          greenAmount: 0,
          orangeAmount: 0,
          redAmount: 0,
          b0_30: 0,
          b31_60: 0,
          b61_90: 0,
          b90_180: 0,
          b180_plus: 0
        });
      }
      const g = map.get(item.groupName);
      g.count += 1;
      g.totalAmount += item.totalOutstanding;
      g.greenAmount += item.aging.greenAmount;
      g.orangeAmount += item.aging.orangeAmount;
      g.redAmount += item.aging.redAmount;
      g.b0_30 += item.aging.b0_30;
      g.b31_60 += item.aging.b31_60;
      g.b61_90 += item.aging.b61_90;
      g.b90_180 += item.aging.b90_180;
      g.b180_plus += item.aging.b180_plus;
    }
    return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
  });

  // Summary Statistics (Debtors Dr only + separate Advance Cr stats)
  const summaryStats = computed(() => {
    const list = currentList.value;
    let totalOutstanding = 0;
    let b0_30 = 0;
    let b31_60 = 0;
    let b61_90 = 0;
    let b90_180 = 0;
    let b180_plus = 0;

    let count180_plus = 0;
    let count90_180 = 0;
    let count61_90 = 0;
    let count31_60 = 0;
    let count0_30 = 0;

    let countCritical = 0;
    let countDue = 0;
    let countCurrent = 0;

    let badDebtTotal = 0;
    let badDebtCount = 0;
    let settledTotal = 0;
    let settledCount = 0;
    let wholesalerCount = 0;

    for (const item of list) {
      totalOutstanding += item.totalOutstanding;
      b0_30 += item.aging.b0_30;
      b31_60 += item.aging.b31_60;
      b61_90 += item.aging.b61_90;
      b90_180 += item.aging.b90_180;
      b180_plus += item.aging.b180_plus;

      if (item.creditStatus === 'bad_debt') {
        badDebtTotal += item.totalOutstanding;
        badDebtCount++;
      }
      if (item.settlementStatus === 'settled_unaccounted') {
        settledTotal += item.totalOutstanding;
        settledCount++;
      }
      if (item.partyType === 'wholesaler') wholesalerCount++;

      if (item.primaryBucket === '180plus') count180_plus++;
      else if (item.primaryBucket === '90_180') count90_180++;
      else if (item.primaryBucket === '61_90') count61_90++;
      else if (item.primaryBucket === '31_60') count31_60++;
      else count0_30++;

      if (item.riskCategory === 'critical') countCritical++;
      else if (item.riskCategory === 'due') countDue++;
      else countCurrent++;
    }

    const greenTotal = b0_30;
    const orangeTotal = b31_60 + b61_90;
    const redTotal = b90_180 + b180_plus;

    const advanceTotal = advanceList.value.reduce((s, x) => s + x.totalOutstanding, 0);
    const netRecoverableOutstanding = Math.max(0, totalOutstanding - badDebtTotal - settledTotal);

    return {
      totalOutstanding,
      totalCount: list.length,
      advanceTotal,
      advanceCount: advanceList.value.length,
      badDebtTotal,
      badDebtCount,
      settledTotal,
      settledCount,
      wholesalerCount,
      netRecoverableOutstanding,
      greenTotal,
      orangeTotal,
      redTotal,
      pctGreen: totalOutstanding > 0 ? (greenTotal / totalOutstanding) * 100 : 0,
      pctOrange: totalOutstanding > 0 ? (orangeTotal / totalOutstanding) * 100 : 0,
      pctRed: totalOutstanding > 0 ? (redTotal / totalOutstanding) * 100 : 0,
      countCritical,
      countDue,
      countCurrent,
      b0_30, b31_60, b61_90, b90_180, b180_plus,
      count180_plus, count90_180, count61_90, count31_60, count0_30,
      pct0_30: totalOutstanding > 0 ? (b0_30 / totalOutstanding) * 100 : 0,
      pct31_60: totalOutstanding > 0 ? (b31_60 / totalOutstanding) * 100 : 0,
      pct61_90: totalOutstanding > 0 ? (b61_90 / totalOutstanding) * 100 : 0,
      pct90_180: totalOutstanding > 0 ? (b90_180 / totalOutstanding) * 100 : 0,
      pct180_plus: totalOutstanding > 0 ? (b180_plus / totalOutstanding) * 100 : 0
    };
  });

  // Filtered & Sorted Parties (with Fuzzy Logic Search!)
  const filteredParties = computed(() => {
    const isAdvanceMode = activeAgingFilter.value === 'advances';
    let result = isAdvanceMode ? [...advanceList.value] : [...currentList.value];

    // 1. Selected Group Filter
    if (selectedGroups.value.length > 0) {
      const selSet = new Set(selectedGroups.value);
      result = result.filter((item) => selSet.has(item.groupName));
    }

    // 2. Category / Aging / Status Filter
    if (!isAdvanceMode) {
      const f = activeAgingFilter.value;
      if (f === 'critical') result = result.filter((i) => i.riskCategory === 'critical');
      else if (f === 'due') result = result.filter((i) => i.riskCategory === 'due');
      else if (f === 'current') result = result.filter((i) => i.riskCategory === 'current');
      else if (f === '180plus') result = result.filter((i) => i.primaryBucket === '180plus');
      else if (f === '90_180') result = result.filter((i) => i.primaryBucket === '90_180');
      else if (f === '61_90') result = result.filter((i) => i.primaryBucket === '61_90');
      else if (f === '31_60') result = result.filter((i) => i.primaryBucket === '31_60');
      else if (f === '0_30') result = result.filter((i) => i.primaryBucket === '0_30');
      else if (f === 'bad_debt') result = result.filter((i) => i.creditStatus === 'bad_debt');
      else if (f === 'settled') result = result.filter((i) => i.settlementStatus === 'settled_unaccounted');
      else if (f === 'wholesaler') result = result.filter((i) => i.partyType === 'wholesaler');
    }

    // 3. Powerful Fuzzy Logic Search
    const hasQuery = !!(searchQuery.value && searchQuery.value.trim());
    if (hasQuery) {
      result = fuzzyFilterAndRank(result, searchQuery.value);
      // Keep relevance order when fuzzy searching!
      return result;
    }

    // 4. Sorting (when no search query active)
    result.sort((a, b) => {
      if (sortBy.value === 'overdue_desc') {
        const diff = b.aging.redAmount - a.aging.redAmount;
        if (Math.abs(diff) > 0.01) return diff;
        const oDiff = b.aging.orangeAmount - a.aging.orangeAmount;
        if (Math.abs(oDiff) > 0.01) return oDiff;
        return b.totalOutstanding - a.totalOutstanding;
      } else if (sortBy.value === 'oldest_desc') {
        const dDiff = b.oldestDays - a.oldestDays;
        if (dDiff !== 0) return dDiff;
        return b.totalOutstanding - a.totalOutstanding;
      } else if (sortBy.value === 'balance_desc') {
        return b.totalOutstanding - a.totalOutstanding;
      } else if (sortBy.value === 'balance_asc') {
        return a.totalOutstanding - b.totalOutstanding;
      } else if (sortBy.value === 'name_asc') {
        return a.ledgerName.localeCompare(b.ledgerName);
      } else if (sortBy.value === 'name_desc') {
        return b.ledgerName.localeCompare(a.ledgerName);
      }
      return 0;
    });

    return result;
  });

  // Grouped View Data (FIXED sort bug: totalOutstanding instead of undefined totalAmount!)
  const groupedViewData = computed(() => {
    const groupsMap = new Map();

    for (const party of filteredParties.value) {
      if (!groupsMap.has(party.groupName)) {
        groupsMap.set(party.groupName, {
          groupName: party.groupName,
          parties: [],
          totalOutstanding: 0,
          greenAmount: 0,
          orangeAmount: 0,
          redAmount: 0,
          b0_30: 0,
          b31_60: 0,
          b61_90: 0,
          b90_180: 0,
          b180_plus: 0,
          criticalCount: 0,
          dueCount: 0,
          currentCount: 0
        });
      }
      const g = groupsMap.get(party.groupName);
      g.parties.push(party);
      g.totalOutstanding += party.totalOutstanding;
      g.greenAmount += party.aging.greenAmount;
      g.orangeAmount += party.aging.orangeAmount;
      g.redAmount += party.aging.redAmount;
      g.b0_30 += party.aging.b0_30;
      g.b31_60 += party.aging.b31_60;
      g.b61_90 += party.aging.b61_90;
      g.b90_180 += party.aging.b90_180;
      g.b180_plus += party.aging.b180_plus;
      if (party.riskCategory === 'critical') g.criticalCount++;
      else if (party.riskCategory === 'due') g.dueCount++;
      else g.currentCount++;
    }

    const groupsArr = Array.from(groupsMap.values());
    for (const g of groupsArr) {
      g.pctGreen = g.totalOutstanding > 0 ? (g.greenAmount / g.totalOutstanding) * 100 : 0;
      g.pctOrange = g.totalOutstanding > 0 ? (g.orangeAmount / g.totalOutstanding) * 100 : 0;
      g.pctRed = g.totalOutstanding > 0 ? (g.redAmount / g.totalOutstanding) * 100 : 0;
      g.pct0_30 = g.totalOutstanding > 0 ? (g.b0_30 / g.totalOutstanding) * 100 : 0;
      g.pct31_60 = g.totalOutstanding > 0 ? (g.b31_60 / g.totalOutstanding) * 100 : 0;
      g.pct61_90 = g.totalOutstanding > 0 ? (g.b61_90 / g.totalOutstanding) * 100 : 0;
      g.pct90_180 = g.totalOutstanding > 0 ? (g.b90_180 / g.totalOutstanding) * 100 : 0;
      g.pct180_plus = g.totalOutstanding > 0 ? (g.b180_plus / g.totalOutstanding) * 100 : 0;
      g.dominantCategory = g.redAmount > 100 ? 'critical' : (g.orangeAmount > 100 ? 'due' : 'current');
    }

    return groupsArr.sort((a, b) => {
      if (sortBy.value === 'overdue_desc') {
        return (b.redAmount - a.redAmount) || (b.totalOutstanding - a.totalOutstanding);
      }
      if (sortBy.value === 'name_asc') return a.groupName.localeCompare(b.groupName);
      if (sortBy.value === 'name_desc') return b.groupName.localeCompare(a.groupName);
      if (sortBy.value === 'balance_asc') return a.totalOutstanding - b.totalOutstanding;
      return b.totalOutstanding - a.totalOutstanding;
    });
  });

  const formatINR = (val) => {
    const num = Math.round(val || 0);
    return '₹' + num.toLocaleString('en-IN');
  };

  const formatCompactINR = (val) => {
    const num = Math.round(val || 0);
    if (num >= 10000000) return '₹' + (num / 10000000).toFixed(2) + ' Cr';
    if (num >= 100000) return '₹' + (num / 100000).toFixed(2) + ' L';
    if (num >= 1000) return '₹' + (num / 1000).toFixed(1) + 'k';
    return '₹' + num.toLocaleString('en-IN');
  };

  const getCategoryMeta = (riskCategory, isAdvance = false) => {
    if (isAdvance) {
      return {
        label: 'ADVANCE (CR)',
        shortLabel: 'ADVANCE',
        color: 'green',
        bgSoft: 'bg-green-50',
        border: 'border-green-300',
        text: 'text-green-800',
        badge: 'bg-green-700 text-white',
        stripe: 'bg-green-700'
      };
    }
    if (riskCategory === 'critical') {
      return {
        label: 'CRITICAL (90+d)',
        shortLabel: 'CRITICAL',
        color: 'red',
        bgSoft: 'bg-red-50',
        border: 'border-red-300',
        text: 'text-red-800',
        badge: 'bg-red-700 text-white',
        stripe: 'bg-red-700'
      };
    }
    if (riskCategory === 'due') {
      return {
        label: 'DUE (31–90d)',
        shortLabel: 'DUE',
        color: 'orange',
        bgSoft: 'bg-orange-50',
        border: 'border-orange-300',
        text: 'text-orange-800',
        badge: 'bg-orange-700 text-white',
        stripe: 'bg-orange-700'
      };
    }
    return {
      label: 'CURRENT (0–30d)',
      shortLabel: 'CURRENT',
      color: 'green',
      bgSoft: 'bg-green-50',
      border: 'border-green-300',
      text: 'text-green-800',
      badge: 'bg-green-700 text-white',
      stripe: 'bg-green-700'
    };
  };

  /**
   * Clean, concise WhatsApp Aging Summary (NO sloppy paragraphs!)
   */
  const getWhatsAppFollowupText = (party) => {
    const name = party.ledgerName;
    const total = formatINR(party.totalOutstanding || 0);
    const catLabel = party.isAdvance
      ? 'ADVANCE (CR)'
      : party.riskCategory === 'critical'
      ? 'OVERDUE / CRITICAL'
      : party.riskCategory === 'due'
      ? 'DUE'
      : 'CURRENT';

    let text = `*${name}*\n`;
    text += `Line: ${party.groupName}\n`;
    text += `━━━━━━━━━━━━━━━━━━━━\n`;

    if (party.isAdvance) {
      text += `Status: *${catLabel}*\n`;
      text += `Credit Balance: *${total} Cr*\n`;
    } else {
      text += `Category: *${catLabel}*\n`;
      text += `Total Due: *${total} Dr*\n`;

      const a = party.aging || {};
      const agingRows = [];
      if (a.b180_plus > 0) agingRows.push(`• 180+ Days: *${formatINR(a.b180_plus)}*`);
      if (a.b90_180 > 0) agingRows.push(`• 91–180 Days: *${formatINR(a.b90_180)}*`);
      if (a.b61_90 > 0) agingRows.push(`• 61–90 Days: *${formatINR(a.b61_90)}*`);
      if (a.b31_60 > 0) agingRows.push(`• 31–60 Days: *${formatINR(a.b31_60)}*`);
      if (a.b0_30 > 0) agingRows.push(`• 0–30 Days: *${formatINR(a.b0_30)}*`);

      if (agingRows.length > 0) {
        text += `\n*AGING SUMMARY*\n`;
        text += agingRows.join('\n') + `\n`;
      }

      const bills = party.pendingBills || [];
      if (bills.length > 0) {
        text += `\n*PENDING BILLS*\n`;
        const maxShow = 6;
        bills.slice(0, maxShow).forEach((b) => {
          const datePart = b.date !== 'Prior Balance' ? ` (${b.date})` : '';
          text += `• ${b.voucherNo}${datePart}: *${formatINR(b.amount)}* — ${b.daysOld}d\n`;
        });
        if (bills.length > maxShow) {
          text += `_+${bills.length - maxShow} more in PDF_\n`;
        }
      }
    }

    text += `━━━━━━━━━━━━━━━━━━━━\n`;
    text += `*M/S. Sri Brundabana Enterprises, Rayagada*`;
    return text;
  };

  const getWhatsAppFollowupLink = (party) => {
    const text = getWhatsAppFollowupText(party);
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  };

  /**
   * Dynamic non-zero aging buckets using strict GREEN / DARK ORANGE / RED palette
   */
  const getActiveAgingBuckets = (party) => {
    if (!party) return [];
    const aging = party.aging || party;
    const list = [
      {
        key: '0_30',
        label: '0–30d',
        cat: 'Current',
        amount: aging.b0_30 || 0,
        headerBg: 'bg-green-700 text-white',
        valueBg: 'bg-green-50 text-green-950'
      },
      {
        key: '31_60',
        label: '31–60d',
        cat: 'Due',
        amount: aging.b31_60 || 0,
        headerBg: 'bg-orange-600 text-white',
        valueBg: 'bg-orange-50 text-orange-950'
      },
      {
        key: '61_90',
        label: '61–90d',
        cat: 'Due',
        amount: aging.b61_90 || 0,
        headerBg: 'bg-orange-700 text-white',
        valueBg: 'bg-orange-50 text-orange-950'
      },
      {
        key: '90_180',
        label: '91–180d',
        cat: 'Critical',
        amount: aging.b90_180 || 0,
        headerBg: 'bg-red-600 text-white',
        valueBg: 'bg-red-50 text-red-950'
      },
      {
        key: '180plus',
        label: '180+d',
        cat: 'Critical',
        amount: aging.b180_plus || 0,
        headerBg: 'bg-red-800 text-white',
        valueBg: 'bg-red-50 text-red-950'
      }
    ];
    const active = list.filter((b) => b.amount > 0.01);
    return active.length > 0 ? active : [list[0]];
  };

  return {
    ledgerData,
    loading,
    isSyncing,
    error,
    lastLedgerSync,
    lastFetchedAt,
    dataSource,
    loadLedgerData,
    viewMode,
    searchQuery,
    selectedGroups,
    activeAgingFilter,
    sortBy,
    referenceDate,
    currentList,
    advanceList,
    groupList,
    summaryStats,
    filteredParties,
    groupedViewData,
    formatINR,
    formatCompactINR,
    getCategoryMeta,
    getWhatsAppFollowupText,
    getWhatsAppFollowupLink,
    getActiveAgingBuckets
  };
}
