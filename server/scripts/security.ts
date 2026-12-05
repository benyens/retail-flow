import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { chileDay } from '../src/modules/reports/report.service.js';
const app = await buildApp();
await app.ready();
const run = `SECURITY-${Date.now()}`;
const users: string[] = [];
let assertions = 0;
async function req(token: string | undefined, method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object, expected = 200) {
  const r = await app.inject({ method, url: `/api/v1${path}`, headers: token ? { authorization: `Bearer ${token}` } : {}, payload });
  assert.equal(r.statusCode, expected, `${method} ${path}: ${r.body}`); assertions++;
  return r.json();
}
try {
  const preflight = await app.inject({ method: 'OPTIONS', url: '/api/v1/variant-prices', headers: {
    origin: 'http://localhost:8080', 'access-control-request-method': 'PUT',
    'access-control-request-headers': 'authorization,content-type',
  } });
  assert.equal(preflight.statusCode, 204);
  assert.match(String(preflight.headers['access-control-allow-methods']), /PUT/);
  assert.match(String(preflight.headers['access-control-allow-methods']), /PATCH/);
  const untrusted = await app.inject({ method: 'OPTIONS', url: '/api/v1/variant-prices', headers: {
    origin: 'https://untrusted.example', 'access-control-request-method': 'PUT',
  } });
  assert.equal(untrusted.headers['access-control-allow-origin'], undefined);
  assertions += 4;
  const seed = await app.prisma.user.findUniqueOrThrow({ where: { email: 'admin@retailflow.local' } });
  const company = await app.prisma.company.findFirstOrThrow();
  const a = await app.prisma.branch.create({ data: { companyId: company.id, name: `${run}-A`, address: 'Pruebas' } });
  const b = await app.prisma.branch.create({ data: { companyId: company.id, name: `${run}-B`, address: 'Pruebas' } });
  async function actor(role: 'ADMIN' | 'MANAGER' | 'CASHIER', branchId: string) {
    const user = await app.prisma.user.create({ data: { name: run, rut: run, email: `${run}-${role}-${branchId}@test.local`, role,
      passwordHash: seed.passwordHash, branches: { create: { branchId } } } });
    users.push(user.id);
    return { user, token: app.jwt.sign({ sub: user.id, role, email: user.email, name: user.name, rut: user.rut, branchIds: [branchId] }) };
  }
  const admin = await actor('ADMIN', a.id), manager = await actor('MANAGER', a.id), cashier = await actor('CASHIER', a.id), foreign = await actor('MANAGER', b.id);
  await req(undefined, 'GET', '/users', undefined, 401);
  for (const path of ['/users', '/audit-logs', `/purchases?branchId=${a.id}`, `/reports/sales?branchId=${a.id}&from=2026-09-13&to=2026-09-13`]) {
    await req(cashier.token, 'GET', path, undefined, 403);
  }
  await req(manager.token, 'GET', '/users', undefined, 403);
  await req(manager.token, 'GET', '/audit-logs', undefined, 403);
  await req(foreign.token, 'GET', `/stock?branchId=${a.id}`, undefined, 403);
  assert.deepEqual((await req(cashier.token, 'GET', '/branches')).map((v: { id: string }) => v.id), [a.id]);
  const register = await app.prisma.cashRegister.create({ data: { branchId: a.id, name: run, code: run } });
  const session = await req(admin.token, 'POST', '/cash-sessions', { cashRegisterId: register.id, initialFund: 1000 }, 201);
  await req(cashier.token, 'POST', `/cash-sessions/${session.id}/close`, { declaredCash: 1000 }, 403);
  const variant = await req(admin.token, 'POST', '/products/quick', { mode: 'NEW_PRODUCT', productName: run, sku: run, salePrice: 1190 }, 201);
  const normal = (await req(admin.token, 'GET', '/price-lists')).find((p: { type: string }) => p.type === 'NORMAL');

  // Cuerpos con demasiados elementos se rechazan antes de validar (zod 3 armaba un error por
  // elemento: 1 MB de `{}` llegaba a ~450 MB de memoria y podía botar la API).
  const heapBefore = process.memoryUsage().heapUsed;
  const huge = await app.inject({ method: 'POST', url: '/api/v1/sales', headers: { authorization: `Bearer ${cashier.token}` },
    payload: { branchId: a.id, sessionId: session.id, customerId: null, docType: 'BOLETA', payments: [], lines: Array.from({ length: 300_000 }, () => ({})) } });
  assert.equal(huge.statusCode, 413);
  assert.ok(process.memoryUsage().heapUsed - heapBefore < 150_000_000, 'el rechazo no debe armar errores por elemento');
  const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 1]));
  let deep: unknown = 1; for (let i = 0; i < 20; i++) deep = [deep];
  for (const payload of [{ lines: Array(5001).fill(0) }, { count: many(201) }, { notes: deep }]) {
    const r = await app.inject({ method: 'POST', url: `/api/v1/cash-sessions/${session.id}/close`, headers: { authorization: `Bearer ${admin.token}` }, payload });
    assert.equal(r.statusCode, 413);
  }
  // Lo legítimo sigue pasando: 3000 precios en bloque llegan a la validación de la ruta (422 por datos), no al límite.
  const bulk = await app.inject({ method: 'POST', url: '/api/v1/variant-prices/bulk', headers: { authorization: `Bearer ${manager.token}` },
    payload: { priceListId: normal.id, changes: Array.from({ length: 3000 }, () => ({ variantId: variant.id, from: 1190, price: 0 })) } });
  assert.equal(bulk.statusCode, 422);
  await req(admin.token, 'POST', '/sales', { branchId: a.id, sessionId: session.id, customerId: null, docType: 'BOLETA',
    payments: [{ method: 'CASH', amount: 1 }], lines: Array.from({ length: 501 }, () => ({ variantId: variant.id, variantGroupId: 'x', quantity: 1, unitPrice: 1, priceSource: 'NORMAL', subtotal: 1 })) }, 422);
  assertions += 6;

  // El costo de compra no llega al cajero (el encargado sí lo ve).
  await req(admin.token, 'PATCH', `/variants/${variant.id}`, { lastPurchaseCost: 700 });
  const asCashier = await req(cashier.token, 'GET', `/variants?branchId=${a.id}`) as Record<string, unknown>[];
  assert.equal(asCashier.some((v) => 'lastPurchaseCost' in v), false);
  assert.equal((await req(cashier.token, 'GET', `/variants/search?q=${encodeURIComponent(run)}`) as Record<string, unknown>[]).some((v) => 'lastPurchaseCost' in v), false);
  assert.equal((await req(manager.token, 'GET', `/variants?branchId=${a.id}`) as { id: string; lastPurchaseCost?: number }[]).find((v) => v.id === variant.id)?.lastPurchaseCost, 700);
  assertions += 3;
  await req(cashier.token, 'PUT', '/variant-prices', { variantId: variant.id, priceListId: normal.id, price: 1 }, 403);
  await req(manager.token, 'PUT', '/variant-prices', { variantId: variant.id, priceListId: normal.id, price: 1190 });
  const supplier = await app.prisma.supplier.findFirstOrThrow();
  // Auditoría de mantenedores: alta y cambio de proveedor quedan con antes/después.
  const sup = await req(admin.token, 'POST', '/suppliers', { name: run, rut: `${run}-K` }, 201);
  await req(admin.token, 'PATCH', `/suppliers/${sup.id}`, { phone: '+56 9 1234 5678' });
  await req(cashier.token, 'PATCH', `/suppliers/${sup.id}`, { phone: 'x' }, 403);
  const supAudit = await req(admin.token, 'GET', `/audit-logs?entityType=Supplier&entityId=${sup.id}`);
  assert.deepEqual(supAudit.map((l: { action: string }) => l.action).sort(), ['CREATE_SUPPLIER', 'UPDATE_SUPPLIER']);
  const upd = supAudit.find((l: { action: string }) => l.action === 'UPDATE_SUPPLIER');
  assert.equal(upd.beforeData.phone, null); assert.equal(upd.afterData.phone, '+56 9 1234 5678'); assert.equal(upd.userId, admin.user.id);
  assertions += 4;
  const purchase = await req(admin.token, 'POST', '/purchases', { branchId: a.id, supplierId: supplier.id, invoiceNumber: run, invoiceDate: '2026-09-13', lines: [{ variantId: variant.id, quantity: 10, unitCost: 500 }] }, 201);
  await req(foreign.token, 'GET', `/purchases/${purchase.id}/lines`, undefined, 403);
  await req(foreign.token, 'PATCH', `/purchases/${purchase.id}`, { notes: 'Forbidden' }, 403);
  const payload = { branchId: a.id, sessionId: session.id, customerId: null, docType: 'BOLETA',
    lines: [{ variantId: variant.id, variantGroupId: variant.variantGroupId, quantity: 2, unitPrice: 1190, subtotal: 2380, priceSource: 'NORMAL' }], payments: [{ method: 'CASH', amount: 2380 }] };
  await req(admin.token, 'POST', '/sales', { ...payload, lines: [{ ...payload.lines[0], subtotal: 1 }], payments: [{ method: 'CASH', amount: 1 }] }, 409);
  const sale = await req(admin.token, 'POST', '/sales', payload, 201);
  // Nadie vende en la caja que abrió otra persona (tampoco un encargado).
  const foreignSale = await app.inject({ method: 'POST', url: '/api/v1/sales', headers: { authorization: `Bearer ${manager.token}` }, payload });
  assert.equal(foreignSale.statusCode, 409); assert.match(foreignSale.json().message, /abrió otra persona/);
  const openList = await req(manager.token, 'GET', `/cash-sessions/open?branchId=${a.id}`);
  const listed = openList.find((s: { id: string }) => s.id === session.id);
  assert.equal(listed.userName, run); assert.equal(listed.salesCount, 1); assert.equal(listed.salesNet, 2380);
  await req(foreign.token, 'GET', `/cash-sessions/open?branchId=${a.id}`, undefined, 403);
  assertions += 6;
  await req(cashier.token, 'POST', `/sales/${sale.document.id}/void`, { reason: run }, 403);
  await req(foreign.token, 'GET', `/sales/${sale.document.id}`, undefined, 403);
  const credit = { originalSaleId: sale.document.id, refType: 'DEVOLUCION_PARCIAL', lines: [{ variantId: variant.id, quantity: 2 }], refundMethod: 'CASH' };
  const concurrent = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url: '/api/v1/sales/credit-notes', headers: { authorization: `Bearer ${admin.token}` }, payload: credit })));
  assert.deepEqual(concurrent.map(r => r.statusCode).sort(), [201, 409]); assertions++;
  await req(admin.token, 'POST', `/sales/${sale.document.id}/void`, { reason: run }, 409);
  const day = chileDay(new Date());
  const report = await req(admin.token, 'GET', `/reports/sales?branchId=${a.id}&from=${day}&to=${day}`);
  assert.equal(report.grossSales, 2380); assert.equal(report.refunds, 2380); assert.equal(report.netSales, 0); assert.equal(report.byPaymentMethod.CASH, 0);
  assert.equal(report.transactions, 1); assertions += 5;
  // Paginación: totales sobre todo el período aunque la página venga vacía.
  assert.equal(report.totalDocuments, 2); assert.equal(report.byDocType.BOLETA, 2380); assert.equal(report.byDocType.CREDIT_NOTE, -2380);
  const page2 = await req(admin.token, 'GET', `/reports/sales?branchId=${a.id}&from=${day}&to=${day}&offset=1&limit=1`);
  assert.equal(page2.documents.length, 1); assert.equal(page2.totalDocuments, 2); assert.equal(page2.grossSales, 2380);
  const found = await req(admin.token, 'GET', `/purchases/search?branchId=${a.id}&query=${encodeURIComponent(run)}`);
  assert.equal(found.total, 1); assert.equal(found.items[0].id, purchase.id); assert.equal(found.totalAmount, purchase.total);
  await req(foreign.token, 'GET', `/purchases/search?branchId=${a.id}`, undefined, 403);
  assertions += 9;
  await req(admin.token, 'GET', `/reports/sales?branchId=${a.id}&from=2026-02-30&to=2026-03-02`, undefined, 422);
  const filtered = await req(admin.token, 'GET', `/reports/sales?branchId=${a.id}&from=${day}&to=${day}&status=VOID_INTERNAL`);
  assert.equal(filtered.documents.length, 0);
  assert.equal(chileDay(new Date('2026-01-02T01:00:00Z')), '2026-01-01'); assertions++;
  const stock = await req(admin.token, 'GET', `/stock?branchId=${a.id}`);
  assert.equal(stock.find((s: { variantId: string }) => s.variantId === variant.id).quantity, 10);
  const closed = await req(admin.token, 'POST', `/cash-sessions/${session.id}/close`, { declaredCash: 1000 });
  assert.equal(closed.difference, 0);
  const audit = await req(admin.token, 'GET', `/audit-logs?entityType=PurchaseInvoice&entityId=${purchase.id}`);
  assert.equal(audit.length, 1); assert.equal(audit[0].action, 'CREATE_PURCHASE');
  await app.prisma.user.update({ where: { id: manager.user.id }, data: { role: 'CASHIER' } });
  await req(manager.token, 'GET', `/purchases?branchId=${a.id}`, undefined, 403);
  await app.prisma.user.update({ where: { id: cashier.user.id }, data: { isActive: false } });
  await req(cashier.token, 'GET', '/branches', undefined, 401);
  // Empresa, sucursales y cajas: solo ADMIN; la sucursal nueva trae Caja 1 y queda asignada a los admins.
  await req(manager.token, 'GET', '/organization/branches', undefined, 403);
  await req(manager.token, 'PATCH', '/company', { name: 'x' }, 403);
  const nb = await req(admin.token, 'POST', '/organization/branches', { name: `${run}-NEW`, address: 'Calle 1' }, 201);
  assert.equal(nb.cashRegisters.length, 1); assert.equal(nb.cashRegisters[0].code, 'C1');
  const adminBranches = await req(admin.token, 'GET', '/branches');
  assert.ok(adminBranches.some((x: { id: string }) => x.id === nb.id));
  await req(admin.token, 'POST', `/organization/branches/${nb.id}/registers`, { name: 'Otra', code: 'C1' }, 409);
  const reg2 = await req(admin.token, 'POST', `/organization/branches/${nb.id}/registers`, { name: 'Caja 2', code: 'C2' }, 201);
  const nbSession = await req(admin.token, 'POST', '/cash-sessions', { cashRegisterId: reg2.id, initialFund: 0 }, 201);
  await req(admin.token, 'PATCH', `/organization/registers/${reg2.id}`, { isActive: false }, 409);
  await req(admin.token, 'PATCH', `/organization/branches/${nb.id}`, { isActive: false }, 409);
  const overview = await req(admin.token, 'GET', '/reports/overview');
  assert.ok(overview.branches.some((x: { branchId: string; openRegisters: number }) => x.branchId === nb.id && x.openRegisters === 1));
  await req(admin.token, 'POST', `/cash-sessions/${nbSession.id}/close`, { declaredCash: 0 });
  await req(admin.token, 'PATCH', `/organization/branches/${nb.id}`, { isActive: false });
  const orgAudit = await req(admin.token, 'GET', `/audit-logs?entityType=CashRegister&entityId=${reg2.id}`);
  assert.deepEqual(orgAudit.map((l: { action: string }) => l.action), ['CREATE_CASH_REGISTER']);
  assertions += 16;

  // Datos tributarios (boleta y factura electrónica): códigos con su formato, se pueden vaciar.
  const nbTax = await req(admin.token, 'PATCH', `/organization/branches/${nb.id}`, { comuna: 'Ñuñoa', city: 'Santiago', siiCode: '123456' });
  assert.equal(nbTax.siiCode, '123456'); assert.equal(nbTax.comuna, 'Ñuñoa');
  await req(admin.token, 'PATCH', `/organization/branches/${nb.id}`, { siiCode: 'ABC' }, 422);
  assert.equal((await req(admin.token, 'PATCH', `/organization/branches/${nb.id}`, { siiCode: '' })).siiCode, null);
  const coBefore = await req(admin.token, 'GET', '/company');
  await req(admin.token, 'PATCH', '/company', { acteco: '12345' }, 422);
  await req(admin.token, 'PATCH', '/company', { giro: 'x'.repeat(81) }, 422);
  const co = await req(admin.token, 'PATCH', '/company', { giro: 'Venta al por menor', acteco: '471100', comuna: 'Ñuñoa' });
  assert.equal(co.acteco, '471100'); assert.equal(co.giro, 'Venta al por menor');
  assert.equal((await req(admin.token, 'GET', '/settings/pos')).company.giro, 'Venta al por menor');
  await req(admin.token, 'PATCH', '/company', { giro: coBefore.giro ?? '', acteco: coBefore.acteco ?? '', comuna: coBefore.comuna ?? '' });
  await req(admin.token, 'POST', '/customers', { name: `${run} Empresa`, rut: `${run}-TX`, giro: 'x'.repeat(41) }, 422);
  const taxCustomer = await req(admin.token, 'POST', '/customers', { name: `${run} Empresa`, rut: `${run}-TX`, giro: 'Ferretería', comuna: 'Maipú' }, 201);
  assert.equal(taxCustomer.giro, 'Ferretería'); assert.equal(taxCustomer.comuna, 'Maipú');
  assertions += 9;

  // Lista de precios por local: la sucursal NEW usa "Minimarket" (vacía); el producto del
  // run no se ve ni se vende ahí hasta tener precio en esa lista, y se cobra ese precio.
  await req(manager.token, 'POST', '/price-lists', { name: 'x' }, 403);
  const mini = await req(admin.token, 'POST', '/price-lists', { name: `${run}-MINI` }, 201);
  await req(admin.token, 'PATCH', `/organization/branches/${nb.id}`, { isActive: true, priceListId: mini.id });
  const wholesaleList = (await req(admin.token, 'GET', '/price-lists')).find((p: { type: string }) => p.type === 'MAYORISTA');
  await req(admin.token, 'PATCH', `/organization/branches/${nb.id}`, { priceListId: wholesaleList.id }, 409);
  const seen = (q: string) => req(admin.token, 'GET', `/variants?branchId=${nb.id}${q}`).then((vs: { id: string }[]) => vs.some(v => v.id === variant.id));
  assert.equal(await seen('&assortment=1'), false); assert.equal(await seen(''), true);
  const nbReg = nb.cashRegisters[0];
  const nbSes = await req(admin.token, 'POST', '/cash-sessions', { cashRegisterId: nbReg.id, initialFund: 0 }, 201);
  const nbSale = { ...payload, branchId: nb.id, sessionId: nbSes.id };
  const noPrice = await app.inject({ method: 'POST', url: '/api/v1/sales', headers: { authorization: `Bearer ${admin.token}` }, payload: nbSale });
  assert.equal(noPrice.statusCode, 409); assert.match(noPrice.json().message, /lista de este local/);
  await req(admin.token, 'PUT', '/variant-prices', { variantId: variant.id, priceListId: mini.id, price: 990 });
  assert.equal(await seen('&assortment=1'), true);
  await req(admin.token, 'POST', '/stock/adjustments', { branchId: nb.id, variantId: variant.id, quantity: 2, notes: run }, 201);
  await req(admin.token, 'POST', '/sales', nbSale, 409); // 1190 ya no es el precio en este local
  await req(admin.token, 'POST', '/sales', { ...nbSale, lines: [{ ...payload.lines[0], unitPrice: 990, subtotal: 1980 }], payments: [{ method: 'CASH', amount: 1980 }] }, 201);
  await app.inject({ method: 'DELETE', url: `/api/v1/variant-prices?variantId=${variant.id}&priceListId=${mini.id}`, headers: { authorization: `Bearer ${admin.token}` } });
  assert.equal(await seen('&assortment=1'), false);
  await req(admin.token, 'POST', `/cash-sessions/${nbSes.id}/close`, { declaredCash: 1980 });
  await req(admin.token, 'PATCH', `/organization/branches/${nb.id}`, { isActive: false });
  assertions += 12;

  // Límite por cuenta: 5 intentos por minuto aunque cambie la IP.
  for (let i = 0; i < 6; i++) {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: `127.0.1.${i}`, payload: { email: `nobody-${run}@test.local`, password: 'wrong' } });
    assert.equal(r.statusCode, i < 5 ? 401 : 429);
  }
  // Límite por IP: 10 por minuto aunque se roten cuentas y se falsee el inicio de
  // X-Forwarded-For (solo cuenta la entrada que agrega el proxy, a la derecha).
  for (let i = 0; i < 11; i++) {
    const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: '127.0.0.9',
      headers: { 'x-forwarded-for': `6.6.6.${i}, 203.0.113.7` }, payload: { email: `nobody-${run}-${i}@test.local`, password: 'wrong' } });
    assert.equal(r.statusCode, i < 10 ? 401 : 429);
  }
  console.log(`SECURITY OK: ${assertions} checks plus rate limiting, totals, audit and concurrent refunds.`);
} finally {
  await app.prisma.user.updateMany({ where: { id: { in: users } }, data: { isActive: false } });
  await app.close();
}
