/* Cup and Go Live Sales Analysis — same panel on computer + mobile/PWA
 * (Mohammed 2026-12-14, approved sample: thin bars, editable target).
 * Daily = current month only, day 1 to today; future days are
 * hidden until that day arrives, then its bar appears by itself
 * (Mohammed 2026-12-14 night). Monthly = last 12 months,
 * Yearly = last 10 years, bars in a sideways-scroll strip that
 * opens at the current period (today) so earlier bars are seen
 * by scrolling back; next month starts again at day 1;
 * tap switches instantly, today's bar (maroon) grows with every sale.
 * Data is a merged series {daily,monthly,yearly} of
 * {total,orders,cash,card,qty} built from live sales + imported
 * history aggregates (shown as the shop's own continuous history,
 * no old/backup wording). Targets default 2,000 SAR / 200
 * transactions, Admin-editable, synced via catalog settings
 * (analysisSalesTarget / analysisTxnTarget).
 * Mohammed 2026-12-14 evening: amounts above bars stay hidden
 * until a bar is tapped; Set Target is collapsed to one line,
 * opens on tap, hides again after Save; tab/bar taps render
 * instantly from cached data (no refetch/recompute), refresh
 * only redraws when the numbers actually changed.
 * Browser + Node (UMD). No network, no secrets. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CNGAnalysis = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DEFAULT_TARGETS = { sales: 2000, txns: 200 };
  function r2(n) { return Math.round((+n || 0) * 100) / 100; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function fmt(n) {
    return r2(n).toLocaleString('en-US',
      { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtShort(n) {
    n = Math.round(+n || 0);
    if (Math.abs(n) >= 100000) return Math.round(n / 1000) + 'k';
    if (Math.abs(n) >= 10000)
      return (Math.round(n / 100) / 10).toString().replace(/\.0$/, '') + 'k';
    return n.toLocaleString('en-US');
  }
  /* Analysis 'today' must never run ahead of the real calendar:
     after day-close the business day rolls to tomorrow (e.g.
     31 Dec closed -> 1 Jan) and the Daily graph jumped to the
     new month day 1 with zero sales while it was still 31 Dec
     (Mohammed 2026-12-31). Night shift keeps the earlier
     business day; a future business day clamps to today. */
  function clampToday(businessDay, calendarToday) {
    const ok = function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d || ''); };
    if (ok(businessDay) && ok(calendarToday))
      return businessDay < calendarToday ? businessDay : calendarToday;
    return ok(businessDay) ? businessDay : calendarToday;
  }
  /* The analysis cards must count the SAME business day as the
     Today Sales counts + Daily Total frame above them (Mohammed
     2027-01-01: top 13 invoices / Daily Total 208, analysis
     8 / 81.50). Jan 1 was closed, so new sales were stamped
     with the next business day (Jan 2) while clampToday pulled
     the analysis back to calendar Jan 1. Rule: once the open
     business day has sales, it IS today for every frame; a
     future business day with no sales yet (just closed, still
     the same evening) keeps showing the calendar day. */
  function effectiveToday(businessDay, calendarToday, series) {
    const ok = function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d || ''); };
    if (!ok(businessDay)) return calendarToday;
    if (!ok(calendarToday) || businessDay <= calendarToday)
      return businessDay;
    const row = series && series.daily && series.daily[businessDay];
    if (row && (row.orders > 0 || row.total !== 0)) return businessDay;
    return calendarToday;
  }
  function blank() { return { total: 0, orders: 0, cash: 0, card: 0, qty: 0 }; }
  function addRow(map, key, row) {
    if (!key || !row) return;
    const a = map[key] || (map[key] = blank());
    a.total = r2(a.total + (+row.total || 0));
    a.orders += +row.orders || 0;
    a.cash = r2(a.cash + (+row.cash || 0));
    a.card = r2(a.card + (+row.card || 0));
    a.qty += +row.qty || 0;
  }
  function emptySeries() { return { daily: {}, monthly: {}, yearly: {} }; }
  function derive(series) {
    Object.keys(series.daily).forEach(function (d) {
      addRow(series.monthly, d.slice(0, 7), series.daily[d]);
      addRow(series.yearly, d.slice(0, 4), series.daily[d]);
    });
    return series;
  }
  function mergeSeries(a, b) {
    const out = emptySeries();
    [a, b].forEach(function (s) {
      if (!s) return;
      Object.keys(s.daily || {}).forEach(function (d) {
        addRow(out.daily, d, s.daily[d]);
      });
    });
    return derive(out);
  }
  /* Live sales array (computer master / phone history shape). */
  function fromSales(sales, today) {
    const out = emptySeries();
    (sales || []).forEach(function (s) {
      if (!s || s.paid === false) return;
      const d = s.date ||
        (s.ts ? new Date(s.ts).toISOString().slice(0, 10) : '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      const credit = s.type === 'credit-note';
      const total = credit ? -Math.abs(s.total || 0) : (+s.total || 0);
      let c = +s.cashPart || 0, k = +s.cardPart || 0;
      if (s.payment === 'Split' && c && !k) k = total - c;
      if (s.payment === 'Split' && k && !c) c = total - k;
      if (!c && !k) {
        if (s.payment === 'Card') k = total;
        else if (s.payment === 'Cash' || credit) c = total;
      }
      let qty = 0;
      (s.items || []).forEach(function (i) {
        qty += (credit ? -1 : 1) * Math.abs(i.qty || 0);
      });
      addRow(out.daily, d, { total: total, orders: credit ? 0 : 1,
        cash: c, card: k, qty: qty });
    });
    return derive(out);
  }
  /* Computer imported-history aggregates {daily:{k:{invoices,...}}}. */
  function fromArchiveAgg(agg) {
    const out = emptySeries();
    if (!agg || !agg.daily) return out;
    Object.keys(agg.daily).forEach(function (d) {
      const x = agg.daily[d] || {};
      addRow(out.daily, d, { total: x.total, orders: x.invoices,
        cash: x.cash, card: x.card, qty: x.qty });
    });
    return derive(out);
  }
  /* Compact archive (phone reports blob): days[i] =
     [orders,cash,card,other,total,items] from arch.start. */
  function fromCompactArchive(arch, today) {
    const out = emptySeries();
    if (!arch || !arch.days || !arch.start) return out;
    arch.days.forEach(function (row, idx) {
      if (!row || !row[4]) return;
      const d = new Date(Date.parse(arch.start + 'T12:00:00') +
        idx * 86400000).toISOString().slice(0, 10);
      let qty = 0;
      (row[5] || []).forEach(function (tr) { qty += +tr[1] || 0; });
      addRow(out.daily, d, { total: row[4], orders: row[0],
        cash: row[1], card: row[2], qty: qty });
    });
    return derive(out);
  }
  /* Phone: computer-published reports blob (days map Grand rows +
     compact archive). Falls back to phone-local sales when the
     computer has not published yet. */
  function fromReports(reports, localSales, today) {
    if (!reports || (!reports.days && !reports.archive &&
        !(reports.daily && reports.daily.rows)))
      return fromSales(localSales || [], today);
    const out = emptySeries();
    const days = reports.days || {};
    Object.keys(days).forEach(function (d) {
      const rows = days[d] || [];
      const grand = rows.find(function (r) { return r.label === 'Grand'; }) ||
        rows[rows.length - 1];
      if (!grand) return;
      let qty = 0;
      (grand.items || []).forEach(function (i) { qty += +i.qty || 0; });
      addRow(out.daily, d, { total: grand.total, orders: grand.orders,
        cash: grand.cash, card: grand.card, qty: qty });
    });
    if (!Object.keys(out.daily).length && reports.daily &&
        reports.daily.when && reports.daily.rows) {
      const grand = reports.daily.rows.find(function (r) {
        return r.label === 'Grand';
      });
      if (grand) {
        let qty = 0;
        (grand.items || []).forEach(function (i) { qty += +i.qty || 0; });
        addRow(out.daily, reports.daily.when,
          { total: grand.total, orders: grand.orders,
            cash: grand.cash, card: grand.card, qty: qty });
      }
    }
    return mergeSeries(derive(out),
      fromCompactArchive(reports.archive, today));
  }
  function normalizeTargets(t) {
    t = t || {};
    const sales = +t.sales, txns = +t.txns;
    return {
      sales: sales > 0 ? r2(sales) : DEFAULT_TARGETS.sales,
      txns: txns > 0 ? Math.round(txns) : DEFAULT_TARGETS.txns
    };
  }
  function targetsFromSettings(s) {
    s = s || {};
    return normalizeTargets({
      sales: s.analysisSalesTarget, txns: s.analysisTxnTarget });
  }
  function pctOf(value, target) {
    if (!(target > 0)) return 0;
    return Math.max(0, Math.round((+value || 0) / target * 100));
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul',
    'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  function shiftDay(dateStr, delta) {
    const d = new Date(Date.parse(dateStr + 'T12:00:00') + delta * 86400000);
    return d.toISOString().slice(0, 10);
  }
  /* Bars for a tab: [{key,label,total,current}] oldest -> newest,
     zero-filled so the chart always shows the full window and a
     new day/month/year rolls in by itself. */
  function barsFor(tab, series, today, lang) {
    series = series || emptySeries();
    const out = [];
    if (tab === 'monthly') {
      let y = +today.slice(0, 4), m = +today.slice(5, 7);
      const keys = [];
      for (let i = 0; i < 12; i++) {
        keys.unshift(y + '-' + String(m).padStart(2, '0'));
        m--; if (m < 1) { m = 12; y--; }
      }
      keys.forEach(function (k, i) {
        out.push({ key: k,
          label: (lang === 'ar' ? MONTHS_AR : MONTHS)[+k.slice(5, 7) - 1],
          total: (series.monthly[k] || blank()).total,
          current: i === keys.length - 1 });
      });
    } else if (tab === 'yearly') {
      const y = +today.slice(0, 4);
      for (let i = 9; i >= 0; i--) {
        const k = String(y - i);
        out.push({ key: k, label: k,
          total: (series.yearly[k] || blank()).total, current: i === 0 });
      }
    } else {
      /* Daily is the current month only: 1 -> today, then the
         next month starts again at 1. Future days are not shown
         at all until that day arrives (Mohammed 2026-12-14
         night); scroll back for earlier days of the month. */
      const curDay = +today.slice(8, 10);
      for (let d = 1; d <= curDay; d++) {
        const k = today.slice(0, 8) + String(d).padStart(2, '0');
        out.push({ key: k, label: String(d),
          total: (series.daily[k] || blank()).total,
          current: d === curDay });
      }
    }
    return out;
  }
  const L = {
    en: { title: 'Live Sales Analysis', live: 'LIVE · updates with every sale',
      todaySales: 'Today Sales', invoices: 'Invoices today',
      items: 'Items sold today', cash: 'Cash', card: 'Card',
      insights: 'Your Insights', daily: 'Daily', monthly: 'Monthly',
      yearly: 'Yearly', today: 'Today', transactions: 'Transactions',
      target: 'TARGET', editTarget: 'Set Target',
      salesTarget: 'Sales target', txnTarget: 'Transactions target',
      saveTarget: 'Save Target',
      note: 'Daily: this month, day 1 to today · scroll back for earlier days · tap a bar to see its amount.' },
    ar: { title: 'تحليل المبيعات المباشر', live: 'مباشر · يتحدث مع كل عملية بيع',
      todaySales: 'مبيعات اليوم', invoices: 'فواتير اليوم',
      items: 'الأصناف المباعة اليوم', cash: 'نقداً', card: 'بطاقة',
      insights: 'رؤيتك', daily: 'يومي', monthly: 'شهري',
      yearly: 'سنوي', today: 'اليوم', transactions: 'المعاملات',
      target: 'الهدف', editTarget: 'تعيين الهدف',
      salesTarget: 'هدف المبيعات', txnTarget: 'هدف المعاملات',
      saveTarget: 'حفظ الهدف',
      note: 'اليومي: هذا الشهر من 1 إلى اليوم · مرّر للخلف للأيام السابقة · اضغط على عمود لرؤية مبلغه.' }
  };
  const CSS =
    '.cnga{font-family:Arial,Helvetica,sans-serif;color:#2b1218}' +
    '.cnga *{box-sizing:border-box}' +
    '.cnga-top{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap}' +
    '.cnga-top h1{color:#7a1226;font-size:22px;margin:0}' +
    '.cnga-live{display:flex;align-items:center;gap:7px;font-weight:900;color:#0a7a3d;font-size:12px;background:#e9f9ef;border:1px solid #bfe8cd;padding:6px 12px;border-radius:999px}' +
    '.cnga-dot{width:10px;height:10px;border-radius:50%;background:#00c853;animation:cngaPulse 1.6s infinite}' +
    '@keyframes cngaPulse{0%{box-shadow:0 0 0 0 rgba(0,200,83,.45)}70%{box-shadow:0 0 0 7px rgba(0,200,83,0)}100%{box-shadow:0 0 0 0 rgba(0,200,83,0)}}' +
    '.cnga-cards{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:14px}' +
    '.cnga-card{background:#fff;border:1px solid #f0dde2;border-radius:16px;padding:12px 10px;box-shadow:0 6px 18px rgba(58,13,21,.05);text-align:center;min-width:0}' +
    '.cnga-card .lab{font-size:12px;font-weight:800;color:#7a5a62}' +
    '.cnga-card .val{font-size:24px;font-weight:900;margin-top:3px;white-space:nowrap}' +
    '.cnga-card .val small{font-size:12px;color:#7a1226}' +
    '.cnga-panel{background:#fff;border:1px solid #f0dde2;border-radius:18px;padding:16px 18px;box-shadow:0 8px 22px rgba(58,13,21,.06)}' +
    '.cnga-phead{display:flex;justify-content:space-between;align-items:center;gap:10px}' +
    '.cnga-phead h2{color:#7a1226;font-size:17px;margin:0}' +
    '.cnga-date{font-size:13px;color:#7a5a62;font-weight:700;white-space:nowrap}' +
    '.cnga-tabs{display:flex;background:#fdf3f5;border:1px solid #f0dde2;border-radius:12px;padding:4px;margin:12px 0 6px}' +
    '.cnga-tabs button{flex:1;text-align:center;padding:9px 4px;font-weight:900;font-size:14px;border-radius:9px;color:#7a5a62;background:none;border:0;cursor:pointer;font-family:inherit}' +
    '.cnga-tabs button.on{background:#7a1226;color:#fff}' +
    '.cnga-scroll{overflow-x:auto;overflow-y:hidden;-webkit-overflow-scrolling:touch;scrollbar-width:thin;cursor:grab}' +
    '.cnga-scroll:active{cursor:grabbing}' +
    '.cnga-inner{min-width:100%;width:max-content}' +
    '.cnga-chart{display:flex;align-items:flex-end;gap:8px;height:220px;padding:26px 8px 0;border-bottom:2px solid #e8ccd3}' +
    '.cnga-bar{flex:1 0 44px;max-width:72px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;min-width:0;cursor:pointer;-webkit-tap-highlight-color:transparent}' +
    '.cnga-bar .amt{font-size:11px;font-weight:900;color:#1565c0;margin-bottom:5px;white-space:nowrap;visibility:hidden;position:relative;z-index:2}' +
    '.cnga-bar.sel .amt{visibility:visible;background:#fff;border:1px solid #bcd8f5;border-radius:99px;padding:2px 8px;box-shadow:0 4px 12px rgba(21,101,192,.18)}' +
    '.cnga-bar.sel .col{filter:brightness(1.18)}' +
    '.cnga-bar .col{width:22px;max-width:22px;min-height:3px;background:linear-gradient(180deg,#42a5f5,#1e88e5);border-radius:5px 5px 0 0;transition:height .5s ease}' +
    '.cnga-bar.cur .col{background:linear-gradient(180deg,#ad1457,#7a1226)}' +
    '.cnga-bar.cur .amt{color:#7a1226}' +
    '.cnga-labels{display:flex;gap:8px;padding:7px 8px 0}' +
    '.cnga-labels div{flex:1 0 44px;max-width:72px;text-align:center;font-size:12px;font-weight:800;color:#7a5a62;min-width:0;white-space:nowrap;overflow:hidden}' +
    '.cnga-labels .cur{color:#7a1226}' +
    '.cnga-targets{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:16px}' +
    '.cnga-tgt{background:#fdf9fa;border:1px solid #f0dde2;border-radius:14px;padding:12px 14px}' +
    '.cnga-tgt .row{display:flex;justify-content:space-between;align-items:baseline;gap:8px}' +
    '.cnga-tgt .lab{font-weight:900;color:#1565c0;font-size:14px}' +
    '.cnga-tgt .lab.g{color:#0a7a3d}' +
    '.cnga-tgt .pct{font-weight:900;color:#1565c0}' +
    '.cnga-tgt .pct.g{color:#0a7a3d}' +
    '.cnga-tgt .goal{font-weight:900;font-size:15px;text-align:right;white-space:nowrap}' +
    '.cnga-tgt .goal small{display:block;font-size:10px;color:#7a5a62;letter-spacing:1px}' +
    '.cnga-track{height:9px;background:#f0dde2;border-radius:99px;margin-top:9px;overflow:hidden}' +
    '.cnga-fill{height:100%;background:linear-gradient(90deg,#42a5f5,#1e88e5);border-radius:99px;transition:width .5s ease}' +
    '.cnga-fill.g{background:linear-gradient(90deg,#00e676,#00c853)}' +
    '.cnga-edit{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px;background:#fff;border:1px dashed #d9a7b3;border-radius:14px;padding:11px 14px}' +
    '.cnga-setbtn{display:block;width:100%;margin-top:14px;background:#fff;border:1px dashed #d9a7b3;border-radius:14px;padding:11px 14px;color:#7a1226;font-weight:900;font-size:13px;cursor:pointer;font-family:inherit;text-align:center}' +
    '.cnga-edit b{color:#7a1226;font-size:13px;white-space:nowrap}' +
    '.cnga-edit label{font-size:11px;font-weight:800;color:#7a5a62;display:flex;align-items:center;gap:6px;white-space:nowrap}' +
    '.cnga-edit input{width:92px;padding:8px 9px;border:1px solid #e3c3cc;border-radius:9px;font-weight:900;font-size:14px;color:#2b1218;text-align:right;font-family:inherit}' +
    '.cnga-edit button{margin-left:auto;background:#7a1226;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-weight:900;font-size:13px;cursor:pointer;font-family:inherit}' +
    '.cnga-note{font-size:12px;color:#7a5a62;margin:12px 2px 0}' +
    '.cnga.compact .cnga-cards{grid-template-columns:1fr 1fr}' +
    '.cnga.compact .cnga-card:first-child{grid-column:1/-1}' +
    '.cnga.compact .cnga-card .val{font-size:19px}' +
    '.cnga.compact .cnga-chart{height:190px;padding:24px 2px 0}' +
    '.cnga.compact .cnga-bar{flex-basis:36px;max-width:52px}' +
    '.cnga.compact .cnga-labels div{flex-basis:36px;max-width:52px}' +
    '.cnga.compact .cnga-bar .col{width:14px;max-width:14px}' +
    '.cnga.compact .cnga-targets{grid-template-columns:1fr}' +
    '.cnga.compact .cnga-edit button{margin-left:0;width:100%}' +
    '.cnga.compact .cnga-panel{padding:14px 12px}';
  function html(opts) {
    opts = opts || {};
    const lang = opts.lang === 'ar' ? 'ar' : 'en';
    const t = L[lang];
    const today = opts.today;
    const series = opts.series || emptySeries();
    const tab = ['daily', 'monthly', 'yearly'].indexOf(opts.tab) > -1
      ? opts.tab : 'daily';
    const targets = normalizeTargets(opts.targets);
    const day = series.daily[today] || blank();
    const bars = barsFor(tab, series, today, lang);
    const selected = opts.selected || null;
    const max = Math.max.apply(null,
      bars.map(function (b) { return b.total; }).concat([1]));
    const salesPct = pctOf(day.total, targets.sales);
    const txnPct = pctOf(day.orders, targets.txns);
    const dateLabel = new Date(Date.parse(today + 'T12:00:00'))
      .toLocaleDateString(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB',
        { day: 'numeric', month: 'short', year: 'numeric' });
    function card(lab, val, sar) {
      return '<div class="cnga-card"><div class="lab">' + esc(lab) +
        '</div><div class="val">' + esc(val) +
        (sar ? ' <small>SAR</small>' : '') + '</div></div>';
    }
    return '<style>' + CSS + '</style>' +
      '<div class="cnga' + (opts.compact ? ' compact' : '') + '">' +
      '<div class="cnga-top"><h1>' + esc(t.title) + '</h1>' +
      '<div class="cnga-live"><span class="cnga-dot"></span>' +
      esc(t.live) + '</div></div>' +
      '<div class="cnga-cards">' +
      card(t.todaySales, fmt(day.total), true) +
      card(t.invoices, day.orders) +
      card(t.items, day.qty) +
      card(t.cash, fmt(day.cash), true) +
      card(t.card, fmt(day.card), true) +
      '</div>' +
      '<div class="cnga-panel">' +
      '<div class="cnga-phead"><h2>' + esc(t.insights) + '</h2>' +
      '<span class="cnga-date">' + esc(dateLabel) + ' · <b style="color:#7a1226">' +
      fmt(day.total) + ' SAR</b></span></div>' +
      '<div class="cnga-tabs">' +
      ['daily', 'monthly', 'yearly'].map(function (k) {
        return '<button type="button" data-cnga-tab="' + k + '"' +
          (k === tab ? ' class="on"' : '') + '>' + esc(t[k]) + '</button>';
      }).join('') + '</div>' +
      '<div class="cnga-scroll" data-cnga-scroll><div class="cnga-inner">' +
      '<div class="cnga-chart">' + bars.map(function (b) {
        const h = Math.max(1.5, Math.round(b.total / max * 1000) / 10);
        return '<div class="cnga-bar' + (b.current ? ' cur' : '') +
          (b.key === selected ? ' sel' : '') +
          '" data-cnga-bar="' + esc(b.key) +
          '" role="button" aria-label="' + esc(b.label) + ' ' +
          esc(fmt(b.total)) + ' SAR"><div class="amt">' +
          esc(fmt(b.total)) +
          '</div><div class="col" style="height:' + h + '%"></div></div>';
      }).join('') + '</div>' +
      '<div class="cnga-labels">' + bars.map(function (b) {
        return '<div' + (b.current ? ' class="cur"' : '') + '>' +
          esc(b.label) + '</div>';
      }).join('') + '</div></div></div>' +
      '<div class="cnga-targets">' +
      '<div class="cnga-tgt"><div class="row"><span class="lab">' +
      esc(t.todaySales) + '</span><span class="pct">' + salesPct +
      '%</span><span class="goal">' + fmt(targets.sales) +
      ' SAR<small>' + esc(t.target) + '</small></span></div>' +
      '<div class="cnga-track"><div class="cnga-fill" style="width:' +
      Math.min(100, salesPct) + '%"></div></div></div>' +
      '<div class="cnga-tgt"><div class="row"><span class="lab g">' +
      esc(t.transactions) + '</span><span class="pct g">' + txnPct +
      '%</span><span class="goal">' + targets.txns +
      '<small>' + esc(t.target) + '</small></span></div>' +
      '<div class="cnga-track"><div class="cnga-fill g" style="width:' +
      Math.min(100, txnPct) + '%"></div></div></div>' +
      '</div>' +
      (opts.targetOpen
        ? '<div class="cnga-edit"><b>✎ ' + esc(t.editTarget) + '</b>' +
      '<label>' + esc(t.salesTarget) +
      ' <input id="cngaSalesTarget" type="number" min="1" step="any" inputmode="decimal" ' +
      'data-cnga-sales-target value="' + targets.sales + '"> SAR</label>' +
      '<label>' + esc(t.txnTarget) +
      ' <input id="cngaTxnTarget" type="number" min="1" step="1" inputmode="numeric" ' +
      'style="width:64px" data-cnga-txn-target value="' + targets.txns +
      '"></label>' +
      '<button type="button" data-cnga-save>' + esc(t.saveTarget) +
      '</button></div>'
        : '<button type="button" class="cnga-setbtn" ' +
          'data-cnga-set-target>✎ ' + esc(t.editTarget) + '</button>') +
      '<p class="cnga-note">' + esc(t.note) + '</p>' +
      '</div></div>';
  }
  /* Mount with live refresh. opts: {today:fn|string, lang:fn|string,
     compact, refreshMs, getData:()->Promise<{series,targets}>,
     onSaveTargets:(targets)->Promise|void, onSaved:fn}
     Speed (Mohammed 2026-12-14: analysis was slow): data is fetched
     only on the refresh timer; Daily/Monthly/Yearly taps, bar taps
     (amount shows above the tapped bar only) and Set Target open/
     close all render instantly from the cached data. A refresh that
     finds the same numbers does not touch the DOM at all, and never
     redraws while Set Target is open (typing is never wiped).
     Save collapses Set Target back to the one-line button. */
  function mount(el, opts) {
    opts = opts || {};
    let tab = 'daily', timer = null, stopped = false, fetching = false;
    let cache = null, selected = null, targetOpen = false, lastSig = '';
    let pendingTargets = null, pendingAt = 0;
    let scrollToTabStart = true;
    function val(x) { return typeof x === 'function' ? x() : x; }
    function effToday(data) {
      return effectiveToday(val(opts.businessDay), val(opts.today),
        data && data.series);
    }
    function sig(data) {
      const today = effToday(data), series = data.series || emptySeries();
      const day = series.daily[today] || blank();
      const bars = barsFor(tab, series, today, val(opts.lang));
      const tg = normalizeTargets(data.targets);
      return [tab, today, val(opts.lang), opts.compact ? 1 : 0,
        selected || '', targetOpen ? 1 : 0,
        day.total, day.orders, day.qty, day.cash, day.card,
        tg.sales, tg.txns,
        bars.map(function (b) { return b.total; }).join(',')].join('|');
    }
    function render() {
      if (stopped || !cache) return;
      const s = sig(cache);
      if (s === lastSig && el.innerHTML) return;
      lastSig = s;
      /* Typing must survive a re-render (tab tap / page refresh
         while Set Target is open wiped the typed numbers,
         Mohammed 2027-01-01): capture + restore the boxes. */
      const typedSales = targetOpen
        ? el.querySelector('[data-cnga-sales-target]') : null;
      const typedTxns = targetOpen
        ? el.querySelector('[data-cnga-txn-target]') : null;
      const typed = typedSales && typedTxns
        ? { sales: typedSales.value, txns: typedTxns.value } : null;
      const prevScroll = el.querySelector('[data-cnga-scroll]');
      const prevLeft = prevScroll ? prevScroll.scrollLeft : 0;
      const wasAtEnd = !prevScroll ||
        prevLeft + prevScroll.clientWidth >= prevScroll.scrollWidth - 24;
      el.innerHTML = html({ series: cache.series,
        targets: cache.targets, tab: tab, today: effToday(cache),
        lang: val(opts.lang), compact: opts.compact,
        selected: selected, targetOpen: targetOpen });
      if (typed) {
        const ns = el.querySelector('[data-cnga-sales-target]');
        const nt = el.querySelector('[data-cnga-txn-target]');
        if (ns) ns.value = typed.sales;
        if (nt) nt.value = typed.txns;
      }
      const scroller = el.querySelector('[data-cnga-scroll]');
      if (scroller) {
        /* Every tab opens at the current period (right end:
           today / this month / this year); earlier bars are
           seen by scrolling back. Live refresh keeps the
           reader's place unless they were at the end, so a
           new day's bar rolls in by itself. */
        scroller.scrollLeft = scrollToTabStart
          ? scroller.scrollWidth
          : (wasAtEnd ? scroller.scrollWidth : prevLeft);
        scrollToTabStart = false;
        /* Mouse drag to scroll on the computer; touch scrolls
           natively. A drag must not count as a bar tap. */
        let dragX = null, dragLeft = 0, dragged = false;
        scroller.addEventListener('pointerdown', function (e) {
          if (e.pointerType !== 'mouse') return;
          dragX = e.clientX; dragLeft = scroller.scrollLeft;
          dragged = false;
        });
        scroller.addEventListener('pointermove', function (e) {
          if (dragX === null) return;
          const dx = e.clientX - dragX;
          if (Math.abs(dx) > 4) dragged = true;
          if (dragged) scroller.scrollLeft = dragLeft - dx;
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(
          function (ev) {
            scroller.addEventListener(ev, function () { dragX = null; });
          });
        scroller.addEventListener('click', function (e) {
          if (dragged) { e.stopPropagation(); e.preventDefault();
            dragged = false; }
        }, true);
      }
      el.querySelectorAll('[data-cnga-tab]').forEach(function (b) {
        b.onclick = function () {
          tab = b.dataset.cngaTab; selected = null;
          scrollToTabStart = true; render();
        };
      });
      el.querySelectorAll('[data-cnga-bar]').forEach(function (b) {
        b.onclick = function () {
          const k = b.dataset.cngaBar;
          selected = selected === k ? null : k;
          render();
        };
      });
      const setBtn = el.querySelector('[data-cnga-set-target]');
      if (setBtn) setBtn.onclick = function () {
        targetOpen = true; render();
        const inp = el.querySelector('[data-cnga-sales-target]');
        if (inp && inp.focus) inp.focus();
      };
      const save = el.querySelector('[data-cnga-save]');
      if (save) save.onclick = function () {
        const targets = normalizeTargets({
          sales: el.querySelector('[data-cnga-sales-target]').value,
          txns: el.querySelector('[data-cnga-txn-target]').value });
        targetOpen = false;
        /* A refresh right after Save must not revert the new
           target to the old synced copy while the save is still
           travelling (mobile catalog / computer publish lag made
           Save look broken, Mohammed 2027-01-01). Hold the saved
           values until the data source catches up (max 2 min). */
        pendingTargets = targets; pendingAt = Date.now();
        if (cache) cache = { series: cache.series, targets: targets };
        render();
        Promise.resolve(opts.onSaveTargets &&
          opts.onSaveTargets(targets)).then(function () {
          if (opts.onSaved) opts.onSaved(targets);
          refresh();
        }).catch(function () { refresh(); });
      };
    }
    function refresh() {
      if (stopped || fetching || targetOpen) return Promise.resolve();
      fetching = true;
      return Promise.resolve()
        .then(function () { return opts.getData(); })
        .then(function (data) {
          if (stopped || !data) return;
          if (pendingTargets) {
            const dt = normalizeTargets(data.targets);
            if (dt.sales === pendingTargets.sales &&
                dt.txns === pendingTargets.txns)
              pendingTargets = null;
            else if (Date.now() - pendingAt < 120000)
              data = { series: data.series, targets: pendingTargets };
            else pendingTargets = null;
          }
          cache = data;
          render();
        }).catch(function () {})
        .then(function () { fetching = false; });
    }
    refresh();
    timer = setInterval(function () {
      if (!el.isConnected) { stop(); return; }
      if (el.ownerDocument && el.ownerDocument.hidden) return;
      refresh();
    }, opts.refreshMs || 5000);
    function stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
    }
    return { refresh: refresh, stop: stop,
      setTab: function (k) { tab = k; selected = null; scrollToTabStart = true; render();
        return Promise.resolve(); } };
  }
  return { DEFAULT_TARGETS, r2, esc, fmt, fmtShort, clampToday, emptySeries,
    mergeSeries, effectiveToday, fromSales, fromArchiveAgg, fromCompactArchive,
    fromReports, normalizeTargets, targetsFromSettings, pctOf,
    barsFor, html, mount };
});
