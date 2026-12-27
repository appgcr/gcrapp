// The bank said by voice must reach the case, and APGB must always be there to pick (complaint of 27 Dec 2026).
// Run: npm test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import React from 'react';
import { renderToString } from 'react-dom/server';

const require = createRequire(import.meta.url);
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
after(() => server.close());
const { pickerBanks, bankFromText } = await server.ssrLoadModule('/src/utils/banks.js');
const { calculateValuation } = await server.ssrLoadModule('/src/utils/valuationCalculator.js');
const { default: OfficeSheetStep } = await server.ssrLoadModule('/src/components/EngineerPortal/CaseModalSteps/OfficeSheetStep.jsx');
const serverMatch = require('../../ValuationBackend/services/bankMatch.js');

const APGB = 'Andhra Pradesh Grameena Bank';
const banks = [
  { id: 'B1', name: APGB, shortName: 'APGB', aliases: ['Andhra Pragathi Grameena Bank', 'A.P.G.B', 'AP Grameena Bank'] },
  { id: 'B2', name: 'Union Bank of India', shortName: 'UBI' }, { id: 'B3', name: 'State Bank of India', shortName: 'SBI' },
  { id: 'B4', name: 'Canara Bank' }, { id: 'B5', name: 'Bank of India', shortName: 'BOI' }, { id: 'B6', name: 'Indian Bank' },
];

test('a filled bank never hides the other banks', () => {
  for (const b of banks) assert.equal(pickerBanks(banks, b.name).length, banks.length);
  assert.deepEqual(pickerBanks(banks, 'apgb').map((b) => b.name), [APGB]);
});

test('every way of saying APGB is understood, in the app and on the server', () => {
  for (const said of ['APGB', 'A.P.G.B', 'AP Gramin Bank', 'Gramin Bank', 'Gramina Bank', 'AP Grameen Bank', 'Andhra Pradesh Gramin Bank', APGB]) {
    assert.equal(bankFromText(banks, said)?.name, APGB, `app: ${said}`);
    assert.equal(serverMatch.findBank(banks, said)?.bank.name, APGB, `server: ${said}`);
  }
  assert.equal(bankFromText(banks, 'Andhra Bank')?.name, 'Union Bank of India');
});

test('the office sheet step has a bank box with APGB in it', () => {
  const html = renderToString(React.createElement(OfficeSheetStep, { sheet: { bank: 'Some Bank' }, setSheet() {}, banks, bankName: '', setBankName() {}, onNext() {} }));
  assert.match(html, /class="os-bank"/);
  assert.ok(html.includes(APGB));
  assert.match(html, /not in the bank list/);
});

test('the case form passes the spoken bank on and refuses to submit without one', () => {
  const src = readFileSync(new URL('../src/components/EngineerPortal/CaseModalSteps/CaseCreationModal.jsx', import.meta.url), 'utf8');
  assert.match(src, /onSheetVoice=\{applySheetVoice\}/);
  assert.match(src, /setBankName=\{setBankName\}\s+onSheetVoice/);
  assert.match(src, /if \(!bankName\.trim\(\)\) \{\s+showValidationError\('⚠️ BANK NOT CHOSEN/);
});

test("the phone's estimate knows APGB by its full name", () => {
  assert.equal(calculateValuation({ bankName: APGB, propertyType: 'Open Site', landValue: '1000000' }).valuationStatus, 'SUCCESS');
});
