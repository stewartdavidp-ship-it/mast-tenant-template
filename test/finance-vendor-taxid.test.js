/**
 * The AP vendor editor (finance-openitems-v2) must never store or show a raw Tax ID
 * (EIN/SSN). The encrypted MastIntake secure field owns that value.
 *
 * Run: node test/finance-vendor-taxid.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

async function boot() {
  const defs = {};
  const saved = [];
  let mod;
  const win = {
    // The list render after load needs the full MastUI; its logged error is irrelevant here.
    console: { log() {}, warn() {}, error() {} }, Promise, setTimeout: () => 0, location: { href: 'x?ui=1' },
    localStorage: { setItem() {}, getItem: () => '1' },
    document: { getElementById: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} } },
    showToast() {},
    MastDB: { get: async () => null, update: async () => {} },
    MastUI: { Num: { money: String, count: String, date: String }, _esc: String, card: (t, b) => b },
    MastEntity: { define: (k, s) => { defs[k] = s; }, get: (k) => defs[k] },
    MastAdmin: { loadModule: async () => {}, registerModule: (k, m) => { mod = m; } },
    MastIntake: { secureField: (d) => '[secure:' + d.kind + ']', hydrate() {} },
    FinanceBridge: {
      apSaveVendor: async (id, payload) => { saved.push(payload); },
      arOpenItems: async () => [], apOpenItems: async () => ({ rows: [], vendors: {} })
    }
  };
  win.window = win;
  vm.createContext(win);
  // VendorSecureId is the real helper; only its IIFE is needed from this module.
  const src = read('app/modules/compliance-settings.js');
  const start = src.indexOf('window.VendorSecureId = ');
  vm.runInContext('var esc = String;' + src.slice(start, src.indexOf('\n})();', start) + 6), win);
  vm.runInContext(read('app/modules/finance-openitems-v2.js'), win);
  mod.routes['finance-ap-v2'].setup();
  await new Promise((r) => setImmediate(() => setImmediate(r)));
  return { schema: defs['ap-vendors-v2'], saved };
}

test('saving a vendor never writes taxId, even when the record carries one', async () => {
  const { schema, saved } = await boot();
  await schema.onSave({ _vid: 'v1', name: 'Acme', taxId: '12-3456789' }, 'edit');
  await schema.onSave({ name: 'New Co', taxId: '12-3456789' }, 'create');
  assert.strictEqual(saved.length, 2);
  saved.forEach((p) => assert.ok(!('taxId' in p), 'payload must not carry taxId'));
});

test('a legacy plaintext Tax ID is shown masked', async () => {
  const { schema } = await boot();
  const f = schema.fields.find((x) => x.name === 'taxId');
  assert.strictEqual(f.get({ taxId: '12-3456789' }), '•••• 6789');
  assert.strictEqual(f.get({ taxIdRef: 'idv://x', taxIdMasked: '•••• 1111' }), '•••• 1111');
});

test('the edit form uses the secure field and has no plain taxId input', async () => {
  const { schema } = await boot();
  const html = schema.detail.editRender({ _vid: 'v1', name: 'Acme', taxId: '12-3456789' }, 'edit');
  assert.ok(html.includes('[secure:ein-ssn]'));
  assert.ok(html.includes('name="name"') && html.includes('name="vendorType"'));
  assert.ok(!html.includes('name="taxId"') && !html.includes('12-3456789'));
  assert.ok(schema.detail.editRender({}, 'create').includes('Save this vendor first'));
});
