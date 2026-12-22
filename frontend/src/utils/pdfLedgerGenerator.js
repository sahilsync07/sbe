import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

// Strict 3-Category Color Palette: RED, DARK ORANGE, GREEN
const COLORS = {
  green: {
    primary: [21, 128, 61],     // #15803d
    soft: [240, 253, 244],      // #f0fdf4
    border: [134, 239, 172],    // #86efac
    text: [20, 83, 45]          // #14532d
  },
  orange: {
    primary: [194, 65, 12],     // #c2410c (dark orange)
    soft: [255, 247, 237],      // #fff7ed
    border: [253, 186, 116],    // #fdba74
    text: [124, 45, 18]         // #7c2d12
  },
  red: {
    primary: [185, 28, 28],     // #b91c1c
    soft: [254, 242, 242],      // #fef2f2
    border: [252, 165, 165],    // #fca5a5
    text: [127, 29, 29]         // #7f1d1d
  },
  slate: {
    dark: [15, 23, 42],         // #0f172a
    med: [71, 85, 105],         // #475569
    muted: [100, 116, 139],     // #64748b
    border: [226, 232, 240],    // #e2e8f0
    lightBg: [248, 250, 252]    // #f8fafc
  }
};

const formatCurrency = (amount) => {
  if (amount === null || amount === undefined || isNaN(amount)) return '0.00';
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Math.abs(amount));
};

const monthMap = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11
};
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const parseEntryDate = (dateStr) => {
  if (!dateStr) return null;
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return null;
  const [day, monthStr, yearShort] = parts;
  const month = monthMap[monthStr];
  if (month === undefined) return null;
  let year = parseInt(yearShort, 10);
  year = year < 50 ? 2000 + year : 1900 + year;
  const d = new Date(year, month, parseInt(day, 10));
  d.setHours(0, 0, 0, 0);
  return d;
};

const formatDateStr = (dateObj) => {
  if (!dateObj) return '';
  const d = dateObj.getDate();
  const m = monthNames[dateObj.getMonth()];
  const y = String(dateObj.getFullYear()).slice(-2);
  return `${d}-${m}-${y}`;
};

const getBalanceLabel = (bal) => {
  if (Math.abs(bal) < 0.01) return '0.00 Nil';
  const type = bal < 0 ? 'Dr' : 'Cr';
  return `${formatCurrency(bal)} ${type}`;
};

/**
 * Compute strict Dr-only aging buckets & pending invoices + 3-color category
 */
