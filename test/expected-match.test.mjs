// Acceptance keywords: a figure is right however its thousands are written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchExpected } from '../modules/evaluation/catalog.mjs';

test('验收关键词：数字带不带千位分隔符都算对，别的不放宽', () => {
  assert.equal(matchExpected('本月估算应纳约 6,500 元', '6500'), true);
  assert.equal(matchExpected('约6，500元', '6500'), true);
  assert.equal(matchExpected('合计 1,234,567', '1234567'), true);
  assert.equal(matchExpected('合计 1234567', '1,234,567'), true);
  assert.equal(matchExpected('65,00', '6500'), false);
  assert.equal(matchExpected('版本 1,2', '12'), false);
  assert.equal(matchExpected('北辰建材|C', '北辰建材'), true);
  assert.equal(matchExpected('东海精密', '北辰建材'), false);
});
