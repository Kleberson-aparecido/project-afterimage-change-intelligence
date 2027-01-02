# CICATRIZ — Detecção de Alterações Semânticas em Dados

> **Kleber Digital • Project 2027 • Repositório 07/10**
>
> O schema continua igual. O significado, não.

O **CICATRIZ** compara dois períodos de uma base tabular e procura **ruptura semântica**: aquela mudança silenciosa em que colunas, tipos e nomes permanecem os mesmos, mas códigos são trocados, valores passam de reais para centavos, relações invertem ou regras comportamentais deixam de valer.

Ele não é um dashboard decorativo nem uma “IA” simulada. É um motor estatístico local, determinístico e auditável, com interface em português e testes automatizados.

## O problema

Ferramentas tradicionais costumam responder bem a perguntas estruturais:

- uma coluna sumiu?
- um tipo mudou?
- um campo obrigatório ficou nulo?
- um valor saiu do domínio declarado?

Mas uma integração pode continuar “verde” enquanto o negócio quebra:

- `canal_codigo = 1` era aplicativo e passa a significar balcão;
- `pagamento = pix` e `cartao` trocam de rótulo numa migração;
- `valor` muda de reais para centavos sem mudar o nome da coluna;
- desconto deixa de acompanhar subtotal;
- horário passa a ser gravado em outro fuso;
- uma dependência que era quase funcional vira ruído.

O CICATRIZ trata essas situações como **cicatrizes comportamentais**: o formato sobreviveu, mas o comportamento dos dados denuncia que algo mudou.

## O que o motor analisa

### 1. Schema — separado do significado

- colunas adicionadas/removidas;
- tipos inferidos alterados;
- ordem das colunas;
- classificação explícita quando o schema mudou, sem confundir isso automaticamente com ruptura semântica.

### 2. Distribuições e frequências

- distância de variação total entre frequências categóricas;
- valores novos/desaparecidos;
- mudança de valor dominante;
- ausência de dados;
- média, mediana, desvio, quartis, faixa e estatística KS para números;
- razão de medianas para detectar troca de unidade/escala, como ×100.

### 3. Relações entre colunas

- mapeamentos condicionais categoria → categoria;
- perfil numérico por grupo, centralizado por período para reduzir falso positivo de sazonalidade;
- ordem dos grupos e possível inversão;
- correlação de Pearson antes/depois;
- inversão de sinal da correlação;
- razão mediana entre pares numéricos.

### 4. Invariantes comportamentais

- unicidade;
- domínio permitido observado;
- faixa anterior;
- sinal não negativo;
- dependências funcionais aproximadas e perda de pureza.

### 5. Padrões temporais

- distribuição por dia da semana;
- distribuição por hora;
- deslocamento de mediana temporal;
- monotonicidade da sequência;
- hipótese de deslocamento de fuso/registro quando o padrão horário muda fortemente.

### 6. Hipóteses explicadas

Quando há evidência suficiente, o relatório sugere:

- troca de códigos;
- inversão binária/de códigos;
- mapeamento provável de remapeamento;
- troca de unidade/escala;
- deslocamento temporal;
- inversão de relação numérica.

Hipótese não é sentença. O relatório mostra a evidência para o dono dos dados confirmar no sistema de origem.

## Score explicado

O score vai de 0 a 100 e é ponderado:

| Componente | Peso |
|---|---:|
| Relações entre colunas | 34% |
| Distribuições/frequências | 24% |
| Invariantes | 18% |
| Schema | 16% |
| Padrão temporal | 8% |

Há reforço limitado quando uma hipótese forte de troca/inversão é encontrada.

Um cuidado central: **distribuição isolada não basta para declarar ruptura**. Se relações e invariantes permanecem estáveis e não há hipótese forte, o score é limitado para não transformar sazonalidade ou mudança legítima de composição em falso alarme.

Classificações:

- **sem ruptura detectada**;
- **mudança leve, compatível com variação/sazonalidade**;
- **atenção: mudança relevante**;
- **provável ruptura semântica**;
- **schema e significado sob suspeita**.

## Exemplos incluídos

A interface abre com dados fictícios de delivery e permite alternar entre:

1. **Códigos invertidos** — `canal_codigo` troca de comportamento;
2. **Troca de códigos** — rótulos de pagamento são permutados;
3. **Reais → centavos** — valores monetários multiplicam por 100;
4. **Sazonalidade** — proporção do aplicativo sobe, mas relações permanecem;
5. **Sem mudança** — períodos equivalentes.