const computeAgingSummary = (ledger, latestDateObj) => {
  const refDate = latestDateObj || new Date();
  const closing = Number(ledger.closingBalance || 0);
  const isDebtor = closing < -0.01;
  const isAdvance = closing > 0.01;
  const totalOutstanding = Math.abs(closing);

  let b0_30 = 0;
  let b31_60 = 0;
  let b61_90 = 0;
  let b90_180 = 0;
  let b180_plus = 0;
  const pendingBills = [];

  if (isDebtor) {
    const entriesDesc = (ledger.entries || [])
      .map((e) => ({ ...e, _parsedDate: parseEntryDate(e.date) }))
      .filter((e) => e._parsedDate !== null && e.drCr === 'Dr' && (Number(e.amount) || 0) > 0)
      .sort((a, b) => b._parsedDate - a._parsedDate);

    let unallocated = totalOutstanding;
    for (const inv of entriesDesc) {
      if (unallocated <= 0.01) break;
      const daysOld = Math.max(0, Math.floor((refDate - inv._parsedDate) / (1000 * 60 * 60 * 24)));
      const alloc = Math.min(unallocated, Number(inv.amount) || 0);

      let bucket = '0–30d';
      let category = 'CURRENT';
      let colorKey = 'green';

      if (daysOld <= 30) {
        b0_30 += alloc;
        bucket = '0–30d';
        category = 'CURRENT';
        colorKey = 'green';
      } else if (daysOld <= 60) {
        b31_60 += alloc;
        bucket = '31–60d';
        category = 'DUE';
        colorKey = 'orange';
      } else if (daysOld <= 90) {
        b61_90 += alloc;
        bucket = '61–90d';
        category = 'DUE';
        colorKey = 'orange';
      } else if (daysOld <= 180) {
        b90_180 += alloc;
        bucket = '91–180d';
        category = 'CRITICAL';
        colorKey = 'red';
      } else {
        b180_plus += alloc;
        bucket = '180+d';
        category = 'CRITICAL';
        colorKey = 'red';
      }

      pendingBills.push({
        date: inv.date,
        voucherNo: inv.voucherNo ? `Bill #${inv.voucherNo}` : (inv.type || 'Invoice'),
        amount: alloc,
        daysOld,
        bucket,
        category,
        colorKey,
        _parsedDate: inv._parsedDate
      });

      unallocated -= alloc;
    }

    if (unallocated > 0.01) {
      b180_plus += unallocated;
      pendingBills.push({
        date: 'Prior / Op.',
        voucherNo: 'Opening / Prior Balance',
        amount: unallocated,
        daysOld: 181,
        bucket: '180+d',
        category: 'CRITICAL',
        colorKey: 'red',
        _parsedDate: new Date(2000, 0, 1)
      });
    }

    // Oldest to newest
    pendingBills.sort((a, b) => a._parsedDate - b._parsedDate);
  }

  const greenAmt = b0_30;
  const orangeAmt = b31_60 + b61_90;
  const redAmt = b90_180 + b180_plus;

  let categoryLabel = 'CURRENT';
  let categorySub = '0–30 Days';
  let categoryColor = 'green';

  if (isAdvance) {
    categoryLabel = 'ADVANCE (CR)';
    categorySub = 'Credit Balance';
    categoryColor = 'green';
  } else if (!isDebtor) {
    categoryLabel = 'CLEARED / NIL';
    categorySub = 'Zero Balance';
    categoryColor = 'green';
  } else if (ledger.creditStatus === 'bad_debt') {
    categoryLabel = 'BAD DEBT';
    categorySub = '90+ Days / Flagged';
    categoryColor = 'red';
  } else if (redAmt > 100) {
    categoryLabel = 'CRITICAL';
    categorySub = '90+ Days Overdue';
    categoryColor = 'red';
  } else if (orangeAmt > 100) {
    categoryLabel = 'DUE';
    categorySub = '31–90 Days';
    categoryColor = 'orange';
  }

  return {
    isDebtor,
    isAdvance,
    totalOutstanding,
    b0_30, b31_60, b61_90, b90_180, b180_plus,
    greenAmt, orangeAmt, redAmt,
    categoryLabel,
    categorySub,
    categoryColor,
    pendingBills
  };
};

/**
 * Generates a crisp, executive Ledger + Color-Coded Aging Statement PDF.
 * ZERO sloppy paragraphs — pure aging, category (RED / DARK ORANGE / GREEN),
 * accurate ledger transactions, and pending bill breakdown.
 */
