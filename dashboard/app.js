// Token Launch Radar dashboard.
//
// Reads window.RADAR_DATA (written by main.ts from the sealed
// snapshot) and renders the ranked board, the detail view, the
// lane accounting and the validation results. Every figure in the
// integrity strip is recomputed here from the data file, so the
// page and the board cannot quietly disagree.

(function () {
  'use strict';
  var D = window.RADAR_DATA;
  var rows = D.rows;

  function fmtUsd(n) {
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k';
    return '$' + n.toFixed(2);
  }

  function fmtPct(x, digits) {
    return x.toFixed(digits == null ? 1 : digits) + '%';
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---- integrity strip: recomputed from the data file ----
  function integrity() {
    var laneSum = D.meta.laneCounts.traded + D.meta.laneCounts.product + D.meta.laneCounts.pretoken;
    var watchCovered = rows.filter(function (r) { return r.watchlist; }).length;
    var ranksOk = rows.every(function (r, i) { return r.rank === i + 1; });
    var sortedOk = rows.every(function (r, i) {
      return i === 0 || rows[i - 1].implied >= r.implied;
    });
    var chips = [
      'Snapshot <strong>' + esc(D.meta.asOf) + '</strong>',
      'Protocols accounted <strong>' + laneSum + ' / ' + D.meta.protocolCount + '</strong>' +
        (laneSum === D.meta.protocolCount ? ' <span class="ok">✓</span>' : ''),
      'Watchlist covered <strong>' + watchCovered + ' / ' + D.meta.watchlistCount + '</strong>' +
        (watchCovered === D.meta.watchlistCount ? ' <span class="ok">✓</span>' : ''),
      'Board rows <strong>' + rows.length + '</strong>',
      'Ranks 1..N <strong>' + (ranksOk ? 'exact' : 'broken') + '</strong>',
      'Values ordered <strong>' + (sortedOk ? 'yes' : 'no') + '</strong>',
      'Anchors <strong>' + D.meta.anchorCount + '</strong>',
    ];
    document.getElementById('integrity').innerHTML = chips
      .map(function (c) { return '<span class="chip">' + c + '</span>'; })
      .join('');
    document.getElementById('laneTotal').textContent = D.meta.protocolCount;
    document.getElementById('tradedCount').textContent = '· ' + D.meta.laneCounts.traded;
    document.getElementById('productCount').textContent = '· ' + D.meta.laneCounts.product;
    document.getElementById('pretokenCount').textContent = '· ' + D.meta.laneCounts.pretoken;
    document.getElementById('anchorN').textContent = D.validation.anchors;
    document.getElementById('slopeN').textContent = D.validation.globalSlope.toFixed(2);
    document.getElementById('oddsN').textContent = D.meta.protocolCount;
    document.getElementById('footSource').textContent = '(' + D.meta.source + ')';
  }

  // ---- filters ----
  var state = { search: '', verdict: '', category: '', chain: '', watchlistOnly: false, sort: 'rank', selected: null };

  function fillSelect(id, values) {
    var sel = document.getElementById(id);
    values.forEach(function (v) {
      var opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v;
      sel.appendChild(opt);
    });
  }

  function visibleRows() {
    var q = state.search.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.verdict && r.plan.verdict !== state.verdict) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (state.watchlistOnly && !r.watchlist) return false;
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var key = {
      rank: function (r) { return r.rank; },
      odds: function (r) { return -r.odds; },
      ev: function (r) { return -r.plan.ev; },
      tvl: function (r) { return -r.tvl; },
      change7d: function (r) { return -(r.change7d == null ? -999 : r.change7d); },
    }[state.sort];
    out.sort(function (a, b) { return key(a) - key(b) || a.rank - b.rank; });
    return out;
  }

  function changeCell(r) {
    if (r.change7d == null) return '<span class="muted">n/a</span>';
    var cls = r.change7d >= 0 ? 'pos' : 'neg';
    return '<span class="' + cls + '">' + (r.change7d >= 0 ? '+' : '') + fmtPct(r.change7d) + '</span>';
  }

  function renderBoard() {
    var vis = visibleRows();
    document.getElementById('boardCount').textContent =
      'Showing ' + vis.length + ' of ' + rows.length + ' ranked protocols';
    var html = vis.map(function (r) {
      var sel = state.selected === r.slug ? ' class="selected"' : '';
      return '<tr data-slug="' + esc(r.slug) + '"' + sel + '>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="proto-name">' + esc(r.name) + '</span>' +
          (r.watchlist ? ' <span class="watch-dot">WATCHLIST</span>' : '') +
          '<div class="proto-sub">' + esc(r.category || 'uncategorised') + (r.curated ? ' · curated TVL' : '') + ' · ' +
            esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</div></td>' +
        '<td class="num">' + fmtUsd(r.implied) + '</td>' +
        '<td class="num">' + r.value.rankLo + '–' + r.value.rankHi + '</td>' +
        '<td class="num">' + fmtPct(r.odds * 100, 0) + '</td>' +
        '<td class="num ' + (r.plan.ev >= 0 ? 'pos' : 'neg') + '">' + fmtUsd(r.plan.ev) + '</td>' +
        '<td><span class="verdict ' + r.plan.verdict + '">' + r.plan.verdict + '</span></td>' +
        '<td class="num">' + fmtUsd(r.tvl) + '</td>' +
        '<td class="num">' + changeCell(r) + '</td>' +
        '</tr>';
    }).join('');
    document.getElementById('boardBody').innerHTML = html;
    var trs = document.querySelectorAll('#boardBody tr');
    trs.forEach(function (tr) {
      tr.addEventListener('click', function () { select(tr.getAttribute('data-slug'), true); });
    });
  }

  // ---- detail view ----
  function kv(label, value) {
    return '<dt>' + label + '</dt><dd>' + value + '</dd>';
  }

  function renderDetail(r) {
    var v = r.value;
    var p = r.plan;
    var ageText = v.ageMonths.toFixed(1) + ' months' + (v.ageImputed ? ' (category median; no listing date recorded)' : '');
    var growthText = r.change7d == null
      ? 'not reported (no haircut applied)'
      : fmtPct(r.change7d) + ' in 7 days' + (v.growthHaircutPct > 0 ? ' → TVL haircut ' + fmtPct(v.growthHaircutPct) : ' (no haircut; only spikes are haircut)');
    var html =
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="slug">' + esc(r.slug) + ' · ' + esc(r.category || 'uncategorised') + ' · ' + esc(r.chains.join(', ')) +
        (r.watchlist ? ' · <span class="watch-dot">WATCHLIST</span>' : '') +
        (r.curated ? ' · curated TVL (allocated, not owned)' : '') + '</div>' +
      '<span class="verdict ' + p.verdict + '">' + p.verdict + '</span>' +
      '<h3>Implied value</h3>' +
      '<dl class="kv">' +
        kv('Rank', '#' + r.rank + ' of ' + rows.length) +
        kv('Implied value', fmtUsd(r.implied)) +
        kv('Value range (bootstrap)', fmtUsd(v.valueLo) + ' – ' + fmtUsd(v.valueHi)) +
        kv('Rank range (bootstrap)', v.rankLo + '–' + v.rankHi) +
        kv('Curve typical miss', '×' + Math.pow(10, D.validation.looFull).toFixed(1) + ' held-out') +
        kv('Curve at raw TVL', fmtUsd(v.rawCurve) + ' (' + v.curveAnchors + ' anchors)') +
        kv('Effective TVL', fmtUsd(v.effTvl) + ' of ' + fmtUsd(r.tvl)) +
        kv('Growth', growthText) +
        kv('Seasoning', '×' + v.seasonFactor.toFixed(2) + ' — tracked ' + ageText) +
      '</dl>' +
      '<h3>Token odds (peer record)</h3>' +
      '<div class="bar"><div style="width:' + Math.round(r.odds * 100) + '%"></div></div>' +
      '<dl class="kv">' +
        kv('Peer-record odds', fmtPct(r.odds * 100, 0)) +
        kv('Reading', 'share of comparable peers that record a token') +
      '</dl>' +
      '<h3>Farm plan — ' + p.weeks + ' weeks on ' + esc(p.chain) + '</h3>' +
      '<dl class="kv">' +
        kv('Capital', fmtUsd(p.capital)) +
        kv('Season cost', fmtUsd(p.cost) + ' (' + fmtUsd(p.gas) + ' gas, ' + fmtUsd(p.lockup) + ' lockup, ' + fmtUsd(p.fees) + ' fees)') +
        kv('Assumed pool (5% of implied)', fmtUsd(p.pool)) +
        kv('Estimated farmers', p.farmers.toLocaleString('en-US')) +
        kv('Median farmer share', fmtUsd(p.medianShare)) +
        kv('Expected value', fmtUsd(p.ev)) +
        kv('Break-even allocation', fmtUsd(p.requiredShare) + ' (' + p.breakEvenMultiple.toFixed(2) + '× median share)') +
      '</dl>' +
      '<ol class="steps">' + p.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<p class="muted small">Costs price the season against a 4.2% T-bill baseline; the pool is realized at 60% of the implied claim and the median farmer is assumed to receive 12% of the mean share. The break-even multiple is the one number that reprices the plan under any pool assumption you prefer.</p>';
    document.getElementById('detail').innerHTML = html;
  }

  function select(slug, pushHash) {
    var r = rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    state.selected = slug;
    renderDetail(r);
    renderBoard();
    if (pushHash) history.replaceState(null, '', '#detail=' + slug);
  }

  // ---- lanes and methodology ----
  function renderLanes() {
    document.getElementById('anchorList').innerHTML = D.anchors.slice(0, 12).map(function (a) {
      return '<li><span>' + esc(a.name) + '</span><span class="why">' + fmtUsd(a.mcap) + ' · ' + a.ratio.toFixed(2) + '× TVL</span></li>';
    }).join('');
    document.getElementById('productList').innerHTML = D.products.slice(0, 12).map(function (a) {
      return '<li><span>' + esc(a.name) + '</span><span class="why">' + esc(a.reason) + '</span></li>';
    }).join('');
    var top = rows.slice(0, 12);
    document.getElementById('pretokenList').innerHTML = top.map(function (r) {
      return '<li><span>#' + r.rank + ' ' + esc(r.name) + '</span><span class="why">' + fmtUsd(r.implied) + '</span></li>';
    }).join('');
  }

  function renderMethod() {
    var v = D.validation;
    function x(logErr) { return '×' + Math.pow(10, logErr).toFixed(2); }
    document.getElementById('valueTests').textContent =
      'Held-out tests (leave-one-out, log10 error): curve on raw TVL ' + v.looCurveOnly.toFixed(3) + ' (' + x(v.looCurveOnly) + ' typical miss); ' +
      'shipped model ' + v.looFull.toFixed(3) + ' (' + x(v.looFull) + '); ' +
      'placebo with permuted growth and age ' + v.looPlacebo.toFixed(3) + ' (' + x(v.looPlacebo) + ') — ' +
      (v.looPlacebo > v.looFull ? 'worse than the real inputs, as required. ' : 'not worse, which would reject the terms. ') +
      'Per-category curves ' + v.looCategoryCurves.toFixed(3) + ' — fitted, tested, rejected. ' +
      'Walk-forward (fit on ' + v.walkForwardTrain + ' earlier-tracked anchors, scored on ' + v.walkForwardTest + ' later ones): shipped ' +
      v.walkForwardFull.toFixed(3) + ' vs raw curve ' + v.walkForwardCurveOnly.toFixed(3) + '.';
    document.getElementById('oddsTests').textContent =
      'Cross-validated Brier score ' + v.oddsBrierCv.toFixed(4) + ' against a base-rate Brier of ' +
      (v.oddsBaseRate * (1 - v.oddsBaseRate)).toFixed(4) + '; placebo ' + v.oddsBrierPlaceboCv.toFixed(4) + ' — ' +
      (v.oddsBrierPlaceboCv >= v.oddsBrierCv ? 'no improvement, as required.' : 'improves the score, which would reject the model.');
    var rel = '<table class="rel"><thead><tr><th>Predicted odds</th><th>Mean prediction</th><th>Observed share</th><th>n</th></tr></thead><tbody>' +
      v.reliability.map(function (b) {
        return '<tr><td>' + esc(b.bin) + '</td><td>' + fmtPct(b.predicted * 100, 0) + '</td><td>' + fmtPct(b.observed * 100, 0) + '</td><td>' + b.n + '</td></tr>';
      }).join('') + '</tbody></table>';
    document.getElementById('reliability').innerHTML = rel;
  }

  // ---- wiring ----
  function bind() {
    var cats = Array.from(new Set(rows.map(function (r) { return r.category; }).filter(Boolean))).sort();
    fillSelect('category', cats);
    var chains = Array.from(new Set(rows.flatMap(function (r) { return r.chains; }))).sort();
    fillSelect('chain', chains);
    document.getElementById('search').addEventListener('input', function (e) { state.search = e.target.value; renderBoard(); });
    document.getElementById('verdict').addEventListener('change', function (e) { state.verdict = e.target.value; renderBoard(); });
    document.getElementById('category').addEventListener('change', function (e) { state.category = e.target.value; renderBoard(); });
    document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
    document.getElementById('watchlistOnly').addEventListener('change', function (e) { state.watchlistOnly = e.target.checked; renderBoard(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
  }

  function applyHash() {
    var h = window.location.hash || '';
    var detail = h.match(/detail=([a-z0-9-]+)/i);
    var verdict = h.match(/verdict=(farm|watch|skip)/i);
    var sort = h.match(/sort=(rank|odds|ev|tvl|change7d)/i);
    if (verdict) {
      state.verdict = verdict[1].toLowerCase();
      document.getElementById('verdict').value = state.verdict;
    }
    if (h.indexOf('watchlist') !== -1) {
      state.watchlistOnly = true;
      document.getElementById('watchlistOnly').checked = true;
    }
    if (sort) {
      state.sort = sort[1].toLowerCase();
      document.getElementById('sort').value = state.sort;
    }
    renderBoard();
    if (detail) select(detail[1], false);
    else {
      var vis = visibleRows();
      if (vis.length > 0) select(vis[0].slug, false);
    }
    if (h.indexOf('plan') !== -1) {
      var panel = document.getElementById('detail');
      var headings = panel.querySelectorAll('h3');
      headings.forEach(function (hd) {
        if (hd.textContent.indexOf('Token odds') === 0) panel.scrollTop = hd.offsetTop - 12;
      });
    }
  }

  integrity();
  bind();
  renderLanes();
  renderMethod();
  applyHash();
})();
