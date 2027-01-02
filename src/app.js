'use strict';
(function () {
  const $ = id => document.getElementById(id);
  let lastResult = null;

  function delivery(options) {
    const opts = options || {};
    const rows = [];
    for (let i = 0; i < 160; i++) {
      const appShare = opts.seasonal ? 0.78 : 0.55;
      const isApp = (i % 100) / 100 < appShare;
      let canal = isApp ? 1 : 2;
      if (opts.inverted) canal = canal === 1 ? 2 : 1;
      const pagamentoReal = ['pix', 'cartao', 'dinheiro', 'vale'][i % 4];
      let pagamento = pagamentoReal;
      if (opts.codes) pagamento = { pix: 'cartao', cartao: 'pix', dinheiro: 'vale', vale: 'dinheiro' }[pagamento];
      const subtotal = (isApp ? 92 : 46) + (i % 9) - 4;
      const taxa = isApp ? 0 : 8;
      const desconto = Math.round(subtotal * ({ pix: 0.12, cartao: 0.05, dinheiro: 0, vale: 0.02 }[pagamentoReal]));
      const total = subtotal + taxa - desconto;
      const factor = opts.cents ? 100 : 1;
      const money = v => (v * factor).toFixed(2).replace('.', ',');
      rows.push([
        1000 + i,
        '2026-11-' + String(1 + (i % 28)).padStart(2, '0'),
        canal,
        pagamento,
        money(subtotal), money(taxa), money(desconto), money(total)
      ].join(';'));
    }
    return 'pedido_id;data;canal_codigo;pagamento;subtotal;taxa;desconto;total\n' + rows.join('\n');
  }

  const examples = {
    inverted: () => [delivery(), delivery({ inverted: true })],
    codes: () => [delivery(), delivery({ codes: true })],
    cents: () => [delivery(), delivery({ cents: true })],
    seasonal: () => [delivery(), delivery({ seasonal: true })],
    same: () => [delivery(), delivery()]
  };

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function severityClass(v) { return v >= 0.65 ? 'bad' : v >= 0.35 ? 'warn' : 'ok'; }
  function card(text, pills) {
    const box = el('article', null, 'card');
    if (pills && pills.length) {
      const meta = el('div', null, 'meta');
      pills.forEach(p => meta.appendChild(el('span', p.text, 'pill ' + (p.cls || ''))));
      box.appendChild(meta);
    }
    box.appendChild(el('p', text));
    return box;
  }
  function renderList(id, items, emptyText, mapper) {
    const box = $(id);
    clear(box);
    if (!items.length) { box.appendChild(el('p', emptyText, 'empty')); return; }
    items.forEach(item => box.appendChild(mapper(item)));
  }
  function updateMeta() {
    [['beforeInput', 'beforeMeta'], ['afterInput', 'afterMeta']].forEach(([input, meta]) => {
      const lines = $(input).value.trim() ? $(input).value.trim().split(/\r?\n/).length : 0;
      $(meta).textContent = lines ? Math.max(0, lines - 1) + ' linhas visíveis' : '';
    });
  }
  function setExample(name) {
    const pair = examples[name]();
    $('beforeInput').value = pair[0];
    $('afterInput').value = pair[1];
    document.querySelectorAll('[data-example]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.example === name);
    });
    updateMeta();
    analyze();
  }
  function analyze() {
    const status = $('status');
    status.className = '';
    try {
      lastResult = window.CicatrizEngine.analyze($('beforeInput').value, $('afterInput').value);
      render(lastResult);
      $('downloadBtn').disabled = false;
      status.textContent = lastResult.summary.rowsBefore + ' linhas antes × ' +
        lastResult.summary.rowsAfter + ' depois • ' +
        (lastResult.summary.schemaChanged ? 'schema mudou' : 'schema idêntico') + '.';
    } catch (error) {
      lastResult = null;
      $('downloadBtn').disabled = true;
      status.className = 'error';
      status.textContent = error.message;
    }
    updateMeta();
  }
  function render(result) {
    $('scoreValue').textContent = String(result.score.total).replace('.', ',');
    $('scoreLabel').textContent = result.score.classification;
    $('scoreMeter').style.width = result.score.total + '%';
    $('scoreExplanation').textContent = result.score.explanation;

    const components = $('components');
    clear(components);
    Object.entries(result.score.components).forEach(([name, value]) => {
      const row = el('div', null, 'component');
      row.appendChild(el('span', name));
      const bar = el('div', null, 'bar');
      const fill = el('i');
      fill.style.width = Math.min(100, value) + '%';
      bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(el('strong', String(value).replace('.', ',')));
      components.appendChild(row);
    });

    renderList('hypotheses', result.hypotheses,
      'Nenhuma hipótese forte de troca/inversão/unidade com os dados atuais.',
      h => card(h.text, [
        { text: h.kind, cls: severityClass(h.confidence) },
        { text: 'confiança ' + Math.round(h.confidence * 100) + '%' }
      ]));

    renderList('findings', result.findings.slice(0, 14),
      'Nenhuma evidência relevante encontrada.',
      f => card(f.text, [
        { text: f.kind, cls: severityClass(f.severity) },
        { text: 'severidade ' + Math.round(f.severity * 100) + '%' }
      ]));

    renderList('relations', result.relations.slice(0, 10),
      'Nenhuma relação relevante mudou.',
      r => card(r.text, [
        { text: r.columns.join(' × '), cls: severityClass(r.severity) },
        { text: 'severidade ' + Math.round(r.severity * 100) + '%' }
      ]));

    renderList('invariants', result.invariants.slice(0, 10),
      'Nenhum invariante relevante quebrou.',
      i => card(i.text, [
        { text: i.kind, cls: i.broken ? 'bad' : severityClass(i.severity) },
        { text: i.broken ? 'quebrado' : 'atenção' }
      ]));

    const body = $('columnsBody');
    clear(body);
    result.columns.forEach(column => {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', column.name));
      tr.appendChild(el('td', column.beforeType + ' → ' + column.afterType));
      tr.appendChild(el('td', Math.round(column.severity * 100) + '%'));
      tr.appendChild(el('td', column.signals.length
        ? column.signals.map(s => s.text).join(' ')
        : 'Sem sinal relevante.'));
      body.appendChild(tr);
    });
  }
  function bindFile(inputId, textareaId) {
    $(inputId).addEventListener('change', event => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        $('status').className = 'error';
        $('status').textContent = 'Arquivo maior que 2 MB. Reduza a amostra para análise local.';
        return;
      }
      file.text().then(text => {
        $(textareaId).value = text;
        updateMeta();
        analyze();
      }).catch(() => {
        $('status').className = 'error';
        $('status').textContent = 'Não foi possível ler o arquivo selecionado.';
      });
    });
  }

  document.querySelectorAll('[data-example]').forEach(btn => {
    btn.addEventListener('click', () => setExample(btn.dataset.example));
  });
  $('analyzeBtn').addEventListener('click', analyze);
  $('beforeInput').addEventListener('input', updateMeta);
  $('afterInput').addEventListener('input', updateMeta);
  bindFile('beforeFile', 'beforeInput');
  bindFile('afterFile', 'afterInput');
  $('downloadBtn').addEventListener('click', () => {
    if (!lastResult) return;
    const blob = new Blob([JSON.stringify(lastResult, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cicatriz-relatorio.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  setExample('inverted');
})();