export const generateLedgerPDF = (ledger, options = {}) => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.width;
  const pageHeight = doc.internal.pageSize.height;
  const marginX = 34;
  const contentW = pageWidth - marginX * 2;
  const font = 'helvetica';

  // 1. Chronologically sort entries (oldest -> newest)
  const allRawEntries = (ledger.entries || [])
    .map((e, i) => ({ ...e, _parsedDate: parseEntryDate(e.date), _origIdx: i }))
    .sort((a, b) => {
      const ta = a._parsedDate ? a._parsedDate.getTime() : 0;
      const tb = b._parsedDate ? b._parsedDate.getTime() : 0;
      if (ta !== tb) return ta - tb;
      return a._origIdx - b._origIdx;
    });

  // Reference date: max(today, latest entry)
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let latestDateObj = today;
  for (const e of allRawEntries) {
    if (e._parsedDate && e._parsedDate > latestDateObj) {
      latestDateObj = e._parsedDate;
    }
  }

  // Optional monthsLimit cutoff (e.g. 6 months)
  let cutoffDate = null;
  if (options.monthsLimit && typeof options.monthsLimit === 'number') {
    cutoffDate = new Date(latestDateObj);
    cutoffDate.setMonth(cutoffDate.getMonth() - options.monthsLimit);
  }

  let effectiveOpeningBalance = Number(ledger.openingBalance || 0);
  const effectiveEntries = [];

  for (const entry of allRawEntries) {
    const amt = Math.abs(Number(entry.amount) || 0);
    if (cutoffDate && entry._parsedDate && entry._parsedDate < cutoffDate) {
      if (entry.drCr === 'Dr') effectiveOpeningBalance -= amt;
      else effectiveOpeningBalance += amt;
    } else {
      effectiveEntries.push(entry);
    }
  }

  const firstDate =
    effectiveEntries.length > 0 && effectiveEntries[0].date
      ? effectiveEntries[0].date
      : cutoffDate
      ? formatDateStr(cutoffDate)
      : '1-Apr-25';
  const lastDate =
    effectiveEntries.length > 0 && effectiveEntries[effectiveEntries.length - 1].date
      ? effectiveEntries[effectiveEntries.length - 1].date
      : formatDateStr(latestDateObj);
  const dateRangeStr = `${firstDate} to ${lastDate}`;
  const generatedStr = formatDateStr(today);

  // Compute REAL period Dr / Cr sums (separate from accounting balancing row!)
  let periodTotalDr = 0;
  let periodTotalCr = 0;
  let runningBal = effectiveOpeningBalance;
  const ledgerRows = [];

  if (Math.abs(effectiveOpeningBalance) >= 0.01 || effectiveEntries.length === 0) {
    ledgerRows.push([
      { content: firstDate, styles: { textColor: COLORS.slate.muted } },
      { content: 'Opening Balance', styles: { fontStyle: 'bold', textColor: COLORS.slate.dark } },
      '',
      { content: effectiveOpeningBalance < 0 ? formatCurrency(effectiveOpeningBalance) : '', styles: { fontStyle: 'bold' } },
      { content: effectiveOpeningBalance > 0 ? formatCurrency(effectiveOpeningBalance) : '', styles: { fontStyle: 'bold' } },
      { content: getBalanceLabel(runningBal), styles: { fontStyle: 'bold', textColor: COLORS.slate.dark } }
    ]);
  }

  for (const entry of effectiveEntries) {
    const amt = Math.abs(Number(entry.amount) || 0);
    let dr = '';
    let cr = '';
    if (entry.drCr === 'Dr') {
      dr = formatCurrency(amt);
      periodTotalDr += amt;
      runningBal -= amt;
    } else {
      cr = formatCurrency(amt);
      periodTotalCr += amt;
      runningBal += amt;
    }

    ledgerRows.push([
      entry.date || '',
      entry.type || (entry.drCr === 'Dr' ? 'Sales' : 'Receipt'),
      entry.voucherNo !== undefined && entry.voucherNo !== null ? String(entry.voucherNo) : '',
      { content: dr, styles: dr ? { textColor: COLORS.red.text } : {} },
      { content: cr, styles: cr ? { textColor: COLORS.green.text } : {} },
      { content: getBalanceLabel(runningBal), styles: { fontStyle: 'bold', textColor: COLORS.slate.dark } }
    ]);
  }

  const finalClosing = runningBal;
  const aging = computeAgingSummary(
    { ...ledger, closingBalance: ledger.closingBalance !== undefined ? ledger.closingBalance : finalClosing },
    latestDateObj
  );
  const catPalette = COLORS[aging.categoryColor];
  const partyName = (ledger.ledgerName || 'LEDGER ACCOUNT').toUpperCase();
  const groupName = ledger.groupName || 'Line Debtor';

  // Period Total row (REAL totals, NOT balancing dummy diff!)
  ledgerRows.push([
    '',
    { content: 'PERIOD TOTAL', colSpan: 2, styles: { fontStyle: 'bold', halign: 'right', fillColor: [241, 245, 249], textColor: COLORS.slate.dark } },
    { content: formatCurrency(periodTotalDr), styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: COLORS.red.text } },
    { content: formatCurrency(periodTotalCr), styles: { fontStyle: 'bold', fillColor: [241, 245, 249], textColor: COLORS.green.text } },
    { content: '', styles: { fillColor: [241, 245, 249] } }
  ]);

  // Closing Balance row (color-coded by category!)
  ledgerRows.push([
    { content: lastDate, styles: { fontStyle: 'bold', fillColor: catPalette.soft, textColor: catPalette.text } },
    { content: `CLOSING BALANCE  (${aging.categoryLabel})`, colSpan: 2, styles: { fontStyle: 'bold', halign: 'right', fillColor: catPalette.soft, textColor: catPalette.text } },
    { content: finalClosing < -0.01 ? formatCurrency(finalClosing) : '', styles: { fontStyle: 'bold', fillColor: catPalette.soft, textColor: catPalette.text } },
    { content: finalClosing > 0.01 ? formatCurrency(finalClosing) : '', styles: { fontStyle: 'bold', fillColor: catPalette.soft, textColor: catPalette.text } },
    { content: getBalanceLabel(finalClosing), styles: { fontStyle: 'bold', fillColor: catPalette.soft, textColor: catPalette.text } }
  ]);

  // ─── Helper: Unified Executive Top Bar ─────────────────────────────────
  const drawTopBrandHeader = (compact = false) => {
    doc.setFillColor(...COLORS.slate.dark);
    doc.rect(0, 0, pageWidth, compact ? 42 : 54, 'F');

    // Accent strip matching party category (Red / Dark Orange / Green)
    doc.setFillColor(...catPalette.primary);
    doc.rect(0, compact ? 42 : 54, pageWidth, 3.5, 'F');

    doc.setFont(font, 'bold');
    doc.setFontSize(compact ? 10 : 12.5);
    doc.setTextColor(255, 255, 255);
    doc.text('M/S. SRI BRUNDABANA ENTERPRISES', marginX, compact ? 20 : 25);

    doc.setFont(font, 'normal');
    doc.setFontSize(compact ? 7 : 7.8);
    doc.setTextColor(203, 213, 225);
    doc.text(
      compact
        ? `${partyName}  |  ${dateRangeStr}`
        : 'New Colony, Kapilas Road, Rayagada - 765001 (Odisha)',
      marginX,
      compact ? 32 : 39
    );

    doc.setFont(font, 'bold');
    doc.setFontSize(compact ? 8 : 9.5);
    doc.setTextColor(255, 255, 255);
    doc.text(
      options.monthsLimit ? `${options.monthsLimit}-MONTH STATEMENT` : 'ACCOUNT STATEMENT',
      pageWidth - marginX,
      compact ? 20 : 25,
      { align: 'right' }
    );

    doc.setFont(font, 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(203, 213, 225);
    doc.text(
      compact ? aging.categoryLabel : `Period: ${dateRangeStr}  |  Date: ${generatedStr}`,
      pageWidth - marginX,
      compact ? 32 : 39,
      { align: 'right' }
    );
  };

  // ═══════════════════════════════════════════════════════════════════════
  // PAGE 1: PARTY + CATEGORY + AGING SUMMARY + LEDGER
  // ═══════════════════════════════════════════════════════════════════════
  drawTopBrandHeader(false);

  // Party Header Row + Color-Coded Category Badge (Red / Dark Orange / Green)
  let y = 72;
  const maxPartyW = contentW - 140;
  doc.setFont(font, 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...COLORS.slate.dark);
  const partyLines = doc.splitTextToSize(partyName, maxPartyW);
  doc.text(partyLines[0], marginX, y + 6);

  doc.setFont(font, 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.slate.muted);
  const tagsList = [groupName];
  if (ledger.partyType === 'wholesaler') tagsList.push('Wholesaler');
  if (ledger.settlementStatus === 'settled_unaccounted') tagsList.push('Settled (Unaccounted)');
  doc.text(tagsList.join('  •  '), marginX, y + 19);

  // Category Pill on right (Solid Red / Dark Orange / Green)
  const pillW = 126;
  const pillH = 26;
  const pillX = pageWidth - marginX - pillW;
  const pillY = y - 6;
  doc.setFillColor(...catPalette.primary);
  doc.roundedRect(pillX, pillY, pillW, pillH, 4, 4, 'F');
  doc.setFont(font, 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(255, 255, 255);
  doc.text(aging.categoryLabel, pillX + pillW / 2, pillY + 11.5, { align: 'center' });
  doc.setFont(font, 'normal');
  doc.setFontSize(6.4);
  doc.setTextColor(255, 255, 255);
  doc.text(aging.categorySub, pillX + pillW / 2, pillY + 20.5, { align: 'center' });

  // 4 Accurate Financial KPI Cards
  y += 30;
  const kpiGap = 7;
  const kpiW = (contentW - kpiGap * 3) / 4;
  const kpiH = 38;
  const kpiCards = [
    {
      label: 'OPENING BALANCE',
      val: `Rs. ${getBalanceLabel(effectiveOpeningBalance)}`,
      bg: COLORS.slate.lightBg,
      border: COLORS.slate.border,
      text: COLORS.slate.dark,
      lbl: COLORS.slate.muted
    },
    {
      label: 'TOTAL BILLING (DR)',
      val: `Rs. ${formatCurrency(periodTotalDr)}`,
      bg: COLORS.slate.lightBg,
      border: COLORS.slate.border,
      text: COLORS.slate.dark,
      lbl: COLORS.slate.muted
    },
    {
      label: 'TOTAL RECEIVED (CR)',
      val: `Rs. ${formatCurrency(periodTotalCr)}`,
      bg: COLORS.green.soft,
      border: COLORS.green.border,
      text: COLORS.green.text,
      lbl: COLORS.green.primary
    },
    {
      label: 'CLOSING BALANCE',
      val: `Rs. ${getBalanceLabel(finalClosing)}`,
      bg: catPalette.soft,
      border: catPalette.border,
      text: catPalette.text,
      lbl: catPalette.primary
    }
  ];

  kpiCards.forEach((c, idx) => {
    const cx = marginX + idx * (kpiW + kpiGap);
    doc.setFillColor(...c.bg);
    doc.roundedRect(cx, y, kpiW, kpiH, 4, 4, 'F');
    doc.setDrawColor(...c.border);
    doc.setLineWidth(0.9);
    doc.roundedRect(cx, y, kpiW, kpiH, 4, 4, 'D');

    doc.setFont(font, 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...c.lbl);
    doc.text(c.label, cx + kpiW / 2, y + 13, { align: 'center' });

    doc.setFont(font, 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...c.text);
    doc.text(c.val, cx + kpiW / 2, y + 28, { align: 'center' });
  });

  // ─── Color-Coded Aging Summary Matrix (Red / Dark Orange / Green) ──────
  y += kpiH + 10;
  doc.setFont(font, 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLORS.slate.dark);
  doc.text('AGING SUMMARY', marginX, y + 6);

  // Category legend right-aligned
  const legY = y + 5;
  const drawLegend = (x, color, label) => {
    doc.setFillColor(...color);
    doc.roundedRect(x, legY - 5, 7, 7, 1.5, 1.5, 'F');
    doc.setFont(font, 'bold');
    doc.setFontSize(6.4);
    doc.setTextColor(...color);
    doc.text(label, x + 10, legY + 1);
  };
  drawLegend(pageWidth - marginX - 178, COLORS.green.primary, '0–30d Current');
  drawLegend(pageWidth - marginX - 115, COLORS.orange.primary, '31–90d Due');
  drawLegend(pageWidth - marginX - 58, COLORS.red.primary, '90+d Critical');

  y += 11;
  const buckets = [
    { label: '0–30 DAYS', val: aging.b0_30, p: COLORS.green },
    { label: '31–60 DAYS', val: aging.b31_60, p: COLORS.orange },
    { label: '61–90 DAYS', val: aging.b61_90, p: COLORS.orange },
    { label: '91–180 DAYS', val: aging.b90_180, p: COLORS.red },
    { label: '180+ DAYS', val: aging.b180_plus, p: COLORS.red }
  ];

  const bGap = 5;
  const bW = (contentW - bGap * 4) / 5;
  const bH = 34;

  buckets.forEach((b, i) => {
    const bx = marginX + i * (bW + bGap);
    const hasAmt = b.val > 0.01;
    const headerCol = hasAmt ? b.p.primary : [203, 213, 225];
    const bodyCol = hasAmt ? b.p.soft : [248, 250, 252];
    const txtCol = hasAmt ? b.p.text : [148, 163, 184];

    // Body box
    doc.setFillColor(...bodyCol);
    doc.roundedRect(bx, y, bW, bH, 3, 3, 'F');
    // Header band inside box
    doc.setFillColor(...headerCol);
    doc.rect(bx, y, bW, 13, 'F');
    doc.setDrawColor(...(hasAmt ? b.p.border : [226, 232, 240]));
    doc.setLineWidth(0.75);
    doc.rect(bx, y, bW, bH, 'D');

    doc.setFont(font, 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(255, 255, 255);
    doc.text(b.label, bx + bW / 2, y + 9, { align: 'center' });

    doc.setFont(font, 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...txtCol);
    doc.text(hasAmt ? `Rs. ${formatCurrency(b.val)}` : '-', bx + bW / 2, y + 26.5, { align: 'center' });
  });

  // Proportional 3-color aging bar (Green / Dark Orange / Red)
  y += bH + 5;
  const barH = 6;
  const totForBar = aging.greenAmt + aging.orangeAmt + aging.redAmt;
  doc.setFillColor(226, 232, 240);
  doc.roundedRect(marginX, y, contentW, barH, 2.5, 2.5, 'F');
  if (totForBar > 0.01) {
    let curX = marginX;
    const gW = (aging.greenAmt / totForBar) * contentW;
    const oW = (aging.orangeAmt / totForBar) * contentW;
    const rW = (aging.redAmt / totForBar) * contentW;
    if (gW > 0.5) {
      doc.setFillColor(...COLORS.green.primary);
      doc.rect(curX, y, gW, barH, 'F');
      curX += gW;
    }
    if (oW > 0.5) {
      doc.setFillColor(...COLORS.orange.primary);
      doc.rect(curX, y, oW, barH, 'F');
      curX += oW;
    }
    if (rW > 0.5) {
      doc.setFillColor(...COLORS.red.primary);
      doc.rect(curX, y, rW, barH, 'F');
    }
  }

  // ─── Pending Invoices Aging Table (if Debtor with bills) ───────────────
  y += barH + 14;
  if (aging.isDebtor && aging.pendingBills.length > 0) {
    doc.setFont(font, 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(...COLORS.slate.dark);
    doc.text(`PENDING INVOICES (${aging.pendingBills.length}) — OLDEST FIRST`, marginX, y);

    const billRows = aging.pendingBills.map((b, i) => [
      String(i + 1),
      b.voucherNo,
      b.date,
      formatCurrency(b.amount),
      `${b.daysOld}d`,
      b.category
    ]);

    autoTable(doc, {
      startY: y + 5,
      head: [['#', 'Invoice / Ref', 'Date', 'Pending (Rs.)', 'Age', 'Category']],
      body: billRows,
      theme: 'grid',
      styles: {
        font,
        fontSize: 7.2,
        cellPadding: 3,
        lineColor: [226, 232, 240],
        lineWidth: 0.4,
        textColor: COLORS.slate.dark
      },
      headStyles: {
        fillColor: COLORS.slate.dark,
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.2
      },
      columnStyles: {
        0: { cellWidth: 24, halign: 'center' },
        1: { cellWidth: 165 },
        2: { cellWidth: 74, halign: 'center' },
        3: { cellWidth: 96, halign: 'right', fontStyle: 'bold' },
        4: { cellWidth: 50, halign: 'center', fontStyle: 'bold' },
        5: { cellWidth: 'auto', halign: 'center', fontStyle: 'bold' }
      },
      didParseCell: (data) => {
        if (data.section === 'body') {
          const bill = aging.pendingBills[data.row.index];
          if (!bill) return;
          const pal = COLORS[bill.colorKey];
          if (data.column.index === 5) {
            data.cell.styles.fillColor = pal.primary;
            data.cell.styles.textColor = [255, 255, 255];
          } else if (data.column.index === 4) {
            data.cell.styles.fillColor = pal.soft;
            data.cell.styles.textColor = pal.text;
          }
        }
      },
      didDrawPage: (data) => {
        if (data.pageNumber > 1) drawTopBrandHeader(true);
      },
      margin: { top: 56, left: marginX, right: marginX, bottom: 38 }
    });

    y = (doc.lastAutoTable.finalY || y) + 18;
  }

  // ─── Ledger Account Table ──────────────────────────────────────────────
  if (y + 90 > pageHeight - 40) {
    doc.addPage();
    drawTopBrandHeader(true);
    y = 60;
  }

  doc.setFont(font, 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(...COLORS.slate.dark);
  doc.text(`LEDGER ACCOUNT (${effectiveEntries.length} ENTRIES)`, marginX, y);

  autoTable(doc, {
    startY: y + 5,
    head: [['Date', 'Particulars / Type', 'Vch No.', 'Debit (Dr)', 'Credit (Cr)', 'Balance']],
    body: ledgerRows,
    theme: 'striped',
    styles: {
      font,
      fontSize: 7.4,
      cellPadding: 3.2,
      textColor: COLORS.slate.dark,
      lineColor: [226, 232, 240],
      lineWidth: 0.3
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    headStyles: {
      fillColor: COLORS.slate.dark,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.4
    },
    columnStyles: {
      0: { cellWidth: 64 },
      1: { cellWidth: 146 },
      2: { cellWidth: 74, halign: 'right' },
      3: { cellWidth: 74, halign: 'right' },
      4: { cellWidth: 74, halign: 'right' },
      5: { cellWidth: 'auto', halign: 'right' }
    },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) drawTopBrandHeader(true);
    },
    margin: { top: 56, left: marginX, right: marginX, bottom: 38 }
  });

  // Minimal Authorised Signatory line (NO sloppy paragraphs!)
  const finalY = (doc.lastAutoTable.finalY || y) + 22;
  if (finalY + 26 < pageHeight - 28) {
    doc.setFont(font, 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(...COLORS.slate.dark);
    doc.text('For M/S. SRI BRUNDABANA ENTERPRISES', pageWidth - marginX, finalY, { align: 'right' });
    doc.setFont(font, 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLORS.slate.muted);
    doc.text('Authorised Signatory • Rayagada', pageWidth - marginX, finalY + 10, { align: 'right' });
  }

  // Unified Clean Footer on EVERY Page
  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(...COLORS.slate.border);
    doc.setLineWidth(0.6);
    doc.line(marginX, pageHeight - 28, pageWidth - marginX, pageHeight - 28);

    doc.setFont(font, 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLORS.slate.muted);
    doc.text(`M/S. Sri Brundabana Enterprises • ${partyName}`, marginX, pageHeight - 16);
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - marginX, pageHeight - 16, { align: 'right' });
  }

  if (options.returnBase64) return doc.output('datauristring');
  if (options.returnBlob) return doc.output('blob');

  const safeName = ledger.ledgerName ? ledger.ledgerName.replace(/[^a-zA-Z0-9]/g, '_') : 'Ledger';
  doc.save(`${safeName}_${firstDate}_to_${lastDate}.pdf`);
};