Também é possível colar ou importar CSV/JSON próprio. O processamento é local: nenhum dado é enviado para servidor.

Formatos aceitos:

- CSV com `;`, `,`, tabulação ou `|`, incluindo aspas e decimal brasileiro;
- JSON como lista de objetos ou objeto com `rows`, `data` ou `registros`;
- datas ISO e brasileiras `dd/mm/aaaa`;
- números brasileiros como `1.234,56` e valores com `R$`.

Limites da demonstração: até 5.000 linhas e 60 colunas por período; arquivos importados na interface até 2 MB.

## Como abrir

Opção direta: abra `index.html` no navegador.

Opção com servidor local:

```bash
cd project-afterimage-change-intelligence
npm start
# http://localhost:8000
```

Não há dependências para instalar.

## Como testar

```bash
npm test
```

Os testes cobrem:

- ausência de ruptura quando nada muda;
- troca de códigos de pagamento;
- inversão de canal pelo comportamento dos grupos;
- relação quebrada entre subtotal/desconto/total;
- schema alterado separado de significado;
- sazonalidade sem falso positivo de ruptura;
- troca de unidade para centavos;
- entrada inválida;
- importação JSON e CSV brasileiro;
- score explicado por componentes.

## Arquitetura

```text
index.html          Interface e estrutura da página
styles.css          Visual premium azul/roxo responsivo
src/engine.js       Motor puro: parser, perfis, relações, invariantes, score
src/app.js          Exemplos, importação local e renderização segura
tests/              Testes automatizados com node:test
package.json        Scripts de execução e teste
```

O motor não depende do DOM e pode ser reutilizado no Node:

```js
const { analyze } = require('./src/engine.js');
const result = analyze(csvAntes, csvDepois);
console.log(result.score, result.hypotheses, result.findings);
```

A interface renderiza conteúdo do usuário com `textContent`, evitando injeção de HTML a partir dos dados importados.

## Projetos parecidos e diferença honesta

Existem ferramentas maduras de qualidade, observabilidade e contratos de dados. Exemplos de famílias relacionadas:

- **schema drift / monitoramento de schema**: detectam mudança estrutural;
- **data contracts**: verificam regras declaradas;
- **data quality / observabilidade**: acompanham volume, frescor, nulos, duplicados e distribuições;
- **testes de pipeline**: validam expectativas escritas por engenheiros.

A proposta do CICATRIZ não é afirmar que monitoramento de dados foi inventado aqui. A diferença buscada neste protótipo é combinar, numa análise antes/depois:

1. invariantes comportamentais aprendidos do período anterior;
2. relações entre colunas, não só colunas isoladas;
3. perfis relativos por grupo para separar sazonalidade de inversão;
4. hipóteses de remapeamento/troca de código;
5. score explicado com evidências reproduzíveis.

Isso é uma investigação preliminar de originalidade do mecanismo e da experiência, **não uma garantia de que nada parecido exista no mundo** nem uma busca patentária exaustiva.

## Limitações reais

- Mudança de distribuição nem sempre é mudança semântica.
- O motor aponta evidências e hipóteses; não prova a causa.
- Amostras pequenas, coleta enviesada ou mudança real de negócio podem gerar falso positivo.
- Relações fora das colunas observadas não são detectadas.
- Códigos sem comportamento distintivo podem trocar sem deixar cicatriz estatística.
- Não lê documentos livres, imagens ou texto não estruturado.
- Sem backend, login, persistência, agendamento ou colaboração nesta versão.
- Não substitui dicionário de dados, contrato formal nem validação do dono do sistema.

## Segurança e privacidade

- Processamento 100% local no navegador ou no Node.
- Sem API paga, sem chave, sem telemetria e sem envio de dados.
- Exemplos são fictícios; não use dados reais sensíveis numa demonstração pública.
- Importação limitada e validação de entrada com erros claros.
- Renderização segura contra HTML embutido nos dados.

## Roadmap

- Comparação de três ou mais janelas para separar deriva gradual de ruptura abrupta.
- Dicionário de dados opcional para confirmar códigos e unidades esperadas.
- Exportação de relatório em PDF/HTML assinado.
- Modo CLI para CI/CD de pipelines.
- Amostragem estratificada para bases maiores.
- Aprendizado de invariantes com aprovação humana e histórico de falsos positivos.
- Integração opcional com catálogos/contratos de dados, sem depender de API paga para o núcleo.

## Autor

**Kleberson Aparecido Batista — Kleber Digital**  
GitHub: https://github.com/Kleberson-aparecido
