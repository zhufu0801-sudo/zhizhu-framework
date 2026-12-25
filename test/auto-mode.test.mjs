// Automatic choice of how to read knowledge for one question, without a model call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseMode } from '../modules/knowledge/strategies.mjs';

test('自动读取：点名概念或问关系用组合，问概要用 Wiki，其余查原文', () => {
  const doc = { id: 'doc:1', kind: 'text' },
    wiki = { id: 'wiki:p1', kind: 'wiki' },
    concept = { id: 'structure:c1', kind: 'ontology', meta: { label: '可发数', aliases: ['可发货数量'] } },
    edge = { id: 'structure:e1', kind: 'graph', meta: { from: { id: 'a', label: '永固五金' }, to: { id: 'b', label: '螺丝 M6' } } };
  assert.equal(chooseMode('出差住宿标准是多少？', [doc, wiki, concept, edge]), 'rag');
  assert.equal(chooseMode('可发货数量怎么算？', [doc, concept]), 'combined');
  assert.equal(chooseMode('永固五金供应哪些物料？', [doc, edge]), 'combined');
  assert.equal(chooseMode('哪些供应商和这个物料有关系？', [doc, edge]), 'combined');
  assert.equal(chooseMode('哪些供应商和这个物料有关系？', [doc]), 'rag');
  assert.equal(chooseMode('请概述一下报销制度', [doc, wiki]), 'wiki');
  assert.equal(chooseMode('請求の流れをまとめて', [doc]), 'rag');
  assert.equal(chooseMode('Give me an overview of the leave policy', [doc, wiki]), 'wiki');
});
