'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../src/engine.js');

function rowsToCsv(rows) {
  const headers = Object.keys(rows[0]);
  return [headers.join(';')].concat(rows.map(r => headers.map(h => r[h]).join(';'))).join('\n');
}
function delivery({ inverted = false, seasonal = false, cents = false, brokenRelation = false, codeSwap = false } = {}) {
  const rows = [];
  for (let i = 0; i < 160; i++) {
    const appShare = seasonal ? 0.78 : 0.55;
    const isApp = (i % 100) / 100 < appShare;
    let canal = isApp ? 1 : 2;
    if (inverted) canal = canal === 1 ? 2 : 1;
    const pagamentoReal = i % 4 === 0 ? 'pix' : i % 4 === 1 ? 'cartao' : i % 4 === 2 ? 'dinheiro' : 'vale';
    let pagamento = pagamentoReal;
    if (codeSwap) pagamento = { pix: 'cartao', cartao: 'pix', dinheiro: 'vale', vale: 'dinheiro' }[pagamento];
    const base = isApp ? 92 : 46;
    const subtotal = base + (i % 9) - 4;
    const taxa = isApp ? 0 : 8;
    const descontoRate = { pix: 0.12, cartao: 0.05, dinheiro: 0, vale: 0.02 }[pagamentoReal];
    let desconto = brokenRelation ? (i % 13) : Math.round(subtotal * descontoRate);
    let total = subtotal + taxa - desconto;
    const factor = cents ? 100 : 1;
    const day = 1 + (i % 28);
    rows.push({
      pedido_id: 1000 + i,
      data: `2026-11-${String(day).padStart(2, '0')}`,
      canal_codigo: canal,
      pagamento,
      subtotal: (subtotal * factor).toFixed(2).replace('.', ','),
      taxa: (taxa * factor).toFixed(2).replace('.', ','),
      desconto: (desconto * factor).toFixed(2).replace('.', ','),
      total: (total * factor).toFixed(2).replace('.', ',')
    });
  }
  return rows;
}

test('sem mudança relevante não acusa ruptura', () => {
  const result = engine.analyze(rowsToCsv(delivery()), rowsToCsv(delivery()));
  assert.equal(result.summary.schemaChanged, false);
  assert.ok(result.score.total < 18, `score=${result.score.total}`);
  assert.match(result.score.classification, /sem ruptura/);
});

test('troca de códigos de pagamento gera hipótese de remapeamento', () => {
  const result = engine.analyze(rowsToCsv(delivery()), rowsToCsv(delivery({ codeSwap: true })));
  assert.ok(result.hypotheses.some(h => h.kind === 'troca-de-codigos' && h.columns.includes('pagamento')),
    JSON.stringify(result.hypotheses));
});

test('inversão de canal é detectada pelo comportamento dos grupos', () => {
  const result = engine.analyze(rowsToCsv(delivery()), rowsToCsv(delivery({ inverted: true })));
  assert.ok(result.score.total >= 35, `score=${result.score.total}`);
  assert.ok(result.relations.some(r => r.kind === 'categoria-numero' && r.columns[0] === 'canal_codigo' && (r.rankReversed || r.swapEvidence)),
    JSON.stringify(result.relations.slice(0, 5)));
  assert.ok(result.hypotheses.some(h => h.columns.includes('canal_codigo')), JSON.stringify(result.hypotheses));
});

test('relação quebrada entre subtotal, desconto e total aparece nas relações/invariantes', () => {
  const result = engine.analyze(rowsToCsv(delivery()), rowsToCsv(delivery({ brokenRelation: true })));
  assert.ok(result.relations.some(r => r.columns.includes('desconto') && r.severity >= 0.25),
    JSON.stringify(result.relations.slice(0, 8)));
  assert.ok(result.score.components.relacoes >= 25);
});

test('schema mudou é separado de ruptura semântica', () => {
  const before = delivery();
  const after = delivery().map(({ taxa, ...rest }) => ({ ...rest, taxa_entrega: taxa, cupom: 'SEM_CUPOM' }));
  const result = engine.analyze(rowsToCsv(before), rowsToCsv(after));
  assert.equal(result.summary.schemaChanged, true);
  assert.deepEqual(result.schema.removed, ['taxa']);
  assert.ok(result.schema.added.includes('taxa_entrega'));
  assert.ok(result.findings.some(f => f.kind === 'schema'));
});

test('sazonalidade muda proporção sem quebrar relações e não vira ruptura', () => {
  const result = engine.analyze(rowsToCsv(delivery()), rowsToCsv(delivery({ seasonal: true })));
  assert.ok(result.score.total < 35, `score=${result.score.total} ${JSON.stringify(result.score.components)}`);
  assert.doesNotMatch(result.score.classification, /provável ruptura/);
});

test('troca de unidade para centavos gera hipótese de escala', () => {
  const result = engine.analyze(rowsToCsv(delivery()), rowsToCsv(delivery({ cents: true })));
  assert.ok(result.hypotheses.some(h => h.kind === 'troca-de-unidade'), JSON.stringify(result.hypotheses));
  assert.ok(result.columns.some(c => c.numeric && c.numeric.medianRatio > 90));
});

test('entrada inválida é rejeitada com erro claro', () => {
  assert.throws(() => engine.analyze('', rowsToCsv(delivery())), /vazio/);
  assert.throws(() => engine.analyze('a;b\n1', rowsToCsv(delivery())), /campos/);
  assert.throws(() => engine.analyze('[{"a":1}]', rowsToCsv(delivery())), /pelo menos 5 linhas/);
  assert.throws(() => engine.parseDataset('a;a\n1;2', 'Antes'), /duplicada/);
});

test('importação JSON e CSV brasileiro com decimal e aspas', () => {
  const before = delivery().slice(0, 30);
  const after = delivery({ inverted: true }).slice(0, 30);
  const result = engine.analyze(JSON.stringify(before), rowsToCsv(after));
  assert.equal(result.summary.rowsBefore, 30);
  assert.equal(result.summary.rowsAfter, 30);
  const parsed = engine.parseDataset('nome;valor\n"Loja; Centro";"1.234,56"\nOutra;10,00', 'Teste');
  assert.equal(parsed.rows[0].nome, 'Loja; Centro');
  assert.equal(engine._internals.parseNumber(parsed.rows[0].valor), 1234.56);
});

test('score é explicado por componentes', () => {
  const result = engine.analyze(rowsToCsv(delivery()), rowsToCsv(delivery({ inverted: true })));
  assert.deepEqual(Object.keys(result.score.components).sort(),
    ['distribuicao', 'invariantes', 'relacoes', 'schema', 'temporal']);
  assert.match(result.score.explanation, /sazonalidade/);
  assert.ok(result.limits.some(x => /nem sempre/.test(x)));
});
