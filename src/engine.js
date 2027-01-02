'use strict';
/*
 * CICATRIZ — motor puro de detecção de alterações semânticas.
 * Sem DOM, sem rede e sem dependências. Funciona no navegador e no Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CicatrizEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_ROWS = 5000;
  const MAX_COLS = 60;
  const EPS = 1e-9;

  function fail(message) { throw new Error(message); }
  function isMissing(v) { return v === null || v === undefined || (typeof v === 'string' && v.trim() === ''); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function round(v, digits) {
    const p = Math.pow(10, digits == null ? 4 : digits);
    return Math.round((Number(v) + Number.EPSILON) * p) / p;
  }
  function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; }
  function median(xs) {
    if (!xs.length) return null;
    const s = xs.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    return sorted[base + 1] === undefined ? sorted[base] : sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  function std(xs, avg) {
    if (xs.length < 2) return 0;
    const m = avg == null ? mean(xs) : avg;
    return Math.sqrt(xs.reduce((a, x) => a + Math.pow(x - m, 2), 0) / (xs.length - 1));
  }
  function entropy(freq) {
    let h = 0;
    Object.values(freq).forEach(p => { if (p > 0) h -= p * Math.log2(p); });
    return h;
  }
  function tvd(a, b) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    let sum = 0;
    keys.forEach(k => { sum += Math.abs((a[k] || 0) - (b[k] || 0)); });
    return sum / 2;
  }
  function frequencies(values) {
    const counts = {};
    values.forEach(v => { const k = String(v); counts[k] = (counts[k] || 0) + 1; });
    const total = values.length || 1;
    const freq = {};
    Object.keys(counts).forEach(k => { freq[k] = counts[k] / total; });
    return { counts, freq };
  }
  function dominant(freq) {
    let best = null;
    Object.keys(freq).forEach(k => { if (!best || freq[k] > freq[best]) best = k; });
    return best;
  }
  function pearson(pairs) {
    if (pairs.length < 3) return null;
    const mx = mean(pairs.map(p => p[0]));
    const my = mean(pairs.map(p => p[1]));
    let num = 0, dx = 0, dy = 0;
    pairs.forEach(([x, y]) => { num += (x - mx) * (y - my); dx += Math.pow(x - mx, 2); dy += Math.pow(y - my, 2); });
    if (dx <= EPS || dy <= EPS) return null;
    return num / Math.sqrt(dx * dy);
  }
  function ksStatistic(a, b) {
    if (!a.length || !b.length) return null;
    const xs = [...new Set([...a, ...b])].sort((x, y) => x - y);
    const sa = a.slice().sort((x, y) => x - y);
    const sb = b.slice().sort((x, y) => x - y);
    let ia = 0, ib = 0, max = 0;
    xs.forEach(x => {
      while (ia < sa.length && sa[ia] <= x) ia++;
      while (ib < sb.length && sb[ib] <= x) ib++;
      max = Math.max(max, Math.abs(ia / sa.length - ib / sb.length));
    });
    return max;
  }

  function parseNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string') return null;
    let s = value.trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
    if (!s) return null;
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');
    if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  function parseDate(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
    if (typeof value !== 'string') return null;
    const s = value.trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
      return Number.isNaN(d.getTime()) ? null : d;
    }
    m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) {
      const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
      return Number.isNaN(d.getTime()) ? null : d;
    }
    return null;
  }
  function parseBoolean(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value !== 'string') return null;
    const s = value.trim().toLowerCase();
    if (['true', 'sim', 's', 'yes', 'y'].includes(s)) return true;
    if (['false', 'não', 'nao', 'n', 'no'].includes(s)) return false;
    return null;
  }
  function normalizeCategory(value) {
    const b = parseBoolean(value);
    if (b !== null) return b ? 'true' : 'false';
    const n = parseNumber(value);
    if (n !== null && Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
    return String(value).trim().replace(/\s+/g, ' ');
  }

  function detectDelimiter(firstLine) {
    const candidates = [';', ',', '\t', '|'];
    let best = ',', bestCount = -1;
    candidates.forEach(d => {
      let count = 0, quoted = false;
      for (let i = 0; i < firstLine.length; i++) {
        if (firstLine[i] === '"') quoted = !quoted;
        else if (!quoted && firstLine[i] === d) count++;
      }
      if (count > bestCount) { best = d; bestCount = count; }
    });
    return best;
  }
  function parseCsv(text, label) {
    const firstLine = text.split(/\r?\n/).find(line => line.trim() !== '') || '';
    const delimiter = detectDelimiter(firstLine);
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else quoted = false;
        } else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === delimiter) { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some(v => String(v).trim() !== '')) rows.push(row);
        row = [];
      } else field += ch;
    }
    if (quoted) fail(label + ': CSV com aspas não fechadas.');
    row.push(field);
    if (row.some(v => String(v).trim() !== '')) rows.push(row);
    if (rows.length < 2) fail(label + ': informe cabeçalho e pelo menos uma linha de dados.');
    const headers = rows[0].map(h => String(h).trim());
    validateHeaders(headers, label);
    return rows.slice(1).map((values, idx) => {
      if (values.length !== headers.length) {
        fail(label + ': linha ' + (idx + 2) + ' tem ' + values.length + ' campos; esperado ' + headers.length + '.');
      }
      const obj = {};
      headers.forEach((h, i) => { obj[h] = values[i].trim(); });
      return obj;
    });
  }
  function validateHeaders(headers, label) {
    if (!headers.length || headers.some(h => !h)) fail(label + ': cabeçalho vazio ou coluna sem nome.');
    if (headers.length > MAX_COLS) fail(label + ': limite de ' + MAX_COLS + ' colunas excedido.');
    const seen = new Set();
    headers.forEach(h => {
      if (seen.has(h)) fail(label + ': coluna duplicada “' + h + '”.');
      seen.add(h);
    });
  }
  function parseDataset(text, label) {
    const name = label || 'Dados';
    if (typeof text !== 'string' || text.trim() === '') fail(name + ': conteúdo vazio.');
    let rows;
    const trimmed = text.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      let parsed;
      try { parsed = JSON.parse(trimmed); } catch (e) { fail(name + ': JSON inválido — ' + e.message); }
      rows = Array.isArray(parsed) ? parsed : (parsed.rows || parsed.data || parsed.registros);
      if (!Array.isArray(rows)) fail(name + ': JSON deve ser uma lista de objetos ou conter rows/data/registros.');
    } else {
      rows = parseCsv(trimmed, name);
    }
    if (!rows.length) fail(name + ': nenhuma linha de dados.');
    if (rows.length > MAX_ROWS) fail(name + ': limite de ' + MAX_ROWS + ' linhas excedido.');
    rows.forEach((row, i) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) fail(name + ': linha ' + (i + 1) + ' não é um objeto.');
    });
    const headers = [];
    rows.forEach(row => Object.keys(row).forEach(k => { if (!headers.includes(k)) headers.push(k); }));
    validateHeaders(headers, name);
    const normalized = rows.map(row => {
      const out = {};
      headers.forEach(h => { out[h] = Object.prototype.hasOwnProperty.call(row, h) ? row[h] : null; });
      return out;
    });
    return { headers, rows: normalized };
  }

  function inferType(values) {
    const present = values.filter(v => !isMissing(v));
    if (!present.length) return 'vazio';
    const ratio = fn => present.filter(v => fn(v) !== null).length / present.length;
    if (ratio(parseDate) >= 0.9) return 'data';
    if (ratio(parseBoolean) >= 0.9) return 'booleano';
    if (ratio(parseNumber) >= 0.9) {
      const distinct = new Set(present.map(v => String(parseNumber(v)))).size;
      const integers = present.every(v => Number.isInteger(parseNumber(v)));
      // Códigos inteiros de baixa cardinalidade são tratados também como categoria.
      if (integers && distinct <= 12 && present.length >= distinct * 3) return 'codigo';
      return 'numero';
    }
    return 'categoria';
  }
  function columnValues(dataset, column) { return dataset.rows.map(r => r[column]); }
  function numericValues(dataset, column) {
    return columnValues(dataset, column).map(parseNumber).filter(v => v !== null);
  }
  function categoryValues(dataset, column) {
    return columnValues(dataset, column).filter(v => !isMissing(v)).map(normalizeCategory);
  }
  function dateValues(dataset, column) {
    return columnValues(dataset, column).map(parseDate).filter(Boolean);
  }
  function profileColumn(dataset, column) {
    const values = columnValues(dataset, column);
    const present = values.filter(v => !isMissing(v));
    const type = inferType(values);
    const profile = {
      name: column,
      type,
      rows: values.length,
      missing: values.length - present.length,
      missingRate: values.length ? (values.length - present.length) / values.length : 0,
      distinct: new Set(present.map(v => normalizeCategory(v))).size
    };
    if (type === 'numero' || type === 'codigo') {
      const nums = numericValues(dataset, column);
      const sorted = nums.slice().sort((a, b) => a - b);
      profile.numeric = {
        count: nums.length, mean: mean(nums), median: median(nums), std: std(nums),
        min: sorted.length ? sorted[0] : null, max: sorted.length ? sorted[sorted.length - 1] : null,
        q1: quantile(sorted, 0.25), q3: quantile(sorted, 0.75)
      };
    }
    if (type === 'categoria' || type === 'booleano' || type === 'codigo') {
      const f = frequencies(categoryValues(dataset, column));
      profile.counts = f.counts;
      profile.frequencies = f.freq;
      profile.entropy = entropy(f.freq);
      profile.dominant = dominant(f.freq);
    }
    if (type === 'data') {
      const dates = dateValues(dataset, column);
      const times = dates.map(d => d.getTime()).sort((a, b) => a - b);
      const weekday = frequencies(dates.map(d => String(d.getUTCDay())));
      const hour = frequencies(dates.map(d => String(d.getUTCHours())));
      profile.temporal = {
        count: dates.length,
        min: times.length ? new Date(times[0]).toISOString() : null,
        max: times.length ? new Date(times[times.length - 1]).toISOString() : null,
        medianTime: median(times),
        weekdayFrequencies: weekday.freq,
        hourFrequencies: hour.freq,
        monotonicRate: monotonicRate(dates)
      };
    }
    profile.uniqueRate = present.length ? profile.distinct / present.length : 0;
    return profile;
  }
  function monotonicRate(dates) {
    if (dates.length < 2) return 1;
    let ok = 0;
    for (let i = 1; i < dates.length; i++) if (dates[i].getTime() >= dates[i - 1].getTime()) ok++;
    return ok / (dates.length - 1);
  }

  function compareSchema(before, after, beforeProfiles, afterProfiles) {
    const added = after.headers.filter(h => !before.headers.includes(h));
    const removed = before.headers.filter(h => !after.headers.includes(h));
    const common = before.headers.filter(h => after.headers.includes(h));
    const typeChanges = common
      .filter(h => beforeProfiles[h].type !== afterProfiles[h].type)
      .map(h => ({ column: h, before: beforeProfiles[h].type, after: afterProfiles[h].type }));
    const orderChanged = common.some((h, i) => after.headers.filter(x => before.headers.includes(x))[i] !== h);
    const changed = added.length > 0 || removed.length > 0 || typeChanges.length > 0;
    let severity = 0;
    severity += Math.min(0.65, (added.length + removed.length) * 0.28);
    severity += Math.min(0.5, typeChanges.length * 0.25);
    if (orderChanged) severity += 0.05;
    return { added, removed, common, typeChanges, orderChanged, changed, severity: clamp(severity, 0, 1) };
  }

  function compareColumn(name, beforeDataset, afterDataset, bp, ap) {
    const result = {
      name, beforeType: bp.type, afterType: ap.type,
      missingBefore: round(bp.missingRate), missingAfter: round(ap.missingRate),
      distinctBefore: bp.distinct, distinctAfter: ap.distinct,
      severity: 0, signals: []
    };
    const missingDelta = Math.abs(ap.missingRate - bp.missingRate);
    if (missingDelta >= 0.05) {
      result.signals.push({ kind: 'ausencia', severity: clamp(missingDelta * 1.6, 0, 1),
        text: 'Ausência mudou de ' + pct(bp.missingRate) + ' para ' + pct(ap.missingRate) + '.' });
    }
    if (bp.frequencies && ap.frequencies) {
      const distance = tvd(bp.frequencies, ap.frequencies);
      const newValues = Object.keys(ap.frequencies).filter(k => !(k in bp.frequencies));
      const goneValues = Object.keys(bp.frequencies).filter(k => !(k in ap.frequencies));
      result.frequencyDistance = round(distance);
      result.beforeFrequencies = roundedMap(bp.frequencies);
      result.afterFrequencies = roundedMap(ap.frequencies);
      result.dominantBefore = bp.dominant;
      result.dominantAfter = ap.dominant;
      result.newValues = newValues;
      result.disappearedValues = goneValues;
      if (distance >= 0.08) result.signals.push({ kind: 'frequencia', severity: clamp(distance * 1.25, 0, 1),
        text: 'Distribuição de valores mudou (distância ' + round(distance, 3) + ').' });
      if (bp.dominant !== ap.dominant && (bp.frequencies[bp.dominant] || 0) >= 0.35) {
        result.signals.push({ kind: 'dominante', severity: 0.72,
          text: 'Valor dominante mudou de “' + bp.dominant + '” para “' + ap.dominant + '”.' });
      }
      if (newValues.length || goneValues.length) {
        result.signals.push({ kind: 'dominio', severity: clamp(0.35 + 0.15 * (newValues.length + goneValues.length), 0, 1),
          text: 'Domínio mudou: novos [' + newValues.join(', ') + '], desaparecidos [' + goneValues.join(', ') + '].' });
      }
    }
    if (bp.numeric && ap.numeric) {
      const bNums = numericValues(beforeDataset, name);
      const aNums = numericValues(afterDataset, name);
      const ks = ksStatistic(bNums, aNums);
      const scale = bp.numeric.median && ap.numeric.median ? ap.numeric.median / bp.numeric.median : null;
      const pooled = Math.sqrt((Math.pow(bp.numeric.std || 0, 2) + Math.pow(ap.numeric.std || 0, 2)) / 2) || 1;
      const meanShift = Math.abs((ap.numeric.mean || 0) - (bp.numeric.mean || 0)) / pooled;
      result.numeric = {
        meanBefore: round(bp.numeric.mean), meanAfter: round(ap.numeric.mean),
        medianBefore: round(bp.numeric.median), medianAfter: round(ap.numeric.median),
        stdBefore: round(bp.numeric.std), stdAfter: round(ap.numeric.std),
        minBefore: bp.numeric.min, maxBefore: bp.numeric.max,
        minAfter: ap.numeric.min, maxAfter: ap.numeric.max,
        ks: round(ks), medianRatio: scale == null ? null : round(scale, 6), standardizedMeanShift: round(meanShift)
      };
      if (ks >= 0.12) result.signals.push({ kind: 'distribuicao-numerica', severity: clamp(ks * 1.15, 0, 1),
        text: 'Distribuição numérica mudou (KS ' + round(ks, 3) + '; mediana ' + fmt(bp.numeric.median) + ' → ' + fmt(ap.numeric.median) + ').' });
      if (scale && isScaleRatio(scale)) result.signals.push({ kind: 'escala', severity: 0.9,
        text: 'Mediana multiplicou por aproximadamente ' + round(scale, 4) + ', padrão compatível com troca de unidade/escala.' });
    }
    if (bp.temporal && ap.temporal) {
      const weekdayDistance = tvd(bp.temporal.weekdayFrequencies, ap.temporal.weekdayFrequencies);
      const hourDistance = tvd(bp.temporal.hourFrequencies, ap.temporal.hourFrequencies);
      result.temporal = {
        weekdayDistance: round(weekdayDistance), hourDistance: round(hourDistance),
        medianShiftDays: round(((ap.temporal.medianTime || 0) - (bp.temporal.medianTime || 0)) / 86400000, 3),
        monotonicBefore: round(bp.temporal.monotonicRate), monotonicAfter: round(ap.temporal.monotonicRate)
      };
      if (weekdayDistance >= 0.18) result.signals.push({ kind: 'padrao-semanal', severity: clamp(weekdayDistance, 0, 1),
        text: 'Padrão por dia da semana mudou (distância ' + round(weekdayDistance, 3) + ').' });
      if (hourDistance >= 0.25) result.signals.push({ kind: 'padrao-horario', severity: clamp(hourDistance, 0, 1),
        text: 'Padrão por hora mudou (distância ' + round(hourDistance, 3) + '), possível deslocamento de fuso/registro.' });
    }
    result.severity = result.signals.length
      ? clamp(1 - result.signals.reduce((acc, s) => acc * (1 - s.severity * 0.72), 1), 0, 1)
      : 0;
    result.severity = round(result.severity);
    return result;
  }
  function isScaleRatio(scale) {
    return [0.001, 0.01, 0.1, 10, 100, 1000].some(target => Math.abs(scale / target - 1) <= 0.08);
  }
  function roundedMap(map) {
    const out = {};
    Object.keys(map).sort().forEach(k => { out[k] = round(map[k]); });
    return out;
  }
  function pct(v) { return round(v * 100, 1) + '%'; }
  function fmt(v) { return v == null ? '—' : String(round(v, 3)); }

  function conditionalProfiles(dataset, groupColumn, targetColumn) {
    const groups = {};
    dataset.rows.forEach(row => {
      if (isMissing(row[groupColumn]) || isMissing(row[targetColumn])) return;
      const g = normalizeCategory(row[groupColumn]);
      const t = normalizeCategory(row[targetColumn]);
      groups[g] = groups[g] || { count: 0, counts: {} };
      groups[g].count++;
      groups[g].counts[t] = (groups[g].counts[t] || 0) + 1;
    });
    Object.values(groups).forEach(group => {
      group.frequencies = {};
      Object.keys(group.counts).forEach(k => { group.frequencies[k] = group.counts[k] / group.count; });
      group.dominant = dominant(group.frequencies);
      group.purity = group.frequencies[group.dominant] || 0;
    });
    return groups;
  }
  function permutations(items) {
    if (items.length <= 1) return [items.slice()];
    const out = [];
    items.forEach((item, i) => {
      const rest = items.slice(0, i).concat(items.slice(i + 1));
      permutations(rest).forEach(p => out.push([item].concat(p)));
    });
    return out;
  }
  function bestLabelPermutation(beforeFreq, afterFreq) {
    const labels = [...new Set([...Object.keys(beforeFreq), ...Object.keys(afterFreq)])];
    if (labels.length < 2 || labels.length > 7) return null;
    let best = null;
    permutations(labels).forEach(perm => {
      const mapped = {};
      labels.forEach((label, i) => { mapped[label] = afterFreq[perm[i]] || 0; });
      const distance = tvd(beforeFreq, mapped);
      const mapping = {};
      labels.forEach((label, i) => { if (label !== perm[i]) mapping[perm[i]] = label; });
      if (!best || distance < best.distance) best = { distance, mapping, changed: Object.keys(mapping).length };
    });
    return best;
  }
  function compareCategoricalRelation(before, after, a, b) {
    const bp = conditionalProfiles(before, a, b);
    const ap = conditionalProfiles(after, a, b);
    const groups = [...new Set([...Object.keys(bp), ...Object.keys(ap)])];
    if (groups.length < 2 || groups.length > 12) return null;
    let weighted = 0, total = 0, dominantChanges = [];
    groups.forEach(g => {
      const weight = Math.max(bp[g] ? bp[g].count : 0, ap[g] ? ap[g].count : 0);
      const distance = tvd(bp[g] ? bp[g].frequencies : {}, ap[g] ? ap[g].frequencies : {});
      weighted += distance * weight;
      total += weight;
      if (bp[g] && ap[g] && bp[g].dominant !== ap[g].dominant && bp[g].purity >= 0.55) {
        dominantChanges.push({ group: g, before: bp[g].dominant, after: ap[g].dominant,
          purityBefore: round(bp[g].purity), purityAfter: round(ap[g].purity) });
      }
    });
    const distance = total ? weighted / total : 0;
    return {
      kind: 'categoria-categoria', columns: [a, b], distance: round(distance),
      severity: round(clamp(distance * 1.2 + dominantChanges.length * 0.12, 0, 1)),
      dominantChanges,
      text: 'Relação ' + a + ' → ' + b + ' mudou (distância condicional ' + round(distance, 3) + ')' +
        (dominantChanges.length ? '; mapeamentos dominantes viraram em ' + dominantChanges.map(x => x.group + ': ' + x.before + '→' + x.after).join(', ') + '.' : '.')
    };
  }
  function groupNumericProfiles(dataset, groupColumn, numericColumn) {
    const groups = {};
    dataset.rows.forEach(row => {
      const n = parseNumber(row[numericColumn]);
      if (isMissing(row[groupColumn]) || n === null) return;
      const g = normalizeCategory(row[groupColumn]);
      groups[g] = groups[g] || [];
      groups[g].push(n);
    });
    const out = {};
    Object.keys(groups).forEach(g => {
      out[g] = { count: groups[g].length, mean: mean(groups[g]), median: median(groups[g]), std: std(groups[g]) };
    });
    return out;
  }
  function compareGroupNumericRelation(before, after, groupColumn, numericColumn) {
    const bp = groupNumericProfiles(before, groupColumn, numericColumn);
    const ap = groupNumericProfiles(after, groupColumn, numericColumn);
    const groups = Object.keys(bp).filter(g => ap[g]);
    if (groups.length < 2 || groups.length > 12) return null;
    // Centraliza cada período: uma mudança global de composição/sazonalidade
    // desloca todos os grupos juntos e não deve parecer inversão de código.
    // O que importa semanticamente é o perfil relativo de cada grupo.
    const beforeOverall = mean(numericValues(before, numericColumn));
    const afterOverall = mean(numericValues(after, numericColumn));
    const beforeProfile = {}, afterProfile = {};
    groups.forEach(g => {
      beforeProfile[g] = bp[g].mean - beforeOverall;
      afterProfile[g] = ap[g].mean - afterOverall;
    });
    const profileScale = Math.max(
      std(groups.map(g => beforeProfile[g])),
      std(groups.map(g => afterProfile[g])),
      std(numericValues(before, numericColumn).concat(numericValues(after, numericColumn))) * 0.35,
      EPS
    );
    const scale = profileScale;
    const direct = mean(groups.map(g => Math.abs(afterProfile[g] - beforeProfile[g]) / scale));
    let best = null;
    if (groups.length <= 7) {
      permutations(groups).forEach(perm => {
        const distance = mean(groups.map((g, i) => Math.abs(afterProfile[perm[i]] - beforeProfile[g]) / scale));
        const mapping = {};
        groups.forEach((g, i) => { if (g !== perm[i]) mapping[perm[i]] = g; });
        if (!best || distance < best.distance) best = { distance, mapping, changed: Object.keys(mapping).length };
      });
    }
    const beforeOrder = groups.slice().sort((x, y) => bp[y].mean - bp[x].mean);
    const afterOrder = groups.slice().sort((x, y) => ap[y].mean - ap[x].mean);
    const rankReversed = groups.length === 2 && beforeOrder[0] !== afterOrder[0] &&
      Math.abs(bp[groups[0]].mean - bp[groups[1]].mean) / scale >= 0.18 &&
      Math.abs(ap[groups[0]].mean - ap[groups[1]].mean) / scale >= 0.18;
    const swapEvidence = best && best.changed >= 2 && direct >= 0.22 && best.distance <= direct * 0.45;
    return {
      kind: 'categoria-numero', columns: [groupColumn, numericColumn],
      distance: round(clamp(direct, 0, 1)),
      severity: round(clamp(direct * 1.25 + (rankReversed ? 0.25 : 0), 0, 1)),
      groupMeansBefore: mapValues(bp, v => round(v.mean)),
      groupMeansAfter: mapValues(ap, v => round(v.mean)),
      rankReversed, swapEvidence: !!swapEvidence,
      suggestedMapping: swapEvidence ? best.mapping : null,
      text: 'Médias de ' + numericColumn + ' por ' + groupColumn + ' mudaram' +
        (rankReversed ? ' e a ordem dos grupos inverteu' : '') +
        ' (antes ' + JSON.stringify(mapValues(bp, v => round(v.mean, 2))) +
        '; depois ' + JSON.stringify(mapValues(ap, v => round(v.mean, 2))) + ').'
    };
  }
  function mapValues(obj, fn) {
    const out = {};
    Object.keys(obj).sort().forEach(k => { out[k] = fn(obj[k]); });
    return out;
  }
  function compareNumericRelation(before, after, a, b) {
    function pairs(dataset) {
      return dataset.rows.map(r => [parseNumber(r[a]), parseNumber(r[b])])
        .filter(p => p[0] !== null && p[1] !== null);
    }
    const bp = pairs(before), ap = pairs(after);
    const bc = pearson(bp), ac = pearson(ap);
    if (bc === null || ac === null) return null;
    const delta = Math.abs(ac - bc);
    const signFlip = Math.sign(bc) !== Math.sign(ac) && Math.abs(bc) >= 0.35 && Math.abs(ac) >= 0.35;
    function ratioStats(ps) {
      const ratios = ps.filter(p => Math.abs(p[0]) > EPS).map(p => p[1] / p[0]);
      const med = median(ratios);
      const mad = median(ratios.map(r => Math.abs(r - med)));
      return { median: med, dispersion: med ? Math.abs(mad / med) : null };
    }
    const br = ratioStats(bp), ar = ratioStats(ap);
    const ratioShift = br.median && ar.median ? Math.abs(Math.log(Math.abs(ar.median / br.median))) : 0;
    return {
      kind: 'numero-numero', columns: [a, b],
      correlationBefore: round(bc), correlationAfter: round(ac), correlationDelta: round(delta),
      ratioBefore: round(br.median), ratioAfter: round(ar.median),
      signFlip,
      severity: round(clamp(delta * 0.72 + (signFlip ? 0.35 : 0) + clamp(ratioShift, 0, 1) * 0.25, 0, 1)),
      text: 'Correlação ' + a + ' × ' + b + ': ' + round(bc, 3) + ' → ' + round(ac, 3) +
        (signFlip ? ' (sinal invertido)' : '') + '; razão mediana ' + fmt(br.median) + ' → ' + fmt(ar.median) + '.'
    };
  }
  function compareRelations(before, after, common, beforeProfiles, afterProfiles) {
    const relations = [];
    const categorical = common.filter(c => ['categoria', 'booleano', 'codigo'].includes(beforeProfiles[c].type) &&
      ['categoria', 'booleano', 'codigo'].includes(afterProfiles[c].type) && beforeProfiles[c].distinct <= 12);
    const numeric = common.filter(c => ['numero', 'codigo'].includes(beforeProfiles[c].type) &&
      ['numero', 'codigo'].includes(afterProfiles[c].type) &&
      beforeProfiles[c].uniqueRate < 0.85 && afterProfiles[c].uniqueRate < 0.85);
    for (let i = 0; i < categorical.length; i++) {
      for (let j = 0; j < categorical.length; j++) {
        if (i === j) continue;
        const rel = compareCategoricalRelation(before, after, categorical[i], categorical[j]);
        if (rel && rel.severity >= 0.12) relations.push(rel);
      }
    }
    categorical.forEach(group => numeric.forEach(num => {
      if (group === num) return;
      const rel = compareGroupNumericRelation(before, after, group, num);
      if (rel && rel.severity >= 0.12) relations.push(rel);
    }));
    for (let i = 0; i < numeric.length; i++) {
      for (let j = i + 1; j < numeric.length; j++) {
        const rel = compareNumericRelation(before, after, numeric[i], numeric[j]);
        if (rel && rel.severity >= 0.12) relations.push(rel);
      }
    }
    return relations.sort((a, b) => b.severity - a.severity).slice(0, 40);
  }

  function functionalDependency(dataset, a, b) {
    const groups = conditionalProfiles(dataset, a, b);
    const total = Object.values(groups).reduce((s, g) => s + g.count, 0);
    if (!total) return null;
    const purity = Object.values(groups).reduce((s, g) => s + g.count * g.purity, 0) / total;
    return { purity, groups: Object.keys(groups).length };
  }
  function compareInvariants(before, after, common, beforeProfiles, afterProfiles) {
    const invariants = [];
    common.forEach(column => {
      const bp = beforeProfiles[column], ap = afterProfiles[column];
      if (bp.uniqueRate >= 0.9 || ap.uniqueRate >= 0.9) {
        const delta = Math.abs(ap.uniqueRate - bp.uniqueRate);
        invariants.push({
          kind: 'unicidade', columns: [column], before: round(bp.uniqueRate), after: round(ap.uniqueRate),
          broken: delta >= 0.18, severity: round(clamp(delta * 1.5, 0, 1)),
          text: 'Unicidade de ' + column + ': ' + pct(bp.uniqueRate) + ' → ' + pct(ap.uniqueRate) + '.'
        });
      }
      if (bp.numeric && ap.numeric && bp.type === 'numero') {
        const below = numericValues(after, column).filter(v => v < bp.numeric.min).length;
        const above = numericValues(after, column).filter(v => v > bp.numeric.max).length;
        const total = Math.max(1, numericValues(after, column).length);
        const outsideRate = (below + above) / total;
        if (outsideRate >= 0.03) invariants.push({
          kind: 'faixa', columns: [column], before: [bp.numeric.min, bp.numeric.max],
          after: [ap.numeric.min, ap.numeric.max], outsideRate: round(outsideRate),
          broken: outsideRate >= 0.2, severity: round(clamp(outsideRate * 1.4, 0, 1)),
          text: pct(outsideRate) + ' dos valores novos de ' + column + ' estão fora da faixa anterior [' +
            fmt(bp.numeric.min) + ', ' + fmt(bp.numeric.max) + '].'
        });
        if (bp.numeric.min >= 0 && ap.numeric.min < 0) invariants.push({
          kind: 'sinal', columns: [column], broken: true, severity: 0.85,
          text: column + ' era não negativo e passou a ter valor negativo.'
        });
      }
      if (bp.frequencies && ap.frequencies) {
        const newValues = Object.keys(ap.frequencies).filter(k => !(k in bp.frequencies));
        if (newValues.length) invariants.push({
          kind: 'dominio-permitido', columns: [column], broken: true,
          severity: round(clamp(0.45 + newValues.length * 0.15, 0, 1)),
          text: column + ' ganhou valores fora do domínio anterior: ' + newValues.join(', ') + '.'
        });
      }
    });
    const categorical = common.filter(c => ['categoria', 'booleano', 'codigo'].includes(beforeProfiles[c].type) && beforeProfiles[c].distinct <= 12);
    for (let i = 0; i < categorical.length; i++) {
      for (let j = 0; j < categorical.length; j++) {
        if (i === j) continue;
        const bd = functionalDependency(before, categorical[i], categorical[j]);
        const ad = functionalDependency(after, categorical[i], categorical[j]);
        if (!bd || !ad) continue;
        const delta = bd.purity - ad.purity;
        if (bd.purity >= 0.82 && delta >= 0.12) invariants.push({
          kind: 'dependencia-funcional', columns: [categorical[i], categorical[j]],
          before: round(bd.purity), after: round(ad.purity), broken: delta >= 0.25,
          severity: round(clamp(delta * 1.8, 0, 1)),
          text: 'Dependência ' + categorical[i] + ' → ' + categorical[j] + ' enfraqueceu: pureza ' +
            round(bd.purity, 3) + ' → ' + round(ad.purity, 3) + '.'
        });
      }
    }
    return invariants.sort((a, b) => b.severity - a.severity).slice(0, 40);
  }

  function buildHypotheses(columns, relations, beforeProfiles, afterProfiles) {
    const hypotheses = [];
    columns.forEach(column => {
      const bp = beforeProfiles[column.name], ap = afterProfiles[column.name];
      if (bp.frequencies && ap.frequencies) {
        const direct = tvd(bp.frequencies, ap.frequencies);
        const best = bestLabelPermutation(bp.frequencies, ap.frequencies);
        const relationSwap = relations.find(r => r.kind === 'categoria-numero' && r.columns[0] === column.name && r.swapEvidence);
        if (best && best.changed >= 2 && direct >= 0.18 && best.distance <= direct * 0.45) {
          hypotheses.push({
            kind: 'troca-de-codigos', columns: [column.name], confidence: round(clamp(0.55 + (direct - best.distance), 0, 0.96)),
            mapping: best.mapping,
            text: 'Possível troca de códigos em ' + column.name + ': remapear ' + JSON.stringify(best.mapping) +
              ' reduz a distância de frequências de ' + round(direct, 3) + ' para ' + round(best.distance, 3) + '.'
          });
        } else if (relationSwap) {
          hypotheses.push({
            kind: Object.keys(bp.frequencies).length === 2 ? 'inversao-de-codigos' : 'troca-de-codigos',
            columns: relationSwap.columns,
            confidence: round(clamp(0.62 + relationSwap.severity * 0.3, 0, 0.96)),
            mapping: relationSwap.suggestedMapping,
            text: 'Possível ' + (Object.keys(bp.frequencies).length === 2 ? 'inversão' : 'troca') + ' de códigos em ' + column.name + ': o comportamento de ' + relationSwap.columns[1] +
              ' trocou de grupo; mapeamento sugerido ' + JSON.stringify(relationSwap.suggestedMapping) + '.'
          });
        }
        const labels = Object.keys(bp.frequencies);
        if (labels.length === 2 && bp.dominant !== ap.dominant && direct >= 0.25) {
          hypotheses.push({
            kind: 'inversao-binaria', columns: [column.name], confidence: round(clamp(0.5 + direct * 0.45, 0, 0.94)),
            mapping: { [labels[0]]: labels[1], [labels[1]]: labels[0] },
            text: 'Possível inversão binária em ' + column.name + ': dominante ' + bp.dominant + ' → ' + ap.dominant + '.'
          });
        }
      }
      if (column.numeric && column.numeric.medianRatio && isScaleRatio(column.numeric.medianRatio)) {
        hypotheses.push({
          kind: 'troca-de-unidade', columns: [column.name], confidence: 0.9,
          factor: column.numeric.medianRatio,
          text: 'Possível troca de unidade/escala em ' + column.name + ' por fator aproximado ' + column.numeric.medianRatio + '.'
        });
      }
      if (column.temporal && Math.abs(column.temporal.hourDistance) >= 0.3) {
        hypotheses.push({
          kind: 'deslocamento-temporal', columns: [column.name], confidence: round(clamp(0.45 + column.temporal.hourDistance * 0.5, 0, 0.9)),
          text: 'Possível deslocamento de horário/fuso em ' + column.name + '; confira a hora de registro antes de concluir ruptura de negócio.'
        });
      }
    });
    relations.filter(r => r.signFlip).forEach(r => hypotheses.push({
      kind: 'inversao-de-relacao', columns: r.columns, confidence: round(clamp(0.55 + r.severity * 0.35, 0, 0.95)),
      text: 'Relação entre ' + r.columns[0] + ' e ' + r.columns[1] + ' inverteu o sinal da correlação.'
    }));
    return hypotheses.sort((a, b) => b.confidence - a.confidence).slice(0, 20);
  }

  function componentScore(items, fallback) {
    if (!items.length) return fallback || 0;
    const sorted = items.slice().sort((a, b) => b - a);
    const top = sorted.slice(0, Math.min(5, sorted.length));
    return clamp(0.65 * top[0] + 0.35 * mean(top), 0, 1);
  }
  function analyze(beforeText, afterText) {
    const before = parseDataset(beforeText, 'Antes');
    const after = parseDataset(afterText, 'Depois');
    if (before.rows.length < 5 || after.rows.length < 5) {
      fail('Use pelo menos 5 linhas em cada período para comparar distribuições com alguma estabilidade.');
    }
    const beforeProfiles = {}, afterProfiles = {};
    before.headers.forEach(h => { beforeProfiles[h] = profileColumn(before, h); });
    after.headers.forEach(h => { afterProfiles[h] = profileColumn(after, h); });
    const schema = compareSchema(before, after, beforeProfiles, afterProfiles);
    const columns = schema.common.map(h => compareColumn(h, before, after, beforeProfiles[h], afterProfiles[h]));
    const relations = compareRelations(before, after, schema.common, beforeProfiles, afterProfiles);
    const invariants = compareInvariants(before, after, schema.common, beforeProfiles, afterProfiles);
    const hypotheses = buildHypotheses(columns, relations, beforeProfiles, afterProfiles);

    const distribution = componentScore(columns.map(c => c.severity));
    const relationScore = componentScore(relations.map(r => r.severity));
    const invariantScore = componentScore(invariants.map(i => i.severity));
    const temporalSignals = columns.flatMap(c => c.signals.filter(s => s.kind.startsWith('padrao-')).map(s => s.severity));
    const temporal = componentScore(temporalSignals);
    const hypothesisBoost = hypotheses.length ? Math.max(...hypotheses.map(h => h.confidence)) * 0.12 : 0;

    // Distribuição sozinha pode ser sazonalidade. Ruptura semântica exige
    // também relação/invariante quebrada ou hipótese forte de remapeamento.
    let total = 100 * (
      schema.severity * 0.16 +
      distribution * 0.24 +
      relationScore * 0.34 +
      invariantScore * 0.18 +
      temporal * 0.08
    ) + hypothesisBoost * 100 * 0.35;
    if (!schema.changed && relationScore < 0.22 && invariantScore < 0.22 && !hypotheses.length) {
      total = Math.min(total, 34);
    }
    total = round(clamp(total, 0, 100), 1);
    const classification = schema.changed && total >= 35
      ? 'schema e significado sob suspeita'
      : total >= 55 ? 'provável ruptura semântica'
      : total >= 35 ? 'atenção: mudança relevante'
      : total >= 18 ? 'mudança leve, compatível com variação/sazonalidade'
      : 'sem ruptura detectada';

    const findings = [];
    if (schema.changed) findings.push({
      severity: round(schema.severity), kind: 'schema',
      text: 'Schema mudou: adicionadas [' + schema.added.join(', ') + '], removidas [' + schema.removed.join(', ') +
        '], tipos alterados [' + schema.typeChanges.map(x => x.column + ' ' + x.before + '→' + x.after).join(', ') + '].'
    });
    columns.forEach(c => c.signals.forEach(s => findings.push({ severity: round(s.severity), kind: s.kind, column: c.name, text: c.name + ': ' + s.text })));
    relations.slice(0, 12).forEach(r => findings.push({ severity: r.severity, kind: r.kind, columns: r.columns, text: r.text }));
    invariants.slice(0, 12).forEach(i => findings.push({ severity: i.severity, kind: i.kind, columns: i.columns, text: i.text }));
    findings.sort((a, b) => b.severity - a.severity);

    return {
      summary: {
        rowsBefore: before.rows.length, rowsAfter: after.rows.length,
        columnsBefore: before.headers.length, columnsAfter: after.headers.length,
        commonColumns: schema.common.length,
        schemaChanged: schema.changed,
        classification
      },
      score: {
        total, classification,
        components: {
          schema: round(schema.severity * 100, 1),
          distribuicao: round(distribution * 100, 1),
          relacoes: round(relationScore * 100, 1),
          invariantes: round(invariantScore * 100, 1),
          temporal: round(temporal * 100, 1)
        },
        explanation: 'Score ponderado: relações 34%, distribuições 24%, invariantes 18%, schema 16%, temporal 8%, com reforço limitado quando há hipótese forte de troca/inversão. Distribuição isolada é limitada para não confundir sazonalidade com ruptura.'
      },
      schema, columns, relations, invariants, hypotheses,
      findings: findings.slice(0, 40),
      limits: [
        'Mudança de distribuição nem sempre é mudança semântica.',
        'O motor aponta evidências e hipóteses; não prova a causa nem substitui o dicionário de dados.',
        'Amostras pequenas, coleta enviesada ou mudança real de negócio podem gerar falso positivo.',
        'Relações fora das colunas observadas não são detectadas.'
      ]
    };
  }

  return { parseDataset, analyze, _internals: { parseNumber, parseDate, tvd, pearson, ksStatistic, bestLabelPermutation } };
});
