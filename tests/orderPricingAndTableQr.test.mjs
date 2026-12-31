import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildTableQrUrl,
  calculateOrderTotals,
  computeKotDelta,
  parseTableQrUrl,
} from '../src/lib/orderPricingAndTableQr.mjs';

test('buildTableQrUrl and parseTableQrUrl round-trip valid table QR URLs and reject unsafe inputs', () => {
  const qrUrl = buildTableQrUrl('https://qrmanager.app/', {
    restaurantSlug: 'Sylhet-Spice',
    tableCode: 't-12',
    token: 'sess_9876543210',
  });
  assert.equal(qrUrl, 'https://qrmanager.app/menu/sylhet-spice?table=T-12&t=sess_9876543210');

  const parsed = parseTableQrUrl(qrUrl, { allowedHosts: ['qrmanager.app'] });
  assert.deepEqual(parsed, {
    restaurantSlug: 'sylhet-spice',
    tableCode: 'T-12',
    token: 'sess_9876543210',
    canonicalUrl: qrUrl,
  });

  // Reject foreign host, XSS protocol, path traversal, and bad token
  assert.equal(parseTableQrUrl(qrUrl, { allowedHosts: ['other.app'] }), null);
  assert.equal(buildTableQrUrl('javascript:alert(1)', { restaurantSlug: 'cafe', tableCode: 'T1' }), null);
  assert.equal(buildTableQrUrl('https://qrmanager.app', { restaurantSlug: '../admin', tableCode: 'T1' }), null);
  assert.equal(buildTableQrUrl('https://qrmanager.app', { restaurantSlug: 'cafe', tableCode: 'T1', token: 'short' }), null);
});

test('calculateOrderTotals avoids floating-point drift with addons, discount, service charge, and VAT', () => {
  const totals = calculateOrderTotals(
    [
      {
        menuItemId: 'biryani-01',
        name: 'Kacchi Biryani',
        quantity: 2,
        unitPrice: 349.99,
        addons: [{ name: 'Extra Borhani', price: 60.01 }],
      },
      {
        menuItemId: 'tea-01',
        name: 'Malai Cha',
        quantity: 3,
        unitPrice: 40.0,
      },
    ],
    {
      discount: { type: 'percent', value: 10 },
      serviceChargePercent: 5,
      vatPercent: 7.5,
      currency: 'bdt',
    }
  );

  // Line 1: (349.99 + 60.01) * 2 = 820.00; Line 2: 40 * 3 = 120.00; Subtotal = 940.00
  assert.equal(totals.currency, 'BDT');
  assert.equal(totals.itemCount, 5);
  assert.equal(totals.subtotal, 940);
  assert.equal(totals.discountAmount, 94);
  assert.equal(totals.taxableAmount, 846);
  assert.equal(totals.serviceCharge, 42.3);
  assert.equal(totals.vatAmount, 66.62);
  assert.equal(totals.grandTotal, 954.92);
});

test('calculateOrderTotals clamps fixed discounts and rejects invalid quantities or negative prices', () => {
  const free = calculateOrderTotals(
    [{ menuItemId: 'water', name: 'Water', quantity: 1, unitPrice: 20 }],
    { discount: { type: 'fixed', value: 500 } }
  );
  assert.equal(free.grandTotal, 0);

  assert.throws(() =>
    calculateOrderTotals([{ menuItemId: 'x', quantity: 0, unitPrice: 100 }])
  );
  assert.throws(() =>
    calculateOrderTotals([{ menuItemId: 'x', quantity: 1, unitPrice: -50 }])
  );
});

test('computeKotDelta detects added, increased, decreased, and removed kitchen items', () => {
  const prev = [
    { menuItemId: 'grill', name: 'Chicken Grill', quantity: 1, unitPrice: 450, notes: 'Less spicy' },
    { menuItemId: 'naan', name: 'Butter Naan', quantity: 4, unitPrice: 60 },
    { menuItemId: 'soup', name: 'Thai Soup', quantity: 2, unitPrice: 220 },
  ];
  const next = [
    { menuItemId: 'grill', name: 'Chicken Grill', quantity: 2, unitPrice: 450, notes: 'less spicy' },
    { menuItemId: 'naan', name: 'Butter Naan', quantity: 2, unitPrice: 60 },
    { menuItemId: 'lassi', name: 'Mango Lassi', quantity: 3, unitPrice: 150 },
  ];

  const delta = computeKotDelta(prev, next);
  assert.equal(delta.hasChanges, true);
  assert.equal(delta.added.length, 1);
  assert.equal(delta.added[0].menuItemId, 'lassi');
  assert.equal(delta.added[0].delta, 3);

  assert.equal(delta.increased.length, 1);
  assert.equal(delta.increased[0].menuItemId, 'grill');
  assert.equal(delta.increased[0].delta, 1);

  assert.equal(delta.decreased.length, 1);
  assert.equal(delta.decreased[0].menuItemId, 'naan');
  assert.equal(delta.decreased[0].delta, -2);

  assert.equal(delta.removed.length, 1);
  assert.equal(delta.removed[0].menuItemId, 'soup');
  assert.equal(delta.removed[0].delta, -2);
});
