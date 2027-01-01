/* Cup and Go Owner Report — exact copy of the website-admin design
 * (cup-and-go-menu-clone/admin modal-owner + modal-owner-monthly,
 * screenshot 2026-12-14): white/pinstripe premium (maroon frame removed 2026-12-14),
 * Sale Today / Mada + Visa (Total ATM auto; old ATM-only rows kept), Expenses Water/Lemon/Nana/Others (cashier
 * writes the Others item name, Mohammed 2026-12-19), Extra & Cup Sales
 * More Today/Cup Plastic/Cup Small/Cup Big, Total Expenses (red),
 * Total Cash (gold), Save Daily (green->blue) / PDF (gold) /
 * Monthly (navy). Math is the admin calcOwnerReport exactly:
 *   totalExp = water+lemon+nana+others
 *   intermediateCash = sale-atm-totalExp
 *   totalCash = intermediateCash+more+plastic+cupBig+cupSmall
 * Rows keep the website shape {date,sale,mada,visa,atm,water,lemon,nana,
 * others,othersName,more,
 * plastic,cupBig,cupSmall,totalExp,intermediateCash,totalCash,
 * createdAt,updatedAt,timestamp} stored per date, never deleted.
 * ALL cashiers enter/save daily; PDF + Monthly are Admin-only.
 * Browser + Node (UMD). No network, no secrets. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGOwnerReport = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const FIELDS = ['sale', 'mada', 'visa', 'water', 'lemon', 'nana', 'others', 'more',
    'plastic', 'cupSmall', 'cupBig'];
  const LABELS = { sale: 'Sale Today', mada: 'Mada', visa: 'Visa', atm: 'ATM', water: 'Water',
    lemon: 'Lemon', nana: 'Nana', others: 'Others', more: 'More Today',
    plastic: 'Cup Plastic', cupSmall: 'Cup Small', cupBig: 'Cup Big' };
  /* One language at a time (audit bug 35): mobile passes its lang;
     default English keeps computer/website output unchanged. The
     Copy/WhatsApp text format itself is never translated. */
  const LABELS_AR = { sale: 'مبيعات اليوم', mada: 'مدى', visa: 'فيزا', atm: 'الصراف', water: 'الماء',
    lemon: 'الليمون', nana: 'النعناع', others: 'أخرى', more: 'إضافي اليوم',
    plastic: 'أكواب بلاستيك', cupSmall: 'كوب صغير', cupBig: 'كوب كبير' };
  function langOf(v) { return v === 'ar' ? 'ar' : 'en'; }
  function lt(lang, en, ar) { return lang === 'ar' ? ar : en; }
  const ICONS = {
    water: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
    lemon: '<circle cx="11" cy="13" r="8"/><path d="M11 5c0-2.5 1.5-4 4-4 0 2.5-1.5 4-4 4z"/>',
    nana: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    others: '<path d="M20.59 13.41 11 3H4v7l9.59 9.59a2 2 0 0 0 2.82 0l4.18-4.18a2 2 0 0 0 0-2.83z"/><line x1="7" y1="7" x2="7.01" y2="7"/>',
    more: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    plastic: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8z"/><line x1="12" y1="2" x2="14" y2="8"/>',
    cup: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
    pdf: '<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    whatsapp: '<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.4A8.5 8.5 0 1 1 21 11.5z"/>',
    monthly: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>'
  };
  function icon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true" style="width:15px;height:15px;vertical-align:-2px">' +
      (ICONS[name] || '') + '</svg>';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>\"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const money = n => (Number(n) || 0).toFixed(2);
  function validDate(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ''))) return false;
    const p = String(d).split('-').map(Number);
    const dt = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return dt.getUTCFullYear() === p[0] && dt.getUTCMonth() === p[1] - 1 &&
      dt.getUTCDate() === p[2];
  }
  function todayRiyadh(now) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh',
      year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(now || new Date());
  }
  /* Exact admin calcOwnerReport math. */
  function calc(v) {
    v = v || {};
    const n = k => Number(v[k]) || 0;
    const sale = n('sale'), mada = n('mada'), visa = n('visa'),
      /* New rows: ATM is Mada+Visa auto. Old rows have atm only
         (no split) and keep that exact total — never lost. */
      atm = (mada || visa) ? round2(mada + visa) : n('atm'),
      water = n('water'),
      lemon = n('lemon'), nana = n('nana'), others = n('others'),
      more = n('more'), plastic = n('plastic'), cupBig = n('cupBig'),
      cupSmall = n('cupSmall');
    const othersName = String(v.othersName == null ? '' : v.othersName)
      .replace(/\s+/g, ' ').trim().slice(0, 40);
    const totalExp = round2(water + lemon + nana + others);
    const intermediateCash = round2(sale - atm - totalExp);
    const totalCash = round2(intermediateCash + more + plastic + cupBig + cupSmall);
    return { sale: round2(sale), mada: round2(mada), visa: round2(visa),
      atm: round2(atm), water: round2(water),
      lemon: round2(lemon), nana: round2(nana), others: round2(others),
      othersName, more: round2(more),
      plastic: round2(plastic), cupBig: round2(cupBig),
      cupSmall: round2(cupSmall), totalExp, intermediateCash, totalCash };
  }
  /* Whitelist a row to the website shape; totals always recomputed
     from the figures so a tampered total never sticks. */
  function normalize(row, dateOverride) {
    if (!row || typeof row !== 'object') return null;
    const date = dateOverride || row.date;
    if (!validDate(date)) return null;
    const c = calc(row);
    const out = Object.assign({ date }, c);
    const created = Number(row.createdAt || row.timestamp || 0);
    const updated = Number(row.updatedAt || row.timestamp || 0);
    if (created > 0) out.createdAt = created;
    if (updated > 0) { out.updatedAt = updated; out.timestamp = updated; }
    if (row.savedBy) out.savedBy = String(row.savedBy).slice(0, 60);
    if (row.source) out.source = String(row.source).slice(0, 30);
    return out;
  }
  /* All-zero row = no report (Mohammed 2026-12-17: Dec 17 saved
     itself with no money). Zero rows are never saved, shown,
     synced or printed — an empty day simply has no report. */
  function isZeroRow(row) {
    if (!row || typeof row !== 'object') return true;
    return FIELDS.every(k => !(Number(row[k]) || 0)) && !(Number(row.atm) || 0);
  }
  /* Accept array (POS storage / legacy /ownerReports) or the
     /ownerReportsByDate object map. Sorted, one row per date.
     All-zero rows dropped (see isZeroRow). */
  function rowsOf(input) {
    const map = new Map();
    const list = Array.isArray(input) ? input
      : (input && typeof input === 'object'
        ? Object.keys(input).map(k => {
            const v = input[k];
            return (v && typeof v === 'object')
              ? Object.assign({}, v, { date: k }) : null;
          })
        : []);
    list.forEach(r => {
      const n = normalize(r);
      if (!n || isZeroRow(n)) return;
      const old = map.get(n.date);
      if (!old || Number(n.updatedAt || 0) >= Number(old.updatedAt || 0))
        map.set(n.date, n);
    });
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }
  /* Website import: merge-only, nothing deleted. Missing dates are
     added; a strictly NEWER remote row (updatedAt) replaces a stale
     local copy so a correction entered on the website/mobile shows
     on the computer and vice versa (Mohammed 2026-12-17: Dec 14-16
     on mobile, missing on computer). Equal/older remote never
     overwrites. */
  function mergeImport(existing, remote) {
    const rows = rowsOf(existing);
    const byDate = new Map(rows.map(r => [r.date, r]));
    let added = 0, skipped = 0, updated = 0;
    rowsOf(remote).forEach(r => {
      const old = byDate.get(r.date);
      if (!old) {
        const row = Object.assign({}, r, { source: r.source || 'website' });
        rows.push(row); byDate.set(r.date, row); added++; return;
      }
      if ((Number(r.updatedAt) || 0) > (Number(old.updatedAt) || 0)) {
        const row = Object.assign({}, r,
          { createdAt: old.createdAt || r.createdAt,
            source: r.source || old.source || 'website' });
        rows[rows.indexOf(old)] = row; byDate.set(r.date, row);
        updated++; return;
      }
      skipped++;
    });
    rows.sort((a, b) => a.date.localeCompare(b.date));
    return { rows, added, skipped, updated,
      months: Array.from(new Set(rows.map(r => r.date.slice(0, 7)))).sort() };
  }
  function upsert(rows, row) {
    const n = normalize(row);
    /* Zero never saves and never erases a real saved row. */
    if (!n || isZeroRow(n)) return rowsOf(rows);
    const out = rowsOf(rows).filter(r => r.date !== n.date);
    out.push(n);
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }
  /* Catalog transport: rows ride one JSON string under
     stock.ownerReports (live rules allow any stock child, like
     stock.receive). */
  function pack(rows) { return JSON.stringify(rowsOf(rows)); }
  function unpack(v) {
    try { return rowsOf(typeof v === 'string' ? JSON.parse(v) : v); }
    catch (e) { return []; }
  }
  function monthRows(rows, month) {
    return rowsOf(rows).filter(r => r.date.startsWith(String(month || '')));
  }
  /* Exact admin ownerStepData / ownerMonthClosing. */
  function stepData(r) {
    const n = k => Number(r[k] || 0);
    const expenses = r.totalExp == null ? n('water') + n('lemon') + n('nana') + n('others')
      : n('totalExp');
    const cash = r.intermediateCash == null ? n('sale') - n('atm') - expenses
      : n('intermediateCash');
    const additions = n('more') + n('cupSmall') + n('cupBig') + n('plastic');
    const final = r.totalCash == null ? cash + additions : n('totalCash');
    return { expenses, cash, additions, final };
  }
  /* Mohammed 2026-12-16: monthly daily line = day number only,
     Card + Cash + Total. Cash is the cash-sales portion
     (Total - Card) so Card+Cash=Total exactly; expenses are
     deducted below in CASH IN HAND, not in the daily Cash. */
  function dailyLine(r) {
    const d = stepData(r);
    const total = round2((Number(r.sale) || 0) + d.additions);
    const card = round2(Number(r.atm) || 0);
    const mada = round2(Number(r.mada) || 0), visa = round2(Number(r.visa) || 0);
    return { day: Number(String(r.date).slice(8, 10)) || 0,
      mada, visa, atmOld: (mada || visa) ? 0 : card,
      card, cash: round2(total - card), total };
  }
  function monthClosing(rows) {
    rows = rowsOf(rows);
    const sum = k => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
    const base = sum('sale'), atm = sum('atm');
    const mada = round2(sum('mada')), visa = round2(sum('visa'));
    const atmOld = round2(rows.reduce((a, r) =>
      a + ((Number(r.mada) || 0) || (Number(r.visa) || 0) ? 0 : Number(r.atm) || 0), 0));
    const additions = sum('more') + sum('cupSmall') + sum('cupBig') + sum('plastic');
    const expenses = rows.reduce((a, r) => a + stepData(r).expenses, 0);
    const totalSales = base + additions, cashSales = totalSales - atm;
    const cashAfterExpenses = cashSales - expenses;
    const item = (name, key) => ({ name, total: sum(key),
      days: rows.filter(r => Number(r[key] || 0) !== 0).length });
    const othersByName = new Map();
    rows.forEach(r => {
      const amt = Number(r.others || 0);
      if (!amt) return;
      const name = String(r.othersName || '').trim() || 'Others';
      const cur = othersByName.get(name) || { name, total: 0, days: 0 };
      cur.total = round2(cur.total + amt); cur.days++;
      othersByName.set(name, cur);
    });
    return {
      expenseItems: [item('Water', 'water'), item('Lemon', 'lemon'),
        item('Nana', 'nana')].concat(Array.from(othersByName.values())),
      additionItems: [item('More Today', 'more'), item('Cup Small', 'cupSmall'),
        item('Cup Big', 'cupBig'), item('Cup Plastic', 'plastic')],
      totals: [['Total Mada', mada], ['Total Visa', visa]]
        .concat(atmOld ? [['ATM (old, no split)', atmOld]] : [])
        .concat([['Total expenses', expenses],
        ['Total additional income', additions], ['Total ATM / Card', atm],
        ['CASH IN HAND', cashAfterExpenses]]),
      totalSales, atm, mada, visa, atmOld, cashSales, expenses, cashAfterExpenses,
      netTotal: cashAfterExpenses + atm
    };
  }
  function reportRange(rows) {
    const dates = rowsOf(rows).map(r => r.date).sort();
    const fmt = d => new Intl.DateTimeFormat('en-GB', { day: '2-digit',
      month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(d + 'T12:00:00Z'));
    return dates.length ? fmt(dates[0]) + ' - ' + fmt(dates[dates.length - 1]) : '';
  }
  /* Exact admin generateOwnerReportHTML daily text. */
  function dailyText(row) {
    const d = calc(row || {});
    const fmt = n => (n || 0).toFixed(2);
    return 'Daily Owner report\nDate : ' + ((row && row.date) || todayRiyadh()) +
      ' 🗓️\n----------------------\nSale Today =    ' + fmt(d.sale) +
      ' SAR\n' + ((d.mada || d.visa)
        ? 'Mada =     ' + fmt(d.mada) + ' SAR\nVisa =     ' + fmt(d.visa) +
          ' SAR\nATM 🏧 =     ' + fmt(d.atm)
        : 'ATM 🏧 =     ' + fmt(d.atm)) +
      ' SAR\n----------------------\nWater 💧 =       ' + fmt(d.water) +
      ' SAR\nLemon 🍋 =       ' + fmt(d.lemon) +
      ' SAR\nNana   =       ' + fmt(d.nana) + ' SAR\n' +
      (d.others ? 'Others' + (d.othersName ? ' (' + d.othersName + ')' : '') +
        ' =       ' + fmt(d.others) + ' SAR\n' : '') +
      '----------------------\nCash 💵 =       ' +
      fmt(d.intermediateCash) + ' SAR\n-----------------------\n' +
      'More Today ⭐ =       ' + fmt(d.more) +
      ' SAR\nCup Small ☕ =       ' + fmt(d.cupSmall) +
      ' SAR\nCup Big ☕ =       ' + fmt(d.cupBig) +
      ' SAR\nCup Plastic 🥤 =       ' + fmt(d.plastic) +
      ' SAR\n---------------------------\nTotal Cash 💰 =     ' +
      fmt(d.totalCash) + ' SAR ✅';
  }
  /* Computer small thermal print (64mm safe width) of the daily report. */
  function thermalHTML(row, shopName, lang) {
    lang = langOf(lang);
    const cur = lt(lang, 'SAR', 'ر.س');
    const d = calc(row || {});
    const line = (label, v, bold) =>
      '<div style="display:flex;justify-content:space-between;gap:8px;' +
      'padding:2px 0;font-size:12px;' + (bold ? 'font-weight:900;' : '') +
      '"><span style="min-width:0;">' + esc(label) + '</span><b style="white-space:nowrap;flex:none;">' + money(v) + ' ' + cur + '</b></div>';
    return '<div dir="' + (lang === 'ar' ? 'rtl' : 'ltr') + '" style="width:64mm;max-width:64mm;box-sizing:border-box;padding:0 1.5mm;margin:0 auto;font-family:Arial,Helvetica,' +
      'sans-serif;color:#000;line-height:1.35;">' +
      '<h3 style="text-align:center;margin:0;font-size:17px;font-weight:900;' +
      'letter-spacing:1px;">' + esc(String(shopName || 'CUP AND GO').toUpperCase()) +
      '</h3><div style="text-align:center;font-size:13px;font-weight:900;">' +
      lt(lang, 'Daily Owner Report', 'تقرير المالك اليومي') + '</div><div style="text-align:center;font-size:12px;">' +
      esc((row && row.date) || '') + '</div>' +
      '<hr style="border:0;border-top:3px double #000;margin:6px 0;">' +
      line(lt(lang, 'Sale Today', 'مبيعات اليوم'), d.sale) +
      ((d.mada || d.visa)
        ? line(lt(lang, 'Mada', 'مدى'), d.mada) + line(lt(lang, 'Visa', 'فيزا'), d.visa) +
          line(lt(lang, 'Total ATM', 'إجمالي الصراف'), d.atm, true)
        : line(lt(lang, 'ATM', 'الصراف'), d.atm)) +
      '<hr style="border:0;border-top:1px dashed #000;margin:4px 0;">' +
      line(lt(lang, 'Water', 'الماء'), d.water) + line(lt(lang, 'Lemon', 'الليمون'), d.lemon) + line(lt(lang, 'Nana', 'النعناع'), d.nana) +
      (d.others ? line(lt(lang, 'Others', 'أخرى') + (d.othersName ? ' (' + d.othersName + ')' : ''), d.others) : '') +
      line(lt(lang, 'Total Expenses', 'إجمالي المصروفات'), d.totalExp, true) +
      line(lt(lang, 'Cash', 'النقد'), d.intermediateCash, true) +
      '<hr style="border:0;border-top:1px dashed #000;margin:4px 0;">' +
      line(lt(lang, 'More Today', 'إضافي اليوم'), d.more) + line(lt(lang, 'Cup Small', 'كوب صغير'), d.cupSmall) +
      line(lt(lang, 'Cup Big', 'كوب كبير'), d.cupBig) + line(lt(lang, 'Cup Plastic', 'أكواب بلاستيك'), d.plastic) +
      '<div style="display:flex;justify-content:space-between;gap:6px;font-size:14px;' +
      'font-weight:900;border:2px solid #000;outline:1px solid #000;' +
      'outline-offset:2px;padding:5px 7px;margin:8px 2px;">' +
      '<span style="min-width:0;">' + lt(lang, 'Total Cash', 'إجمالي النقد') + '</span><span style="white-space:nowrap;flex:none;">' + money(d.totalCash) + ' ' + cur + '</span></div></div>';
  }
  function thermalMonthlyHTML(rows, month, shopName, lang) {
    lang = langOf(lang);
    const cur = lt(lang, 'SAR', 'ر.س');
    const trItem = name => lang === 'ar'
      ? (Object.keys(LABELS).reduce((a, k) =>
          LABELS[k] === name ? LABELS_AR[k] : a, name)) : name;
    const trTotal = name => lt(lang, name, ({
      'Total expenses': 'إجمالي المصروفات',
      'Total additional income': 'إجمالي الدخل الإضافي',
      'Total Mada': 'إجمالي مدى', 'Total Visa': 'إجمالي فيزا',
      'ATM (old, no split)': 'الصراف (قديم، بدون تقسيم)',
      'Total ATM / Card': 'إجمالي الصراف / البطاقة',
      'CASH IN HAND': 'النقد في اليد',
      'Total shop sales': 'إجمالي مبيعات المحل' })[name] || name);
    rows = monthRows(rows, month);
    const c = monthClosing(rows);
    const line = (label, v, bold) =>
      '<div style="display:flex;justify-content:space-between;gap:6px;' +
      'padding:2px 0;font-size:11.5px;' + (bold ? 'font-weight:900;' : '') +
      '"><span style="min-width:0;">' + esc(label) + '</span>' +
      '<b style="white-space:nowrap;flex:none;">' + money(v) + ' ' + cur + '</b></div>';
    return '<div dir="' + (lang === 'ar' ? 'rtl' : 'ltr') + '" style="width:64mm;max-width:64mm;box-sizing:border-box;padding:0 1.5mm;margin:0 auto;font-family:Arial,Helvetica,' +
      'sans-serif;color:#000;line-height:1.35;">' +
      '<h3 style="text-align:center;margin:0;font-size:17px;font-weight:900;' +
      'letter-spacing:1px;">' + esc(String(shopName || 'CUP AND GO').toUpperCase()) +
      '</h3><div style="text-align:center;font-size:13px;font-weight:900;">' +
      lt(lang, 'Monthly Owner Report', 'تقرير المالك الشهري') + '</div><div style="text-align:center;font-size:12px;">' +
      esc(month) + ' · ' + rows.length + lt(lang, ' saved days', ' يوم محفوظ') + '<br>' +
      esc(reportRange(rows)) + '</div>' +
      '<hr style="border:0;border-top:3px double #000;margin:6px 0;">' +
      '<div style="display:grid;grid-template-columns:7mm 1fr 1fr 1fr 1fr;gap:1mm;font-size:10.5px;font-weight:900;padding:2px 0;border-bottom:1px solid #000;"><span>' + lt(lang, 'Day', 'اليوم') + '</span><span style="text-align:right;">' + lt(lang, 'Mada', 'مدى') + '</span><span style="text-align:right;">' + lt(lang, 'Visa', 'فيزا') + '</span><span style="text-align:right;">' + lt(lang, 'Cash', 'نقد') + '</span><span style="text-align:right;">' + lt(lang, 'Total', 'الإجمالي') + '</span></div>' +
      rows.map(r => { const d = dailyLine(r);
        return '<div style="display:grid;grid-template-columns:7mm 1fr 1fr 1fr 1fr;gap:1mm;font-size:10.5px;padding:2px 0;border-bottom:1px dotted #999;"><span>' + d.day + '</span><span style="text-align:right;">' + money(d.mada) + '</span><span style="text-align:right;">' + money(d.visa) + '</span><span style="text-align:right;">' + money(d.cash) + '</span><span style="text-align:right;font-weight:900;">' + money(d.total) + '</span></div>' +
          (d.atmOld ? '<div style="font-size:10px;padding:1px 0 2px 8mm;">ATM (old, no split) ' + money(d.atmOld) + '</div>' : ''); }).join('') +
      '<div style="font-size:12px;font-weight:900;margin:7px 0 2px;">Expenses for the month</div>' +
      c.expenseItems.map(i => line(i.name + ' (' + i.days + ' days)', i.total)).join('') +
      '<div style="font-size:12px;font-weight:900;margin:7px 0 2px;">Additional income</div>' +
      c.additionItems.map(i => line(i.name + ' (' + i.days + ' days)', i.total)).join('') +
      '<hr style="border:0;border-top:1px dashed #000;margin:4px 0;">' +
      c.totals.map(t => line(trTotal(t[0]), t[1], t[0] === 'CASH IN HAND')).join('') +
      line(trTotal('Total shop sales'), c.totalSales, true) +
      '<div style="display:flex;justify-content:space-between;gap:6px;font-size:13px;' +
      'font-weight:900;border:2px solid #000;outline:1px solid #000;' +
      'outline-offset:1px;padding:5px 6px;margin:8px 1px;">' +
      '<span style="min-width:0;">' + lt(lang, 'TOTAL AFTER EXPENSES', 'الإجمالي بعد المصروفات') + '</span>' +
      '<span style="white-space:nowrap;flex:none;">' + money(c.netTotal) +
      ' ' + cur + '</span></div></div>';
  }

  function monthlyText(rows, month) {
    const list = monthRows(rows, month);
    const c = monthClosing(list);
    const gross = list.reduce((a, r) => a + (Number(r.sale) || 0), 0);
    const extra = list.reduce((a, r) => a + (Number(r.more) || 0), 0);
    const finalCash = list.reduce((a, r) =>
      a + stepData(r).final, 0);
    const f = n => (Math.round((n || 0) * 100) / 100).toFixed(2);
    /* Exact old-admin sendMonthlyOwnerWhatsApp format/emoji. */
    return '*☕ Cup And Go*\n📊 *Monthly Owner Report*\n📅 Month: ' + month +
      '\n━━━━━━━━━━━━━━━━━━\n💰 Gross Sale: ' + f(gross) + ' SR' +
      ((c.mada || c.visa)
        ? '\n💳 Total Mada: ' + f(c.mada) + ' SR\n💳 Total Visa: ' +
          f(c.visa) + ' SR' +
          (c.atmOld ? '\n💳 ATM (old, no split): ' + f(c.atmOld) + ' SR' : '')
        : '') +
      '\n💳 Total ATM: ' + f(c.atm) + ' SR\n━━━━━━━━━━━━━━━━━━' +
      '\n📉 Total Expenses: ' + f(c.expenses) + ' SR' +
      '\n📈 Extra Sales: ' + f(extra) + ' SR\n━━━━━━━━━━━━━━━━━━' +
      '\n💵 *Final Cash: ' + f(finalCash) + ' SR* ✅' +
      '\n_(Based on ' + list.length + ' daily reports)_';
  }
  /* ---- exact website-admin form (modal-owner) ---- */
  function formHTML(prefix, admin, opts) {
    const adminPdf = !!(opts && opts.adminPdf);
    /* Mobile (Mohammed 2026-12-17): only Save / Copy / Download
       PDF buttons — no WhatsApp, no Monthly. Computer unchanged. */
    const mobile = !!(opts && opts.mobile);
    /* Admin-clear layout (Mohammed 2027-01-02): Admin only —
       Daily and Monthly are clearly separate. Cashier form
       (adminClear unset) keeps the old layout exactly. */
    const adminClear = !!(admin && opts && opts.adminClear);
    const lang = langOf(opts && opts.lang);
    const labels = lang === 'ar' ? LABELS_AR : LABELS;
    const field = (key, iconName) =>
      '<div style="flex:1;min-width:0;margin-bottom:7px;">' +
      '<label style="font-size:12px;font-weight:800;color:#7a1226;' +
      'margin-bottom:3px;display:block;text-transform:none;letter-spacing:normal;">' +
      (iconName ? icon(iconName) + ' ' : '') + labels[key] + '</label>' +
      '<input type="number" inputmode="decimal" step="0.01" id="' + prefix +
      '-' + key + '" data-owner-field="' + key + '"' +
      (admin ? ' readonly aria-readonly="true"' : '') + ' style="width:100%;' +
      'box-sizing:border-box;border:1px solid #e8d3d8;' +
      'background:#fff;color:#2b1218;border-radius:11px;' +
      'padding:8px 10px;font-weight:600;font-size:14px;color-scheme:light;"></div>';
    const row = (a, b) => '<div style="display:flex;gap:7px;">' + a + b + '</div>';
    const head = t => '<h4 style="color:#7a1226;font-size:12px;' +
      'margin:5px 0 4px;">' + t + '</h4>';
    const btn = (id, label, iconName, style) =>
      '<button type="button" id="' + prefix + id + '" style="flex:1;' +
      'font-size:12px;padding:9px 6px;border:none;border-radius:11px;' +
      'font-weight:900;cursor:pointer;min-height:40px;' + style + '">' +
      icon(iconName) + '  ' + label + '</button>';
    return '<div class="cng-owner-report" dir="ltr" style="background:repeating-linear-gradient(90deg,#fff 0 22px,#fdf6f7 22px 23px);' +
      'border:1px solid rgba(122,18,38,.14);border-radius:18px;padding:12px 12px 11px;' +
      'color:#2b1218;max-width:460px;margin:0 auto;box-sizing:border-box;' +
      'box-shadow:0 8px 22px rgba(58,13,21,.08);">' +
      '<h3 style="color:#7a1226;font-size:15px;font-weight:900;margin:0 0 8px;">' +
      (adminClear
        ? lt(lang, 'Owner Report — Daily', 'تقرير المالك — اليومي')
        : lt(lang, 'Owner Report', 'تقرير المالك')) + '</h3>' +
      (adminClear
        ? '<p style="font-size:12px;color:#8a6a72;margin:0 0 8px;">' +
          lt(lang, 'One day only. Pick the date below. For the whole month, tap Monthly.',
             'يوم واحد فقط. اختر التاريخ بالأسفل. للشهر كاملاً اضغط الشهري.') +
          '</p>'
        : '') +
      '<div style="margin-bottom:7px;"><label style="font-size:12px;' +
      'font-weight:800;color:#7a1226;margin-bottom:3px;display:block;text-transform:none;letter-spacing:normal;">' + (adminClear ? lt(lang, 'Daily date', 'تاريخ اليوم') : lt(lang, 'Date', 'التاريخ')) + '</label>' +
      '<input type="date" id="' + prefix + '-date" style="width:100%;' +
      'box-sizing:border-box;border:1px solid #e8d3d8;' +
      'background:#fff;color:#2b1218;border-radius:11px;' +
      'padding:8px 10px;font-weight:600;font-size:14px;color-scheme:light;"></div>' +
      '<div id="' + prefix + '-note" role="status" style="font-size:13px;' +
      'color:#7a5a62;margin:-2px 0 7px;line-height:1.3;font-size:12px;"></div>' +
      (admin
        ? '<div style="background:#fff;padding:4px 11px;border-radius:11px;' +
          'border:1px solid #f0dde2;">' +
          [[labels.sale, 'sum-sale'], [labels.mada, 'sum-mada'],
           [labels.visa, 'sum-visa'],
           [lt(lang, 'Total ATM', 'إجمالي الصراف'), 'sum-atm'],
           [lt(lang, 'Extra &amp; Cup Sales', 'الإضافي ومبيعات الأكواب'),
            'sum-extra']].map(function (r) {
            return '<div style="display:flex;justify-content:space-between;' +
              'font-size:13px;padding:7px 0;border-bottom:1px dashed #e8ccd3;">' +
              '<span>' + r[0] + '</span><b id="' + prefix + '-' + r[1] +
              '">0.00</b></div>';
          }).join('') +
          '<div id="' + prefix + '-sum-others-row" style="display:none;' +
          'justify-content:space-between;font-size:13px;padding:7px 0;' +
          'border-bottom:1px dashed #e8ccd3;"><span id="' + prefix +
          '-sum-others-label">' + labels.others + '</span><b id="' + prefix +
          '-sum-others">0.00</b></div></div>'
        : field('sale') + row(field('mada'), field('visa')) +
          '<div style="display:flex;justify-content:space-between;gap:6px;' +
          'background:#fff7e0;border:1px solid #ecd28a;border-radius:11px;' +
          'padding:8px 11px;margin-bottom:7px;font-size:13px;font-weight:900;' +
          'color:#7a5a00;"><span>' +
          lt(lang, 'Total ATM (auto)', 'إجمالي الصراف (تلقائي)') +
          '</span><b id="' + prefix + '-sum-atm">0.00</b></div>' +
          head(lt(lang, 'Expenses', 'المصروفات')) +
          row(field('water', 'water'), field('lemon', 'lemon')) +
          row(field('nana', 'nana'), field('others', 'others')) +
          '<div style="margin-bottom:7px;"><label style="font-size:12px;' +
          'font-weight:800;color:#7a1226;margin-bottom:3px;display:block;' +
          'text-transform:none;letter-spacing:normal;">' +
          lt(lang, 'Others item name', 'اسم بند أخرى') + '</label>' +
          '<input type="text" maxlength="40" id="' + prefix +
          '-othersName" data-owner-others-name="1" placeholder="' +
          lt(lang, 'Write what you bought', 'اكتب ما اشتريته') +
          '" style="width:100%;box-sizing:border-box;border:1px solid #e8d3d8;' +
          'background:#fff;color:#2b1218;border-radius:11px;' +
          'padding:8px 10px;font-weight:600;font-size:14px;color-scheme:light;"></div>' +
          head(lt(lang, 'Extra &amp; Cup Sales', 'الإضافي ومبيعات الأكواب')) +
          row(field('more', 'more'), field('plastic', 'plastic')) +
          row(field('cupSmall', 'cup'), field('cupBig', 'cup'))) +
      '<div style="background:#fdf3f5;padding:9px 11px;' +
      'border-radius:11px;border:1px solid #f0dde2;margin-top:2px;">' +
      '<div style="display:flex;justify-content:space-between;font-size:12px;' +
      'border-bottom:1px dashed #e8ccd3;padding-bottom:5px;' +
      'color:#FF3B30;"><span>' + lt(lang, 'Total Expenses:', 'إجمالي المصروفات:') + '</span><b id="' + prefix +
      '-exp-total">0.00</b></div>' +
      '<div style="display:flex;justify-content:space-between;gap:6px;font-size:14px;' +
      'color:#7a1226;margin-top:6px;font-weight:900;"><span>' + lt(lang, 'Total Cash:', 'إجمالي النقد:') + '</span>' +
      '<b id="' + prefix + '-total-cash">0.00</b></div></div>' +
      '<h4 style="color:#7a1226;font-size:12px;margin:10px 0 4px;">' +
      (adminClear
        ? lt(lang, 'Saved daily reports — tap a day', 'التقارير اليومية المحفوظة — اضغط يوماً')
        : lt(lang, 'Daily Reports', 'التقارير اليومية')) +
      '</h4><div id="' + prefix + '-daily-list" ' +
      'style="max-height:220px;overflow:auto;"></div>' +
      (mobile
        ? '<div style="display:flex;gap:7px;margin-top:9px;">' +
          (admin ? '' : btn('Save', lt(lang, 'Save', 'حفظ'), 'save',
            'background:linear-gradient(135deg,#00E676,#00B0FF);color:#000;')) +
          btn('Copy', lt(lang, 'Copy', 'نسخ'), 'copy',
            'background:#fff;color:#7a1226;border:1px solid #e8d3d8;') +
          btn('Pdf', lt(lang, 'Download PDF', 'تنزيل PDF'), 'pdf',
            'background:#7a1226;color:#fff;') +
          (adminClear
            ? btn('Monthly', lt(lang, 'Monthly', 'الشهري'), 'monthly',
                'background:rgba(0,132,255,0.2);color:#0A84FF;')
            : '') + '</div>'
        : admin ? '<div style="display:flex;gap:7px;margin-top:9px;">' +
          (adminPdf ? btn('Pdf', lt(lang, 'Save / Download PDF', 'حفظ / تنزيل PDF'), 'pdf',
            'background:#7a1226;color:#fff;') : '') +
          btn('Monthly', lt(lang, 'Monthly', 'الشهري'), 'monthly',
            'background:rgba(0,132,255,0.2);color:#0A84FF;') + '</div>'
        : '<div style="display:flex;gap:7px;margin-top:9px;">' +
          btn('Save', lt(lang, 'Save Daily', 'حفظ اليومي'), 'save',
            'background:linear-gradient(135deg,#00E676,#00B0FF);color:#000;') +
          btn('Copy', lt(lang, 'Copy', 'نسخ'), 'copy',
            'background:#fff;color:#7a1226;border:1px solid #e8d3d8;') +
          btn('WhatsApp', 'WhatsApp', 'whatsapp',
            'background:#25D366;color:#062b16;') + '</div>' +
          '<div style="display:flex;gap:7px;margin-top:7px;">' +
          btn('Pdf', lt(lang, 'Download PDF', 'تنزيل PDF'), 'pdf',
            'background:#7a1226;color:#fff;') +
          btn('Monthly', lt(lang, 'Monthly', 'الشهري'), 'monthly',
            'background:rgba(0,132,255,0.2);color:#0A84FF;') + '</div>') +
      (mobile ? '<p style="font-size:11px;color:#8a6a72;margin:10px 2px 0;">' +
        (admin
          ? lt(lang, 'View only — cashiers enter and save the daily report.', 'عرض فقط — الكاشير يدخل ويحفظ التقرير اليومي.')
          : lt(lang, 'Save syncs everywhere. Copy to send on WhatsApp, or Download PDF.', 'الحفظ يزامن في كل مكان. انسخ للإرسال عبر واتساب، أو نزّل PDF.')) + '</p>'
      : admin ? '<p style="font-size:11px;color:#8a6a72;margin:10px 2px 0;">' +
        (adminPdf ? lt(lang, 'View + Save / Download PDF — cashiers enter the daily report.', 'عرض + حفظ / تنزيل PDF — الكاشير يدخل التقرير اليومي.') + '</p>' : lt(lang, 'View only — cashiers enter and save the daily report.', 'عرض فقط — الكاشير يدخل ويحفظ التقرير اليومي.') + '</p>') :
        '<p style="font-size:11px;color:#8a6a72;margin:10px 2px 0;">' +
        lt(lang, 'Calculate, Save Daily, view daily / monthly, Copy, WhatsApp or PDF.', 'احسب، احفظ اليومي، اعرض اليومي / الشهري، انسخ، واتساب أو PDF.') + '</p>') +
      '</div>';
  }
  function dailyListHTML(rows, selected, lang) {
    lang = langOf(lang);
    rows = rowsOf(rows).slice().sort((a, b) => b.date.localeCompare(a.date));
    if (!rows.length)
      return '<p style="font-size:12px;color:#8a6a72;margin:4px 0;">' +
        lt(lang, 'No saved daily reports yet.',
          'لا تقارير يومية محفوظة بعد.') + '</p>';
    return rows.map(r => {
      const d = stepData(r);
      return '<button type="button" data-owner-list-day="' + esc(r.date) +
        '" style="display:flex;width:100%;justify-content:space-between;' +
        'gap:8px;padding:8px 10px;margin-top:5px;border-radius:11px;' +
        'border:1px solid ' + (r.date === selected ? '#7a1226' : '#e8d3d8') +
        ';background:' + (r.date === selected ? '#fdf3f5' : '#fff') +
        ';color:#2b1218;font:inherit;font-size:12px;cursor:pointer;' +
        'box-sizing:border-box;text-align:left;"><span>' + esc(r.date) +
        '</span><span>' + lt(lang, 'Sale', 'المبيعات') + ' <b>' +
        money(r.sale) + '</b> · ' + lt(lang, 'Cash', 'النقد') + ' <b>' +
        money(d.final) + ' ' + lt(lang, 'SAR', 'ر.س') +
        '</b></span></button>';
    }).join('');
  }
  /* Monthly view — admin modal-owner-monthly + ownerMonthClosingHTML. */
  function monthlyHTML(rows, month, lang, opts) {
    /* Admin-clear (Mohammed 2027-01-02): full date on every day
       row and the Card/ATM money always shown — old days have no
       Mada/Visa split, so Mada 0.00 / Visa 0.00 hid the card
       money and Cash + Total never added up on screen. Cashier
       callers pass no opts and keep the old layout exactly. */
    const clear = !!(opts && opts.adminClear);
    lang = langOf(lang);
    rows = monthRows(rows, month);
    if (!rows.length)
      return '<p style="font-size:13px;">' +
        lt(lang, 'No saved reports for ', 'لا تقارير محفوظة لـ ') +
        esc(month) + lt(lang,
          '. Reports are never deleted — if you expected some here, check ' +
          'the month above and your connection, then reopen this view.',
          '. التقارير لا تُحذف أبداً — تحقق من الشهر أعلاه ومن الاتصال، ثم أعد فتح هذا العرض.') +
        '</p>';
    const c = monthClosing(rows);
    const table = (head, body) =>
      '<table style="width:100%;border-collapse:collapse;table-layout:fixed;' +
      'font-size:11px;"><thead><tr>' + head.map(h =>
        '<th style="padding:5px 4px;border-bottom:1px solid #e3d5da;' +
        'text-align:' + (h === head[0] ? 'left' : 'right') + ';color:#7a5a00;' +
        'overflow-wrap:anywhere;">' +
        esc(h) + '</th>').join('') + '</tr></thead><tbody>' + body +
      '</tbody></table>';
    const itemRows = items => items.map(i =>
      '<tr><td style="padding:5px 4px;border-bottom:1px solid #eee;">' +
      esc(lang === 'ar' ? (Object.keys(LABELS).reduce((a, k) =>
        LABELS[k] === i.name ? LABELS_AR[k] : a, i.name)) : i.name) +
      '</td><td style="padding:5px 4px;border-bottom:1px solid ' +
      '#eee;text-align:right;">' + i.days + '</td><td style="padding:5px 4px;' +
      'border-bottom:1px solid #eee;text-align:right;">' + money(i.total) +
      '</td></tr>').join('');
    const h3 = t => '<h3 style="margin:11px 0 5px;color:#512635;font-size:14px;">' +
      t + '</h3>';
    const dayRows = rows.map(r =>
      '<button type="button" data-owner-day="' + esc(r.date) + '" style="' +
      'display:flex;width:100%;justify-content:space-between;align-items:center;' +
      'gap:8px;padding:7px 9px;margin-top:5px;border-radius:12px;' +
      'border:1px solid #e3d5da;background:#fff;color:#24313d;font:inherit;' +
      'text-align:left;cursor:pointer;box-sizing:border-box;"><span>' +
      (clear ? esc(r.date) : dailyLine(r).day) + '</span><span>' +
      (clear
        ? lt(lang, 'Card / ATM', 'بطاقة / صراف') + ' <b>' +
          money(dailyLine(r).card) + '</b> · ' +
          lt(lang, 'Cash', 'نقد') + ' <b>' + money(dailyLine(r).cash) +
          '</b> · ' + lt(lang, 'Total:', 'الإجمالي:') +
          ' <b>' + money(dailyLine(r).total) + ' ' +
          lt(lang, 'SAR', 'ر.س') + '</b>'
        : lt(lang, 'Mada', 'مدى') +
          ' <b>' + money(dailyLine(r).mada) + '</b> · ' +
          lt(lang, 'Visa', 'فيزا') + ' <b>' + money(dailyLine(r).visa) +
          '</b> · ' +
          lt(lang, 'Cash', 'نقد') + ' <b>' + money(dailyLine(r).cash) +
          '</b> · ' + lt(lang, 'Total:', 'الإجمالي:') +
          ' <b>' + money(dailyLine(r).total) + ' ' +
          lt(lang, 'SAR', 'ر.س') + '</b>') +
      '</span><span style="color:#B89730">›</span></button>').join('');
    return '<div dir="ltr" style="color:#24313d;font-size:12px;line-height:1.6;">' +
      '<p style="margin:0;color:#65727c;">' + rows.length +
      lt(lang, ' saved day(s) · ', ' يوم محفوظ · ') +
      esc(reportRange(rows)) + lt(lang, ' · Currency: SAR', ' · العملة: ر.س') +
      '</p>' + h3(lt(lang, 'Daily statement', 'البيان اليومي')) +
      table(clear
        ? (lang === 'ar'
          ? ['التاريخ', 'بطاقة / صراف', 'نقد', 'الإجمالي']
          : ['Date', 'Card / ATM', 'Cash', 'Total'])
        : (lang === 'ar'
          ? ['اليوم', 'مدى', 'فيزا', 'نقد', 'الإجمالي']
          : ['Day', 'Mada', 'Visa', 'Cash', 'Total']),
        rows.map(r => { const d = dailyLine(r);
          return '<tr>' + (clear
            ? [r.date, money(d.card), money(d.cash), money(d.total)]
            : [d.day, money(d.mada), money(d.visa), money(d.cash), money(d.total)])
            .map((v, i) => '<td style="padding:4px 4px;border-bottom:1px ' +
              'solid #eee;text-align:' + (i ? 'right' : 'left') + ';">' +
              esc(v) + '</td>').join('') + '</tr>'; }).join('')) +
      h3(lt(lang, 'Monthly expenses', 'مصروفات الشهر')) +
      table(lang === 'ar' ? ['البند', 'أيام الإدخال', 'المبلغ (ر.س)'] : ['Item', 'Entry days', 'Amount (SAR)'], itemRows(c.expenseItems)) +
      h3(lt(lang, 'Additional income', 'الدخل الإضافي')) +
      table(lang === 'ar' ? ['البند', 'أيام الإدخال', 'المبلغ (ر.س)'] : ['Item', 'Entry days', 'Amount (SAR)'], itemRows(c.additionItems)) +
      h3(lt(lang, 'Monthly totals', 'إجماليات الشهر')) +
      table(lang === 'ar' ? ['الوصف', 'المبلغ (ر.س)'] : ['Description', 'Amount (SAR)'],
        c.totals.concat([['Total shop sales', c.totalSales]])
        .map(t => [lt(lang, t[0], ({
          'Total expenses': 'إجمالي المصروفات',
          'Total additional income': 'إجمالي الدخل الإضافي',
          'Total Mada': 'إجمالي مدى', 'Total Visa': 'إجمالي فيزا',
          'ATM (old, no split)': 'الصراف (قديم، بدون تقسيم)',
          'Total ATM / Card': 'إجمالي الصراف / البطاقة',
          'CASH IN HAND': 'النقد في اليد',
          'Total shop sales': 'إجمالي مبيعات المحل'
        })[t[0]] || t[0]), t[1]]).map(t =>
          '<tr><td style="padding:5px 4px;border-bottom:1px solid #eee;">' +
          esc(t[0]) + '</td><td style="padding:5px 4px;border-bottom:1px ' +
          'solid #eee;text-align:right;"><b>' + money(t[1]) +
          '</b></td></tr>').join('')) +
      '<div style="background:#f0e9ec;color:#24313d;padding:12px;' +
      'margin-top:12px;display:flex;gap:8px;justify-content:space-between;' +
      'flex-wrap:wrap;border-left:4px solid #512635;"><b>' +
      lt(lang, 'TOTAL AFTER EXPENSES', 'الإجمالي بعد المصروفات') +
      '</b><b>' + money(c.netTotal) + ' ' + lt(lang, 'SAR', 'ر.س') +
      '</b></div>' +
      h3(lt(lang, 'Saved days — tap a day to open its report',
        'الأيام المحفوظة — اضغط يوماً لفتح تقريره')) + dayRows +
      '<p style="font-size:10px;color:#65727c;">' +
      lt(lang, 'Reports are never deleted; pick any month above to view it.',
        'التقارير لا تُحذف أبداً؛ اختر أي شهر أعلاه لعرضه.') +
      '</p></div>';
  }

  /* ---- PDFs (canvas -> JPEG pages -> minimal PDF, stock pattern) ---- */
  function pdfLabel(value, fallback) {
    const ascii = String(value == null ? '' : value)
      .replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, '').trim();
    return ascii || fallback || '-';
  }
  function pdfFromJpegs(images, W, H, mediaW, mediaH) {
    const b64 = s => { const bin = atob(s), o = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; };
    const enc = new TextEncoder(), chunks = [], offsets = [];
    let pos = 0;
    const push = d => { const b = typeof d === 'string' ? enc.encode(d) : d;
      chunks.push(b); pos += b.length; };
    const obj = (n, body) => { offsets[n] = pos;
      push(n + ' 0 obj\n'); push(body); push('\nendobj\n'); };
    push('%PDF-1.4\n');
    const pageObjs = images.map((_, i) => 3 + i * 3);
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [' + pageObjs.map(n => n + ' 0 R').join(' ') +
      '] /Count ' + images.length + ' >>');
    images.forEach((img, i) => {
      const base = 3 + i * 3, bytes = b64(img);
      obj(base, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + mediaW +
        ' ' + mediaH + '] /Resources << /XObject << /Im0 ' + (base + 2) +
        ' 0 R >> >> /Contents ' + (base + 1) + ' 0 R >>');
      const content = 'q ' + mediaW + ' 0 0 ' + mediaH + ' 0 0 cm /Im0 Do Q';
      obj(base + 1, '<< /Length ' + content.length + ' >>\nstream\n' +
        content + '\nendstream');
      offsets[base + 2] = pos;
      push((base + 2) + ' 0 obj\n<< /Type /XObject /Subtype /Image ' +
        '/Width ' + W + ' /Height ' + H + ' /ColorSpace /DeviceRGB ' +
        '/BitsPerComponent 8 /Filter /DCTDecode /Length ' + bytes.length +
        ' >>\nstream\n');
      push(bytes); push('\nendstream\nendobj\n');
    });
    const xref = pos, count = 3 + images.length * 3;
    push('xref\n0 ' + count + '\n0000000000 65535 f \n');
    for (let n = 1; n < count; n++)
      push(String(offsets[n] || 0).padStart(10, '0') + ' 00000 n \n');
    push('trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' +
      xref + '\n%%EOF');
    const out = new Uint8Array(chunks.reduce((a, b) => a + b.length, 0));
    let at = 0;
    chunks.forEach(b => { out.set(b, at); at += b.length; });
    return out;
  }
  /* A4 portrait, admin buildOwnerMonthlyPDF design (brand #512635):
     daily statement one line per date + monthly summary. Daily mode
     draws the same document for a single date. Browser only. */
  function pdfBytes(rows, period, monthly, shopName, doc, lang) {
    lang = langOf(lang);
    const ar = lang === 'ar';
    const cur = ar ? 'ر.س' : 'SAR';
    doc = doc || (typeof document !== 'undefined' ? document : null);
    if (!doc) throw new Error('canvas-unavailable');
    rows = rowsOf(rows);
    if (!rows.length) throw new Error('No saved reports for this month');
    const pageW = 210, pageH = 297, S = 6, margin = 14;
    const brand = '#512635', ink = '#000000', muted = '#414141';
    const label = pdfLabel(shopName, 'Cup And Go');
    const pages = [];
    let canvas = null, x = null, y = 0;
    function text(t, tx, ty, size, bold, align, color) {
      x.font = (bold ? '700 ' : '400 ') + ((size || 10) * S * 0.36) +
        (ar ? 'px Tahoma,"Segoe UI",Arial,sans-serif'
            : 'px Helvetica,Arial,sans-serif');
      x.fillStyle = color || ink; x.textAlign = align || 'left';
      x.textBaseline = 'alphabetic';
      x.fillText(String(t), tx * S, ty * S);
    }
    function header(section) {
      canvas = doc.createElement('canvas');
      canvas.width = pageW * S; canvas.height = pageH * S;
      x = canvas.getContext('2d');
      x.fillStyle = '#ffffff'; x.fillRect(0, 0, canvas.width, canvas.height);
      text(label, ar ? 196 : margin, 20, 20, true, ar ? 'right' : 'left', brand);
      text(ar ? (monthly ? 'تقرير المالك الشهري' : 'تقرير المالك اليومي')
              : (monthly ? 'MONTHLY' : 'DAILY') + ' OWNER REPORT',
        ar ? 196 : margin, 27, 10, true, ar ? 'right' : 'left');
      text(period, ar ? margin : 196, 21, 12, true, ar ? 'left' : 'right');
      text(monthly ? (ar && rows.length
              ? rows[0].date + ' - ' + rows[rows.length - 1].date
              : reportRange(rows))
            : lt(lang, 'Daily statement', 'البيان اليومي'),
        ar ? 196 : margin, 32, 8, false, ar ? 'right' : 'left');
      x.strokeStyle = brand; x.lineWidth = 0.7 * S;
      x.beginPath(); x.moveTo(margin * S, 36 * S); x.lineTo(196 * S, 36 * S);
      x.stroke();
      text(section, ar ? 196 : margin, 42, 11, true, ar ? 'right' : 'left');
      text(lt(lang, 'All amounts in SAR', 'جميع المبالغ بالريال'),
        ar ? margin : 196, 42, 8, false, ar ? 'left' : 'right');
      pages.push(canvas);
    }
    header(monthly
      ? lt(lang, 'Daily statement - one line per date', 'البيان اليومي - سطر لكل يوم')
      : lt(lang, 'Daily statement', 'البيان اليومي'));
    const columns = monthly ? [14, 30, 68, 106, 144, 196]
      : [14, 40, 64, 88, 112, 140, 168, 196];
    const names = monthly
      ? (ar ? ['اليوم', 'مدى', 'فيزا', 'نقد', 'الإجمالي']
            : ['Day', 'Mada', 'Visa', 'Cash', 'Total'])
      : (ar ? ['التاريخ', 'المبيعات', 'مدى', 'فيزا', 'الصراف', 'المصروفات', 'الإضافي', 'إجمالي النقد']
            : ['Date', 'Sale', 'Mada', 'Visa', 'ATM', 'Expenses', 'Additions', 'Final Cash']);
    /* Arabic: mirror columns so the first column sits at the right. */
    const colAnchor = i => ar
      ? (i ? [210 - columns[i + 1] + 2, 'left'] : [194, 'right'])
      : (i ? [columns[i + 1] - 2, 'right'] : [16, 'left']);
    function tableHead(ty) {
      x.fillStyle = '#f0e9ec';
      x.fillRect(margin * S, (ty - 5) * S, 182 * S, 8 * S);
      names.forEach((name, i) => { const a = colAnchor(i);
        text(name, a[0], ty, 8, true, a[1]); });
    }
    let tableY = 54; tableHead(tableY); tableY += 9;
    rows.forEach(r => {
      if (tableY > 270) {
        header(lt(lang, 'Daily statement - continued', 'البيان اليومي - تابع')); tableY = 54;
        tableHead(tableY); tableY += 9;
      }
      const d = stepData(r), dl = dailyLine(r);
      (monthly ? [dl.day, money(dl.mada), money(dl.visa), money(dl.cash), money(dl.total)]
        : [r.date, money(r.sale), money(r.mada), money(r.visa), money(r.atm),
          money(d.expenses), money(d.additions), money(d.final)]).forEach((v, i) => {
        const a = colAnchor(i); text(v, a[0], tableY, 9, false, a[1]); });
      x.strokeStyle = '#aaaaaa'; x.lineWidth = 1;
      x.beginPath(); x.moveTo(margin * S, (tableY + 3) * S);
      x.lineTo(196 * S, (tableY + 3) * S); x.stroke();
      tableY += 6.5;
    });
    let summaryY;
    if (tableY > 110) {
      header(monthly ? lt(lang, 'Monthly summary', 'ملخص الشهر')
                     : lt(lang, 'Summary', 'الملخص')); summaryY = 53; }
    else {
      summaryY = tableY + 9;
      text(monthly ? lt(lang, 'Monthly summary', 'ملخص الشهر')
                   : lt(lang, 'Summary', 'الملخص'),
        ar ? 196 : margin, summaryY, 11, true, ar ? 'right' : 'left');
      summaryY += 7;
    }
    const closing = monthClosing(rows);
    const trItem = name => ar
      ? (Object.keys(LABELS).reduce((a, k) =>
          LABELS[k] === name ? LABELS_AR[k] : a, name)) : name;
    const trTotal = name => lt(lang, name, ({
      'Total expenses': 'إجمالي المصروفات',
      'Total additional income': 'إجمالي الدخل الإضافي',
      'Total Mada': 'إجمالي مدى', 'Total Visa': 'إجمالي فيزا',
      'ATM (old, no split)': 'الصراف (قديم، بدون تقسيم)',
      'Total ATM / Card': 'إجمالي الصراف / البطاقة',
      'CASH IN HAND': 'النقد في اليد',
      'Total shop sales': 'إجمالي مبيعات المحل' })[name] || name);
    function items(title, list) {
      text(title, ar ? 196 : margin, summaryY, 11, true, ar ? 'right' : 'left');
      summaryY += 7;
      x.fillStyle = '#f0e9ec';
      x.fillRect(margin * S, (summaryY - 5) * S, 182 * S, 8 * S);
      text(lt(lang, 'Item', 'البند'), ar ? 192 : 18, summaryY, 9, true,
        ar ? 'right' : 'left');
      text(lt(lang, 'Entry days', 'أيام الإدخال'), ar ? 84 : 126, summaryY, 9,
        true, ar ? 'left' : 'right');
      text(lt(lang, 'Amount (SAR)', 'المبلغ (ر.س)'), ar ? 18 : 192, summaryY,
        9, true, ar ? 'left' : 'right');
      summaryY += 7;
      list.forEach(item => {
        text(trItem(item.name), ar ? 192 : 18, summaryY, 10, false,
          ar ? 'right' : 'left');
        text(item.days, ar ? 84 : 126, summaryY, 10, false,
          ar ? 'left' : 'right');
        text(money(item.total), ar ? 18 : 192, summaryY, 10, false,
          ar ? 'left' : 'right');
        summaryY += 6;
      });
      summaryY += 4;
    }
    items(monthly ? lt(lang, 'Expenses for the month', 'مصروفات الشهر')
                  : lt(lang, 'Expenses', 'المصروفات'), closing.expenseItems);
    items(lt(lang, 'Additional income', 'الدخل الإضافي'), closing.additionItems);
    text(monthly ? lt(lang, 'Monthly totals', 'إجماليات الشهر')
                 : lt(lang, 'Totals', 'الإجماليات'),
      ar ? 196 : margin, summaryY, 11, true, ar ? 'right' : 'left');
    summaryY += 8;
    closing.totals.concat([['Total shop sales', closing.totalSales]])
      .forEach(t => {
        const bold = t[0] === 'CASH IN HAND';
        text(trTotal(t[0]), ar ? 192 : 18, summaryY, 10, bold,
          ar ? 'right' : 'left');
        text(money(t[1]), ar ? 18 : 192, summaryY, 10, bold,
          ar ? 'left' : 'right');
        x.strokeStyle = '#aaaaaa'; x.lineWidth = 1;
        x.beginPath(); x.moveTo(margin * S, (summaryY + 3) * S);
        x.lineTo(196 * S, (summaryY + 3) * S); x.stroke();
        summaryY += 7;
      });
    summaryY += 3;
    x.fillStyle = '#f0e9ec';
    x.fillRect(margin * S, (summaryY - 6) * S, 182 * S, 11 * S);
    text(lt(lang, 'TOTAL AFTER EXPENSES', 'الإجمالي بعد المصروفات'),
      ar ? 192 : 18, summaryY, 11, true, ar ? 'right' : 'left');
    text(money(closing.netTotal) + ' ' + cur, ar ? 18 : 192, summaryY, 11,
      true, ar ? 'left' : 'right');
    pages.forEach((c, i) => {
      const cx = c.getContext('2d');
      cx.font = '400 ' + (8 * S * 0.36) +
        (ar ? 'px Tahoma,"Segoe UI",Arial,sans-serif'
            : 'px Helvetica,Arial,sans-serif');
      cx.fillStyle = muted; cx.textBaseline = 'alphabetic';
      cx.textAlign = ar ? 'right' : 'left';
      cx.fillText(lt(lang, 'Owner Report', 'تقرير المالك') + ' | ' + period,
        (ar ? 196 : margin) * S, 286 * S);
      cx.textAlign = ar ? 'left' : 'right';
      cx.fillText(ar ? 'صفحة ' + (i + 1) + ' من ' + pages.length
                     : 'Page ' + (i + 1) + ' of ' + pages.length,
        (ar ? margin : 196) * S, 286 * S);
    });
    const images = pages.map(c => c.toDataURL('image/jpeg', 0.92).split(',')[1]);
    return pdfFromJpegs(images, pageW * S, pageH * S, 595, 842);
  }

  return { FIELDS, LABELS, esc, money, validDate, todayRiyadh, calc, isZeroRow,
    normalize, rowsOf, mergeImport, upsert, pack, unpack, monthRows,
    stepData, dailyLine, monthClosing, reportRange, dailyText, monthlyText, thermalHTML,
    thermalMonthlyHTML, formHTML, dailyListHTML, monthlyHTML, pdfBytes, pdfLabel };
});
