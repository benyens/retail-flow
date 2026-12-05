// Prueba de integración de la tanda "extras": importación de catálogo (y lo que se sume).
// Crea sus propias sucursales, usuarios y productos (EXT-...) y desactiva sucursales y
// usuarios al terminar.
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';

const app = await buildApp();
await app.ready();
const run = `EXT-${Date.now()}`;
const users: string[] = [];
const branches: string[] = [];
let checks = 0;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
async function req(token: string, method: Method, path: string, payload?: object, expected = 200) {
  const r = await app.inject({ method, url: `/api/v1${path}`, headers: { authorization: `Bearer ${token}` }, payload });
  assert.equal(r.statusCode, expected, `${method} ${path}: ${r.body}`); checks++;
  return r.body ? r.json() : undefined;
}

try {
  const seed = await app.prisma.user.findUniqueOrThrow({ where: { email: 'admin@retailflow.local' } });
  const company = await app.prisma.company.findFirstOrThrow({ orderBy: { id: 'asc' } });
  const [A, B] = await Promise.all(['A', 'B'].map(n =>
    app.prisma.branch.create({ data: { companyId: company.id, name: `${run}-${n}`, address: 'Pruebas' } })));
  branches.push(A.id, B.id);
  async function actor(role: 'ADMIN' | 'MANAGER' | 'CASHIER', branchIds: string[], tag: string) {
    const user = await app.prisma.user.create({ data: { name: `${run}-${tag}`, rut: run, email: `${run}-${tag}@test.local`, role,
      passwordHash: seed.passwordHash, branches: { create: branchIds.map(branchId => ({ branchId })) } } });
    users.push(user.id);
    return { user, token: app.jwt.sign({ sub: user.id, role, email: user.email, name: user.name, rut: user.rut, branchIds }) };
  }
  const admin = await actor('ADMIN', [A.id, B.id], 'admin');
  const mgrB = await actor('MANAGER', [B.id], 'mgrB');
  const cashier = await actor('CASHIER', [A.id], 'cashier');
  const list = await app.prisma.priceList.findFirstOrThrow({ where: { isDefault: true } });

  // ---------------- Importación de catálogo ----------------
  const sku = (n: number) => `${run}-${n}`;
  const stamp = String(Date.now());
  const barcode = (n: number) => `${stamp}${n}`.slice(-13);
  const base = { updateExisting: true, priceListId: list.id, branchId: A.id };
  const rows = [
    { row: 2, sku: sku(1), barcode: barcode(1), name: `${run} Arroz 1kg`, category: `${run} Abarrotes`, unit: 'un', price: 1490, cost: 900, stock: 12, minStock: 3 },
    { row: 3, sku: sku(2), name: `${run} Aceite 1L`, category: `${run} Abarrotes`, price: 2590, stock: 5 },
    { row: 4, name: `${run} Sin SKU`, price: 500 },
    { row: 5, sku: sku(1), name: 'Repetido', price: 1 },              // SKU repetido en el archivo
    { row: 6, sku: sku(6), name: `${run} Negativo`, price: -5 },      // precio inválido
    { row: 7, sku: sku(7) },                                          // nuevo sin nombre
  ];
  await req(cashier.token, 'POST', '/catalog/import', { ...base, dryRun: true, rows }, 403);
  await req(mgrB.token, 'POST', '/catalog/import', { ...base, dryRun: true, rows }, 403); // sin acceso al local A
  await req(admin.token, 'POST', '/catalog/import', { ...base, priceListId: undefined, dryRun: true, rows }, 409); // falta la lista
  const preview = await req(admin.token, 'POST', '/catalog/import', { ...base, dryRun: true, rows });
  assert.deepEqual(preview.rows.map((r: { action: string }) => r.action), ['create', 'create', 'create', 'error', 'error', 'error']); checks++;
  assert.equal(preview.created, 3); assert.equal(preview.errors, 3); checks += 2;
  assert.equal(await app.prisma.variant.count({ where: { sku: { startsWith: run } } }), 0); checks++; // la revisión no escribe

  const done = await req(admin.token, 'POST', '/catalog/import', { ...base, dryRun: false, rows });
  assert.equal(done.created, 3); checks++;
  const arroz = await app.prisma.variant.findUniqueOrThrow({ where: { sku: sku(1) }, include: { product: { include: { category: true } }, prices: true, stocks: true } });
  assert.equal(arroz.product.name, `${run} Arroz 1kg`); assert.equal(arroz.product.category?.name, `${run} Abarrotes`);
  assert.equal(arroz.unit, 'UN'); assert.equal(arroz.barcode, barcode(1)); assert.equal(Number(arroz.lastPurchaseCost), 900);
  assert.equal(Number(arroz.prices.find(p => p.priceListId === list.id)?.price), 1490);
  assert.equal(Number(arroz.stocks.find(s => s.branchId === A.id)?.quantity), 12); assert.equal(Number(arroz.stocks.find(s => s.branchId === A.id)?.minQuantity), 3);
  checks += 8;
  const generated = await app.prisma.variant.findFirstOrThrow({ where: { product: { name: `${run} Sin SKU` } } });
  assert.match(generated.sku, /^SKU-/); checks++;
  const movement = await app.prisma.inventoryMovement.findFirstOrThrow({ where: { branchId: A.id, referenceType: 'CatalogImport' }, include: { lines: true } });
  assert.equal(movement.lines.length, 2); checks++; // arroz (12) y aceite (5)
  const audit = await req(admin.token, 'GET', '/audit-logs?entityType=CatalogImport');
  assert.ok(audit.some((l: { action: string; afterData?: { created?: number } }) => l.action === 'IMPORT_CATALOG' && l.afterData?.created === 3)); checks++;

  // Reimportar: cambia precio y stock (fija el valor), una fila sin cambios, y aviso de nombre repetido.
  const again = await req(admin.token, 'POST', '/catalog/import', { ...base, dryRun: false, rows: [
    { row: 2, sku: sku(1), price: 1590, stock: 10 },
    { row: 3, sku: sku(2), price: 2590 },
    { row: 4, barcode: barcode(1), cost: 950 },                        // por código de barras
    { row: 5, name: `${run} Sin SKU`, price: 500 },                     // se duplicaría
    { row: 6, sku: sku(9), barcode: barcode(1), name: 'Otro', price: 1 }, // código ajeno
  ] });
  assert.deepEqual(again.rows.map((r: { action: string }) => r.action), ['update', 'unchanged', 'update', 'create', 'error']); checks++;
  assert.ok(again.rows[3].messages.some((m: string) => m.includes('ya existe un producto con este nombre'))); checks++;
  const arroz2 = await app.prisma.variant.findUniqueOrThrow({ where: { sku: sku(1) }, include: { prices: true, stocks: true } });
  assert.equal(Number(arroz2.prices.find(p => p.priceListId === list.id)?.price), 1590);
  assert.equal(Number(arroz2.stocks.find(s => s.branchId === A.id)?.quantity), 10); assert.equal(Number(arroz2.lastPurchaseCost), 950); checks += 3;
  const keep = await req(admin.token, 'POST', '/catalog/import', { ...base, updateExisting: false, dryRun: true, rows: [{ row: 2, sku: sku(1), price: 9999 }] });
  assert.equal(keep.rows[0].action, 'unchanged'); checks++;

  // ---------------- Categoría del producto (por id) y errores del catálogo ----------------
  // El Catálogo mandaba el nombre de la categoría y el servidor respondía 500 (clave foránea).
  const abarrotes = arroz.product.category!;
  const bebidas = await req(admin.token, 'POST', '/product-categories', { name: `${run} Bebidas` }, 201);
  await req(admin.token, 'POST', '/product-categories', { name: `${run} Bebidas` }, 409); // nombre repetido
  await req(cashier.token, 'POST', '/product-categories', { name: `${run} Cajero` }, 403);
  assert.equal((await req(admin.token, 'PATCH', `/products/${arroz.productId}`, { category: bebidas.id })).category, bebidas.id); checks++;
  const byName = await req(admin.token, 'PATCH', `/products/${arroz.productId}`, { category: abarrotes.name }, 409); // un nombre, no un id
  assert.match(byName.message, /categoría elegida no existe/); checks++;
  await req(admin.token, 'POST', '/products', { name: `${run} Categoría inválida`, category: 'no-existe', isActive: true }, 409);
  assert.equal(await app.prisma.product.count({ where: { name: `${run} Categoría inválida` } }), 0); checks++;
  assert.equal((await req(admin.token, 'PATCH', `/products/${arroz.productId}`, { category: '' })).category, ''); checks++; // sin categoría
  await req(admin.token, 'PATCH', `/products/${arroz.productId}`, { category: abarrotes.id });
  await req(admin.token, 'PATCH', `/products/${run}-no-existe`, { name: 'x' }, 404); // antes 500
  const dupSku = await req(admin.token, 'POST', '/variants', { productId: arroz.productId, variantGroupId: arroz.variantGroupId,
    sku: sku(1), name: 'Otra', unit: 'UN', attributes: {}, isActive: true }, 409); // SKU repetido: antes 500
  assert.equal(dupSku.error, 'CONFLICT'); checks++;

  // ---------------- Fecha de cambio de precios (etiquetas) ----------------
  const priceRow = await app.prisma.salesVariantPrice.findUniqueOrThrow({ where: { variantId_priceListId: { variantId: arroz.id, priceListId: list.id } } });
  await new Promise(r => setTimeout(r, 20));
  await req(admin.token, 'PUT', '/variant-prices', { variantId: arroz.id, priceListId: list.id, price: Number(priceRow.price) });
  const same = await app.prisma.salesVariantPrice.findUniqueOrThrow({ where: { id: priceRow.id } });
  assert.equal(same.changedAt.getTime(), priceRow.changedAt.getTime()); checks++; // mismo precio: no cambia la fecha
  await req(admin.token, 'PUT', '/variant-prices', { variantId: arroz.id, priceListId: list.id, price: Number(priceRow.price) + 10 });
  const moved = await app.prisma.salesVariantPrice.findUniqueOrThrow({ where: { id: priceRow.id } });
  assert.ok(moved.changedAt > priceRow.changedAt); checks++;
  const listed = await req(admin.token, 'GET', '/variant-prices');
  assert.equal(listed.find((x: { id: string; changedAt?: string }) => x.id === priceRow.id)?.changedAt, moved.changedAt.toISOString()); checks++;

  // ---------------- Fiado / cuenta corriente ----------------
  const unit = Number((await app.prisma.salesVariantPrice.findUniqueOrThrow({ where: { variantId_priceListId: { variantId: arroz.id, priceListId: list.id } } })).price);
  await app.prisma.stock.update({ where: { branchId_variantId: { branchId: A.id, variantId: arroz.id } }, data: { quantity: { increment: 100 } } });
  const register = await app.prisma.cashRegister.create({ data: { branchId: A.id, name: run, code: `${run}-1` } });
  const register2 = await app.prisma.cashRegister.create({ data: { branchId: A.id, name: run, code: `${run}-2` } });
  const cs = await req(cashier.token, 'POST', '/cash-sessions', { cashRegisterId: register.id, initialFund: 0 }, 201);
  const mgrA = await actor('MANAGER', [A.id], 'mgrA');
  const ms = await req(mgrA.token, 'POST', '/cash-sessions', { cashRegisterId: register2.id, initialFund: 0 }, 201);
  const customer = await req(cashier.token, 'POST', '/customers', { name: `${run} Vecina`, rut: `${Date.now() % 100000000}-K`, phone: '+56911111111' }, 201);
  assert.equal(customer.balance, 0); assert.equal(customer.creditLimit, null); checks += 2;
  const fiado = (sessionId: string, qty: number, account: number, cash = 0, customerId: string | null = customer.id) => ({
    branchId: A.id, sessionId, customerId, docType: 'BOLETA',
    lines: [{ variantId: arroz.id, variantGroupId: arroz.variantGroupId, quantity: qty, unitPrice: unit, priceSource: 'NORMAL', discountAmount: 0, subtotal: unit * qty }],
    payments: [...(account ? [{ method: 'ACCOUNT', amount: account }] : []), ...(cash ? [{ method: 'CASH', amount: cash }] : [])],
  });
  await req(cashier.token, 'POST', '/sales', fiado(cs.id, 1, unit), 409);                           // sin fiado habilitado
  await req(cashier.token, 'PUT', `/customers/${customer.id}/credit`, { creditLimit: 10 * unit }, 403); // el cajero no pone cupos
  await req(mgrA.token, 'PUT', `/customers/${customer.id}/credit`, { creditLimit: 10 * unit });
  await req(cashier.token, 'POST', '/sales', fiado(cs.id, 1, unit, 0, null), 409);                  // fiado sin cliente
  const s1 = await req(cashier.token, 'POST', '/sales', fiado(cs.id, 3, 3 * unit), 201);
  const s2 = await req(cashier.token, 'POST', '/sales', fiado(cs.id, 2, unit, unit), 201);          // mitad fiado, mitad efectivo
  let c = (await req(admin.token, 'GET', `/customers/${customer.id}/account`)).customer;
  assert.equal(c.balance, 4 * unit); checks++;
  const over = await app.inject({ method: 'POST', url: '/api/v1/sales', headers: { authorization: `Bearer ${cashier.token}` }, payload: fiado(cs.id, 7, 7 * unit) });
  assert.equal(over.statusCode, 409); assert.match(over.json().message, /cupo/); checks += 2;       // 4 + 7 > 10
  // Dos ventas a la vez que juntas pasan el cupo: entra una sola.
  const race = await Promise.all([fiado(cs.id, 4, 4 * unit), fiado(ms.id, 4, 4 * unit)].map((body, i) =>
    app.inject({ method: 'POST', url: '/api/v1/sales', headers: { authorization: `Bearer ${(i ? mgrA : cashier).token}` }, payload: body })));
  assert.deepEqual(race.map(r => r.statusCode).sort(), [201, 409]); checks++;
  c = (await req(admin.token, 'GET', `/customers/${customer.id}/account`)).customer;
  assert.equal(c.balance, 8 * unit); checks++;

  // Abonos
  await req(cashier.token, 'POST', `/customers/${customer.id}/account/payments`, { branchId: A.id, amount: 1000, method: 'CASH' }, 409);              // efectivo sin caja
  await req(cashier.token, 'POST', `/customers/${customer.id}/account/payments`, { branchId: A.id, amount: 1000, method: 'CASH', sessionId: ms.id }, 403); // caja ajena (AccessService)
  await req(cashier.token, 'POST', `/customers/${customer.id}/account/payments`, { branchId: A.id, amount: 9 * unit, method: 'CASH', sessionId: cs.id }, 409); // más que la deuda
  await req(mgrB.token, 'POST', `/customers/${customer.id}/account/payments`, { branchId: A.id, amount: 1000, method: 'TRANSFER' }, 403);            // local ajeno
  const expectedBefore = Number((await app.prisma.cashSession.findUniqueOrThrow({ where: { id: cs.id } })).expectedCash);
  const pay = await req(cashier.token, 'POST', `/customers/${customer.id}/account/payments`, { branchId: A.id, amount: 2 * unit, method: 'CASH', sessionId: cs.id }, 201);
  assert.equal(pay.balanceAfter, 6 * unit); checks++;
  assert.equal(Number((await app.prisma.cashSession.findUniqueOrThrow({ where: { id: cs.id } })).expectedCash), expectedBefore + 2 * unit); checks++;
  assert.ok(await app.prisma.cashMovement.findFirst({ where: { cashSessionId: cs.id, concept: 'ACCOUNT_PAYMENT', amount: 2 * unit } })); checks++;
  await req(admin.token, 'POST', `/customers/${customer.id}/account/payments`, { branchId: A.id, amount: unit, method: 'TRANSFER', notes: 'Transferencia BancoEstado' }, 201);

  // Devolución de algo fiado: va a la cuenta, no en efectivo.
  await req(mgrA.token, 'POST', '/sales/credit-notes', { originalSaleId: s1.document.id, refType: 'DEVOLUCION_PARCIAL', lines: [{ variantId: arroz.id, quantity: 1 }], refundMethod: 'CASH' }, 409);
  await req(mgrA.token, 'POST', '/sales/credit-notes', { originalSaleId: s1.document.id, refType: 'DEVOLUCION_PARCIAL', lines: [{ variantId: arroz.id, quantity: 1 }], refundMethod: 'ACCOUNT' }, 201);
  // Anulación de una venta fiada: devuelve lo fiado.
  await req(mgrA.token, 'POST', `/sales/${s2.document.id}/void`, { reason: 'Error de digitación' });
  c = (await req(admin.token, 'GET', `/customers/${customer.id}/account`)).customer;
  assert.equal(c.balance, 6 * unit - unit - unit - unit); checks++;                                // 6 − transf − devolución − anulación
  // Ajuste (saldo inicial de la libreta)
  await req(cashier.token, 'POST', `/customers/${customer.id}/account/adjustments`, { branchId: A.id, amount: 5000, notes: 'Saldo libreta' }, 403);
  await req(mgrA.token, 'POST', `/customers/${customer.id}/account/adjustments`, { branchId: A.id, amount: 5000, notes: 'Saldo libreta' }, 201);
  const account = await req(cashier.token, 'GET', `/customers/${customer.id}/account`);
  assert.equal(account.customer.balance, 3 * unit + 5000); checks++;
  assert.equal(account.entries[0].balanceAfter, account.customer.balance); checks++;               // el último movimiento cuadra
  assert.deepEqual([...new Set(account.entries.map((e: { type: string }) => e.type))].sort(), ['ADJUSTMENT', 'CHARGE', 'PAYMENT', 'REFUND', 'VOID']); checks++;
  const charges = account.entries.filter((e: { type: string }) => e.type === 'CHARGE').reduce((s: number, e: { amount: number }) => s + e.amount, 0);
  assert.equal(charges, 3 * unit + unit + 4 * unit); checks++;
  const summary = await req(cashier.token, 'GET', `/cash-sessions/${cs.id}/summary`);
  // s1 (3) + la venta de la carrera si fue en esta caja (4) − la devolución a la cuenta (1); s2 está anulada.
  assert.equal(summary.totalAccountSales, 3 * unit + 4 * unit * (race[0]!.statusCode === 201 ? 1 : 0) - unit); checks++;
  const dash = await req(admin.token, 'GET', `/reports/dashboard?branchId=${A.id}`);
  assert.ok(dash.receivables.total >= account.customer.balance && dash.receivables.customers >= 1); checks++;
  const customers = await req(cashier.token, 'GET', '/customers');
  assert.equal(customers.find((x: { id: string; balance: number }) => x.id === customer.id)?.balance, account.customer.balance); checks++;
  for (const [token, id] of [[cashier.token, cs.id], [mgrA.token, ms.id]] as const) {
    const sum = await req(token, 'GET', `/cash-sessions/${id}/summary`);
    await req(token, 'POST', `/cash-sessions/${id}/close`, { declaredCash: sum.expectedCash });
  }

  // ---------------- Pedido sugerido ----------------
  // Producto X: en B con mínimo 10; se compra a un proveedor, se venden 15 y vienen 2 en traslado.
  const X = sku(20);
  await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: B.id, dryRun: false, rows: [{ row: 2, sku: X, name: `${run} Detergente`, price: 1000, stock: 20, minStock: 10, cost: 500 }] });
  await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: A.id, dryRun: false, rows: [{ row: 2, sku: X, stock: 5 }] });
  const vx = await app.prisma.variant.findUniqueOrThrow({ where: { sku: X } });
  const supplier = await req(admin.token, 'POST', '/suppliers', { name: `${run} Distribuidora`, rut: `${Date.now() % 100000000}-1`, phone: '+56922222222' }, 201);
  await req(admin.token, 'POST', '/purchases', { branchId: B.id, supplierId: supplier.id, invoiceNumber: `${run}-F1`, invoiceDate: new Date().toISOString(), lines: [{ variantId: vx.id, quantity: 1, unitCost: 450 }] }, 201);
  const regB = await app.prisma.cashRegister.create({ data: { branchId: B.id, name: run, code: `${run}-B` } });
  const sb = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
  await req(mgrB.token, 'POST', '/sales', { branchId: B.id, sessionId: sb.id, customerId: null, docType: 'BOLETA',
    lines: [{ variantId: vx.id, variantGroupId: vx.variantGroupId, quantity: 15, unitPrice: 1000, priceSource: 'NORMAL', discountAmount: 0, subtotal: 15000 }],
    payments: [{ method: 'CASH', amount: 15000 }] }, 201);                                              // stock 21 → 6
  await req(admin.token, 'POST', '/stock-transfers', { fromBranchId: A.id, toBranchId: B.id, lines: [{ variantId: vx.id, quantity: 2 }] }, 201);
  await req(cashier.token, 'GET', `/reports/reorder?branchId=${B.id}`, undefined, 403);
  await req(mgrB.token, 'GET', `/reports/reorder?branchId=${A.id}`, undefined, 403);
  const findX = (r: { groups: { supplierName: string; items: { variantId: string }[] }[] }) => {
    const g = r.groups.find(gr => gr.items.some(i => i.variantId === vx.id));
    return { group: g, item: g?.items.find(i => i.variantId === vx.id) as Record<string, number> | undefined };
  };
  const r14 = findX(await req(mgrB.token, 'GET', `/reports/reorder?branchId=${B.id}&days=30&coverDays=14`));
  assert.equal(r14.group?.supplierName, `${run} Distribuidora`); checks++;
  // 15 vendidos en 30 días = 0,5/día; 14 días piden 7, pero el mínimo es 10 → 10 − 6 en stock − 2 en camino = 2.
  assert.deepEqual([r14.item?.suggested, r14.item?.stock, r14.item?.incoming, r14.item?.soldUnits, r14.item?.daysLeft, r14.item?.unitCost], [2, 6, 2, 15, 12, 450]); checks++;
  const r30 = findX(await req(mgrB.token, 'GET', `/reports/reorder?branchId=${B.id}&days=30&coverDays=30`));
  assert.equal(r30.item?.suggested, 15 - 6 - 2); checks++;                                       // 30 días piden 15
  await req(mgrB.token, 'GET', `/reports/reorder?branchId=${B.id}&days=3`, undefined, 422);
  const closeB = await req(mgrB.token, 'GET', `/cash-sessions/${sb.id}/summary`);
  await req(mgrB.token, 'POST', `/cash-sessions/${sb.id}/close`, { declaredCash: closeB.expectedCash });

  // ---------------- Cuentas por pagar ----------------
  const ymd = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const buy = (payment?: object, number = `${run}-${Math.random().toString(36).slice(2, 7)}`) => ({
    branchId: A.id, supplierId: supplier.id, invoiceNumber: number, invoiceDate: ymd(-40),
    lines: [{ variantId: arroz.id, quantity: 10, unitCost: 1000 }], ...(payment ? { payment } : {}),
  });
  const cash = await req(admin.token, 'POST', '/purchases', buy(), 201);                              // como antes: pagada
  assert.equal(cash.pending, 0); assert.equal(cash.paidAmount, cash.total); checks += 2;
  const credit = await req(admin.token, 'POST', '/purchases', buy({ paid: false, dueDate: ymd(-3) }), 201);
  assert.equal(credit.pending, credit.total); assert.equal(credit.dueDate, ymd(-3)); checks += 2;   // 10 × 1000 + IVA = 11.900
  const later = await req(admin.token, 'POST', '/purchases', buy({ paid: false }), 201);            // sin fecha: 30 días
  assert.equal(later.dueDate, ymd(-10)); checks++;
  // La misma factura (proveedor + número) no entra dos veces: ni repetida, ni con otras mayúsculas
  // o espacios, ni con dos envíos simultáneos (doble clic). Otro proveedor sí puede usar el número.
  const dupNumber = `${run}-DUP`;
  await req(admin.token, 'POST', '/purchases', buy(undefined, dupNumber), 201);
  const dup = await req(admin.token, 'POST', '/purchases', buy(undefined, ` ${dupNumber.toLowerCase()} `), 409);
  assert.match(dup.message, /ya está ingresada/); checks++;
  const twin = `${run}-TWIN`;
  const twins = await Promise.all([0, 1].map(() => app.inject({ method: 'POST', url: '/api/v1/purchases',
    headers: { authorization: `Bearer ${admin.token}` }, payload: buy(undefined, twin) })));
  assert.deepEqual(twins.map((r) => r.statusCode).sort(), [201, 409]); checks++;
  assert.equal(await app.prisma.purchaseInvoice.count({ where: { invoiceNumber: twin } }), 1); checks++;
  const dupSupplier = await req(admin.token, 'POST', '/suppliers', { name: `${run} Otro con mismo número`, rut: `${run}-DN` }, 201);
  await req(admin.token, 'POST', '/purchases', { ...buy(undefined, dupNumber), supplierId: dupSupplier.id }, 201);
  const renamed = await req(admin.token, 'POST', '/purchases', buy(undefined, `${run}-REN`), 201);
  await req(admin.token, 'PATCH', `/purchases/${renamed.id}`, { invoiceNumber: dupNumber }, 409);
  await req(admin.token, 'PATCH', `/purchases/${renamed.id}`, { invoiceNumber: `${run}-REN2` });
  await req(mgrB.token, 'GET', `/payables?branchId=${A.id}`, undefined, 403);
  await req(mgrB.token, 'POST', `/purchases/${credit.id}/payments`, { amount: 100, method: 'TRANSFER' }, 403);
  const overdue = await req(mgrA.token, 'GET', `/payables?branchId=${A.id}&status=overdue`);
  const row = overdue.find((r: { id: string }) => r.id === credit.id);
  assert.equal(row?.daysOverdue, 3); assert.equal(row?.supplierName, `${run} Distribuidora`); checks += 2;
  assert.ok(!(await req(mgrA.token, 'GET', `/payables?branchId=${A.id}`)).some((r: { id: string }) => r.id === cash.id)); checks++;
  await req(mgrA.token, 'POST', `/purchases/${credit.id}/payments`, { amount: credit.total + 1, method: 'TRANSFER' }, 409);
  const p1 = await req(mgrA.token, 'POST', `/purchases/${credit.id}/payments`, { amount: 4000, method: 'TRANSFER', notes: 'Abono 1' }, 201);
  assert.equal(p1.pending, credit.total - 4000); checks++;
  // Pago en efectivo desde la caja del encargado: sale de la caja.
  const ms2 = await req(mgrA.token, 'POST', '/cash-sessions', { cashRegisterId: register2.id, initialFund: 50000 }, 201);
  await req(mgrA.token, 'POST', `/purchases/${credit.id}/payments`, { amount: 1000, method: 'TRANSFER', sessionId: ms2.id }, 409); // solo efectivo sale de caja
  await req(mgrA.token, 'POST', `/purchases/${credit.id}/payments`, { amount: 2000, method: 'CASH', sessionId: ms2.id }, 201);
  assert.equal(Number((await app.prisma.cashSession.findUniqueOrThrow({ where: { id: ms2.id } })).expectedCash), 48000); checks++;
  assert.ok(await app.prisma.cashMovement.findFirst({ where: { cashSessionId: ms2.id, concept: 'SUPPLIER_PAYMENT', type: 'OUT', amount: 2000 } })); checks++;
  // Dos pagos a la vez por todo el saldo: entra uno.
  const left = credit.total - 6000;
  const both = await Promise.all([0, 1].map(() => app.inject({ method: 'POST', url: `/api/v1/purchases/${credit.id}/payments`, headers: { authorization: `Bearer ${mgrA.token}` }, payload: { amount: left, method: 'TRANSFER' } })));
  assert.deepEqual(both.map(r => r.statusCode).sort(), [201, 409]); checks++;
  const pays = await req(mgrA.token, 'GET', `/purchases/${credit.id}/payments`);
  assert.equal(pays.reduce((s: number, x: { amount: number }) => s + x.amount, 0), credit.total); checks++;
  assert.ok(!(await req(mgrA.token, 'GET', `/payables?branchId=${A.id}`)).some((r: { id: string }) => r.id === credit.id)); checks++; // pagada
  // Cambiar vencimiento
  await req(mgrA.token, 'PUT', `/purchases/${later.id}/due-date`, { dueDate: ymd(5) });
  const soon = (await req(mgrA.token, 'GET', `/payables?branchId=${A.id}`)).find((r: { id: string }) => r.id === later.id);
  assert.equal(soon?.daysToDue, 5); assert.equal(soon?.daysOverdue, 0); checks += 2;
  const dashA = await req(admin.token, 'GET', `/reports/dashboard?branchId=${A.id}`);
  assert.ok(dashA.payables.total >= later.total && dashA.payables.dueSoon >= later.total); checks++;
  const sumMs2 = await req(mgrA.token, 'GET', `/cash-sessions/${ms2.id}/summary`);
  await req(mgrA.token, 'POST', `/cash-sessions/${ms2.id}/close`, { declaredCash: sumMs2.expectedCash });

  // ---------------- Gastos y resultado del mes ----------------
  const chileToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const month = chileToday.slice(0, 7);
  const prevMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
  const gasto = (branchId: string, category: string, amount: number, date: string) => ({ branchId, category, description: `${run} ${category}`, amount, date, method: 'TRANSFER' });
  await req(cashier.token, 'POST', '/expenses', gasto(A.id, 'RENT', 1000, chileToday), 403);
  await req(mgrB.token, 'POST', '/expenses', gasto(A.id, 'RENT', 1000, chileToday), 403);
  await req(mgrB.token, 'POST', '/expenses', { ...gasto(B.id, 'RENT', 1000, chileToday), amount: -5 }, 422);
  await req(mgrB.token, 'POST', '/expenses', gasto(B.id, 'RENT', 1000, chileToday), 201);
  const old = await req(mgrB.token, 'POST', '/expenses', gasto(B.id, 'OTHER', 700, `${prevMonth}-15`), 201);
  const wrong = await req(admin.token, 'POST', '/expenses', gasto(A.id, 'UTILITIES', 999, chileToday), 201);
  await req(mgrB.token, 'DELETE', `/expenses/${wrong.id}`, undefined, 403);                         // gasto de otro local
  await req(admin.token, 'DELETE', `/expenses/${wrong.id}`);
  const listB = await req(mgrB.token, 'GET', `/expenses?branchId=${B.id}&from=${prevMonth}-01&to=${chileToday}`);
  assert.equal(listB.length, 2); assert.equal(listB[0].category, 'RENT'); checks += 2;
  // Gasto pagado con plata de la caja (caja chica): cuenta en el resultado sin registrarlo dos veces.
  const sb2 = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 10000 }, 201);
  await req(mgrB.token, 'POST', `/cash-sessions/${sb2.id}/movements`, { type: 'OUT', concept: 'PETTY_CASH_EXPENSE', amount: 2000, reason: 'Artículos de aseo' }, 201);
  const res = await req(mgrB.token, 'GET', `/reports/results?branchId=${B.id}&month=${month}`);
  // 15 detergentes a $1.000 (IVA incluido) con costo neto $450: venta neta 12.605, costo 6.750.
  assert.deepEqual([res.netRevenue, res.cost, res.grossProfit, res.expenses, res.cashExpenses, res.result], [12605, 6750, 5855, 1000, 2000, 2855]); checks++;
  assert.equal(res.byCategory[0]?.category, 'RENT'); assert.equal(res.months.length, 6); checks += 2;
  assert.equal(res.months[4].expenses, 700); assert.equal(res.months[5].month, month); checks += 2;
  await req(mgrB.token, 'GET', `/reports/results?branchId=${A.id}&month=${month}`, undefined, 403);
  await req(mgrB.token, 'GET', `/reports/results?branchId=${B.id}&month=2026-13`, undefined, 422);
  await req(admin.token, 'DELETE', `/expenses/${old.id}`);
  const sumB2 = await req(mgrB.token, 'GET', `/cash-sessions/${sb2.id}/summary`);
  await req(mgrB.token, 'POST', `/cash-sessions/${sb2.id}/close`, { declaredCash: sumB2.expectedCash });

  // ---------------- Vencimientos ----------------
  const cday = (offset: number) => new Date(Date.parse(`${chileToday}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const Y = sku(30);
  await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: B.id, dryRun: false, rows: [{ row: 2, sku: Y, name: `${run} Yogur`, price: 500, stock: 0, cost: 200 }] });
  const vy = await app.prisma.variant.findUniqueOrThrow({ where: { sku: Y } });
  const lotsOf = async (status: string, days = 7) =>
    (await req(mgrB.token, 'GET', `/stock-lots?branchId=${B.id}&status=${status}&days=${days}`) as { id: string; variantId: string; expiryDate: string; daysLeft: number; estimatedRemaining: number; quantity: number; source: string; invoiceNumber?: string; supplierName?: string; valueAtRisk?: number }[])
      .filter((l) => l.variantId === vy.id);
  // Una factura con dos lotes del mismo producto: 10 vencen en 3 días y 20 en 40 días. La línea sin fecha no crea lote.
  await req(mgrB.token, 'POST', '/purchases', { branchId: B.id, supplierId: supplier.id, invoiceNumber: `${run}-V1`, invoiceDate: chileToday, lines: [
    { variantId: vy.id, quantity: 10, unitCost: 200, expiryDate: cday(3) },
    { variantId: vy.id, quantity: 20, unitCost: 200, expiryDate: cday(40) },
    { variantId: vx.id, quantity: 1, unitCost: 450 },
  ] }, 201);
  await req(mgrB.token, 'POST', '/purchases', { branchId: B.id, supplierId: supplier.id, invoiceNumber: `${run}-V2`, invoiceDate: chileToday,
    lines: [{ variantId: vy.id, quantity: 1, unitCost: 200, expiryDate: '2026-02-30' }] }, 422);
  assert.equal(await app.prisma.stockLot.count({ where: { variantId: vx.id } }), 0); checks++;
  let open = await lotsOf('open');
  assert.deepEqual(open.map((l) => [l.expiryDate, l.estimatedRemaining]), [[cday(3), 10], [cday(40), 20]]); checks++;
  let review = await lotsOf('review');
  assert.deepEqual(review.map((l) => [l.daysLeft, l.estimatedRemaining, l.source, l.invoiceNumber, l.supplierName, l.valueAtRisk]), [[3, 10, 'PURCHASE', `${run}-V1`, `${run} Distribuidora`, 2000]]); checks++;
  // Se venden 25: lo que entró primero se vendió primero → quedan 5, todos del lote de 40 días.
  const sb3 = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
  await req(mgrB.token, 'POST', '/sales', { branchId: B.id, sessionId: sb3.id, customerId: null, docType: 'BOLETA',
    lines: [{ variantId: vy.id, variantGroupId: vy.variantGroupId, quantity: 25, unitPrice: 500, priceSource: 'NORMAL', discountAmount: 0, subtotal: 12500 }],
    payments: [{ method: 'CASH', amount: 12500 }] }, 201);
  assert.equal((await lotsOf('review')).length, 0); checks++;
  assert.deepEqual((await lotsOf('all')).map((l) => l.estimatedRemaining), [0, 5]); checks++;
  // Anotado a mano: 4 vencidos hace 2 días. Se cree lo que dijo la persona (quedan 4 de esos y 1 del otro).
  await req(cashier.token, 'POST', '/stock-lots', { branchId: A.id, variantId: vy.id, expiryDate: cday(-2), quantity: 4 }, 403);
  await req(mgrB.token, 'POST', '/stock-lots', { branchId: A.id, variantId: vy.id, expiryDate: cday(-2), quantity: 4 }, 403);
  await req(mgrB.token, 'POST', '/stock-lots', { branchId: B.id, variantId: vy.id, expiryDate: cday(-2), quantity: 0 }, 422);
  const manual = await req(mgrB.token, 'POST', '/stock-lots', { branchId: B.id, variantId: vy.id, expiryDate: cday(-2), quantity: 4, notes: 'Repisa del fondo' }, 201);
  review = await lotsOf('review');
  assert.deepEqual(review.map((l) => [l.id, l.daysLeft, l.estimatedRemaining, l.source]), [[manual.id, -2, 4, 'MANUAL']]); checks++;
  assert.deepEqual((await lotsOf('expired')).map((l) => l.id), [manual.id]); checks++;
  const dashB = await req(mgrB.token, 'GET', `/reports/dashboard?branchId=${B.id}`);
  assert.equal(dashB.expiring.expired >= 1, true); assert.equal(dashB.expiring.value >= 800, true); checks += 2;
  // Dar de baja 3 vencidos: baja el stock (5 → 2) con un ajuste y el lote queda en 1.
  const adminLot = await req(admin.token, 'POST', '/stock-lots', { branchId: A.id, variantId: vy.id, expiryDate: cday(10), quantity: 1 }, 201);
  await req(mgrB.token, 'POST', `/stock-lots/${adminLot.id}/write-off`, { quantity: 1 }, 403);         // lote de otro local
  await req(mgrB.token, 'POST', `/stock-lots/${manual.id}/write-off`, { quantity: 5 }, 409);           // el lote tiene 4
  const off = await req(mgrB.token, 'POST', `/stock-lots/${manual.id}/write-off`, { quantity: 3, notes: 'Vencidos' });
  assert.deepEqual([off.quantity, off.stock, off.closed], [1, 2, false]); checks++;
  const offMove = await app.prisma.inventoryMovement.findFirstOrThrow({ where: { referenceType: 'StockLot', referenceId: manual.id }, include: { lines: true } });
  assert.deepEqual([offMove.type, Number(offMove.lines[0]?.quantity), Number(offMove.lines[0]?.newStock)], ['ADJUSTMENT', -3, 2]); checks++;
  // Dos bajas a la vez de la última unidad: solo una pasa.
  const offRace = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url: `/api/v1/stock-lots/${manual.id}/write-off`, headers: { authorization: `Bearer ${mgrB.token}` }, payload: { quantity: 1 } })));
  assert.deepEqual(offRace.map((r) => r.statusCode).sort(), [200, 409]); checks++;
  const closedLot = await app.prisma.stockLot.findUniqueOrThrow({ where: { id: manual.id } });
  assert.deepEqual([Number(closedLot.quantity), closedLot.closedReason], [0, 'WRITTEN_OFF']); checks++;
  assert.equal(Number((await app.prisma.stock.findUniqueOrThrow({ where: { branchId_variantId: { branchId: B.id, variantId: vy.id } } })).quantity), 1); checks++;
  // "Quedan 2" en el lote de 3 días: cuenta como revisado y se lleva el stock que queda (1).
  const threeDays = open.find((l) => l.expiryDate === cday(3))!;
  await req(mgrB.token, 'PUT', `/stock-lots/${threeDays.id}`, {}, 422);
  await req(mgrB.token, 'PUT', `/stock-lots/${threeDays.id}`, { quantity: 2 });
  review = await lotsOf('review');
  assert.deepEqual(review.map((l) => [l.id, l.estimatedRemaining, l.quantity]), [[threeDays.id, 1, 2]]); checks++;
  await req(mgrB.token, 'POST', `/stock-lots/${threeDays.id}/close`);
  await req(mgrB.token, 'POST', `/stock-lots/${threeDays.id}/close`, undefined, 409);
  await req(mgrB.token, 'POST', `/stock-lots/${threeDays.id}/write-off`, { quantity: 1 }, 409);
  assert.equal((await lotsOf('review')).length, 0); checks++;
  open = await lotsOf('open');
  assert.deepEqual(open.map((l) => [l.expiryDate, l.estimatedRemaining]), [[cday(40), 1]]); checks++;
  await req(cashier.token, 'GET', `/stock-lots?branchId=${A.id}`, undefined, 403);
  await req(mgrB.token, 'GET', `/stock-lots?branchId=${A.id}`, undefined, 403);
  const audits = await app.prisma.auditLog.count({ where: { entityType: 'StockLot', entityId: { in: [manual.id, threeDays.id] } } });
  assert.equal(audits >= 5, true); checks++;                                                          // creado, 2 bajas, ajuste, cierre
  const sum3 = await req(mgrB.token, 'GET', `/cash-sessions/${sb3.id}/summary`);
  await req(mgrB.token, 'POST', `/cash-sessions/${sb3.id}/close`, { declaredCash: sum3.expectedCash });

  // ---------------- Precios en bloque ----------------
  const priceOfVariant = async (variantId: string) => app.prisma.salesVariantPrice.findUniqueOrThrow({ where: { variantId_priceListId: { variantId, priceListId: list.id } } });
  const pArroz = await priceOfVariant(arroz.id), pX = await priceOfVariant(vx.id);
  const bulkBody = { priceListId: list.id, changes: [
    { variantId: arroz.id, from: Number(pArroz.price), price: Number(pArroz.price) + 100 },
    { variantId: vx.id, from: Number(pX.price), price: Number(pX.price) },                           // igual: no cuenta
  ] };
  await req(cashier.token, 'POST', '/variant-prices/bulk', bulkBody, 403);
  await req(admin.token, 'POST', '/variant-prices/bulk', { ...bulkBody, changes: [bulkBody.changes[0], bulkBody.changes[0]] }, 422);
  await req(admin.token, 'POST', '/variant-prices/bulk', { ...bulkBody, changes: [{ ...bulkBody.changes[0], price: 10.5 }] }, 422);
  await req(admin.token, 'POST', '/variant-prices/bulk', { ...bulkBody, priceListId: 'no-existe' }, 404);
  const bulk1 = await req(mgrB.token, 'POST', '/variant-prices/bulk', bulkBody);
  assert.deepEqual([bulk1.updated, bulk1.skipped], [1, []]); checks++;
  const pArroz2 = await priceOfVariant(arroz.id), pX2 = await priceOfVariant(vx.id);
  assert.equal(Number(pArroz2.price), Number(pArroz.price) + 100); checks++;
  assert.equal(pArroz2.changedAt > pArroz.changedAt, true); assert.equal(pX2.changedAt.getTime(), pX.changedAt.getTime()); checks += 2;
  // Con el precio viejo (alguien lo cambió entretanto) se salta.
  const bulk2 = await req(admin.token, 'POST', '/variant-prices/bulk', { priceListId: list.id, changes: [{ variantId: arroz.id, from: Number(pArroz.price), price: 1 }] });
  assert.deepEqual([bulk2.updated, bulk2.skipped], [0, [arroz.id]]); checks++;
  assert.equal(Number((await priceOfVariant(arroz.id)).price), Number(pArroz.price) + 100); checks++;
  const bulkAudit = await app.prisma.auditLog.findFirstOrThrow({ where: { action: 'BULK_SET_PRICE', entityId: list.id }, orderBy: { createdAt: 'desc' } });
  assert.equal((bulkAudit.afterData as { skipped: number }).skipped, 1); checks++;
  // Último proveedor de cada producto, solo de las compras de mis locales.
  const lastB = await req(mgrB.token, 'GET', '/purchases/last-suppliers') as { variantId: string; supplierName: string }[];
  assert.equal(lastB.find((r) => r.variantId === vx.id)?.supplierName, `${run} Distribuidora`); checks++;
  assert.equal(lastB.some((r) => r.variantId === arroz.id), false); checks++;                     // arroz se compró en A
  await req(cashier.token, 'GET', '/purchases/last-suppliers', undefined, 403);

  // ---------------- Conteo de billetes y cierres ----------------
  await req(mgrB.token, 'POST', '/purchases', { branchId: B.id, supplierId: supplier.id, invoiceNumber: `${run}-C1`, invoiceDate: chileToday, lines: [{ variantId: vx.id, quantity: 5, unitCost: 450 }] }, 201);
  const badOpen = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 30000, count: { '20000': 1, '5000': 1 } }, 422);
  assert.match(badOpen.message, /suma \$25\.000 y el monto es \$30\.000/); checks++;
  await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 30000, count: { '3000': 10 } }, 422);   // no existe
  const sc = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 30000, count: { '20000': 1, '5000': 1, '1000': 5, '500': 0 } }, 201);
  assert.deepEqual(sc.openingCount, { '20000': 1, '5000': 1, '1000': 5 }); checks++;
  await req(mgrB.token, 'POST', '/sales', { branchId: B.id, sessionId: sc.id, customerId: null, docType: 'BOLETA',
    lines: [{ variantId: vx.id, variantGroupId: vx.variantGroupId, quantity: 1, unitPrice: 1000, priceSource: 'NORMAL', discountAmount: 0, subtotal: 1000 }],
    payments: [{ method: 'CASH', amount: 1000 }] }, 201);
  const closeCount = { '20000': 1, '10000': 1, '500': 1, '100': 4 };                                       // $30.900: faltan $100
  await req(mgrB.token, 'POST', `/cash-sessions/${sc.id}/close`, { declaredCash: 31000, count: closeCount }, 422);
  const closedS = await req(mgrB.token, 'POST', `/cash-sessions/${sc.id}/close`, { declaredCash: 30900, count: closeCount, notes: 'Faltan 100' });
  assert.deepEqual([closedS.difference, closedS.closingCount], [-100, closeCount]); checks++;
  const hist = await req(mgrB.token, 'GET', `/cash-sessions?branchId=${B.id}&from=${chileToday}&to=${chileToday}`) as { id: string; difference: number; salesNet: number; salesCount: number; userName: string; registerName: string; closingNotes?: string }[];
  const histRow = hist.find((h) => h.id === sc.id);
  assert.deepEqual([histRow?.difference, histRow?.salesNet, histRow?.salesCount, histRow?.registerName, histRow?.closingNotes], [-100, 1000, 1, regB.name, 'Faltan 100']); checks++;
  assert.equal(!!histRow?.userName, true); checks++;
  assert.equal(hist.some((h) => h.id === sb3.id), true); checks++;                                        // los otros cierres de hoy
  const tomorrow = new Date(Date.parse(`${chileToday}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  assert.equal((await req(mgrB.token, 'GET', `/cash-sessions?branchId=${B.id}&from=${tomorrow}&to=${tomorrow}`)).length, 0); checks++;
  await req(cashier.token, 'GET', `/cash-sessions?branchId=${A.id}&from=${chileToday}&to=${chileToday}`, undefined, 403);
  await req(mgrB.token, 'GET', `/cash-sessions?branchId=${A.id}&from=${chileToday}&to=${chileToday}`, undefined, 403);
  await req(mgrB.token, 'GET', `/cash-sessions?branchId=${B.id}&from=${tomorrow}&to=${chileToday}`, undefined, 422);
  const closedSum = await req(mgrB.token, 'GET', `/cash-sessions/${sc.id}/summary`);
  assert.deepEqual([closedSum.registerName, closedSum.branchName, closedSum.session.openingCount], [regB.name, B.name, { '20000': 1, '5000': 1, '1000': 5 }]); checks++;
  // Sin conteo sigue funcionando como antes.
  const plain = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
  assert.equal(plain.openingCount, undefined); checks++;
  await req(mgrB.token, 'POST', `/cash-sessions/${plain.id}/close`, { declaredCash: 0 });

  // ---------------- Cotizaciones ----------------
  const quoteBody = (branchId: string, lines: { variantId: string; quantity: number; discountAmount?: number }[], extra: Record<string, unknown> = {}) =>
    ({ branchId, customerName: `${run} Juan Pérez`, customerContact: '+56 9 1234 5678', validUntil: cday(15), lines, ...extra });
  const q1 = await req(mgrB.token, 'POST', '/quotes', quoteBody(B.id, [{ variantId: vx.id, quantity: 2, discountAmount: 100 }], { notes: 'Instalación incluida' }), 201);
  assert.equal(Number.isInteger(q1.number), true); assert.equal(q1.total, 1900); checks += 2;
  const q1d = await req(mgrB.token, 'GET', `/quotes/${q1.id}`);
  assert.deepEqual([q1d.lines[0].unitPrice, q1d.lines[0].subtotal, q1d.lines[0].priceSource, q1d.lines[0].currentPrice, q1d.customerName, q1d.status, q1d.expired],
    [1000, 1900, 'NORMAL', 1000, `${run} Juan Pérez`, 'OPEN', false]); checks++;
  assert.equal(!!q1d.company?.name, true); checks++;
  // El precio lo pone el servidor (lista del local o mayorista): lo que mande el cliente no cuenta.
  const mayorista = await app.prisma.priceList.findFirstOrThrow({ where: { type: 'MAYORISTA' } });
  await app.prisma.wholesaleTier.create({ data: { variantGroupId: vx.variantGroupId, priceListId: mayorista.id, minQty: 10, unitPrice: 800 } });
  const q2 = await req(mgrB.token, 'POST', '/quotes', quoteBody(B.id, [{ variantId: vx.id, quantity: 12, unitPrice: 1 } as never]), 201);
  const q2d = await req(mgrB.token, 'GET', `/quotes/${q2.id}`);
  assert.deepEqual([q2d.lines[0].unitPrice, q2d.lines[0].priceSource, q2d.total], [800, 'WHOLESALE', 9600]); checks++;
  await app.prisma.wholesaleTier.deleteMany({ where: { variantGroupId: vx.variantGroupId, minQty: 10 } });
  // Tope del cajero y validaciones.
  const cap = (await req(cashier.token, 'GET', '/settings/pos')).maxCashierDiscountPct as number;
  const overCap = await req(cashier.token, 'POST', '/quotes', quoteBody(A.id, [{ variantId: vx.id, quantity: 1, discountAmount: Math.ceil(1000 * cap / 100) + 50 }]), 409);
  assert.match(overCap.message, /supera tu tope/); checks++;
  await req(cashier.token, 'POST', '/quotes', quoteBody(A.id, [{ variantId: vx.id, quantity: 1, discountAmount: Math.ceil(1000 * cap / 100) }]), 201);
  await req(mgrB.token, 'POST', '/quotes', quoteBody(B.id, [{ variantId: vx.id, quantity: 1 }], { validUntil: cday(-1) }), 409);
  await req(mgrB.token, 'POST', '/quotes', quoteBody(B.id, [{ variantId: vx.id, quantity: 1 }, { variantId: vx.id, quantity: 2 }]), 409);
  await req(mgrB.token, 'POST', '/quotes', quoteBody(B.id, []), 422);
  await req(mgrB.token, 'POST', '/quotes', quoteBody(B.id, [{ variantId: vx.id, quantity: 1, discountAmount: 5000 }]), 409);
  await req(mgrB.token, 'POST', '/quotes', quoteBody(A.id, [{ variantId: vx.id, quantity: 1 }]), 403);
  await req(cashier.token, 'GET', `/quotes?branchId=${B.id}`, undefined, 403);
  await req(cashier.token, 'GET', `/quotes/${q1.id}`, undefined, 403);
  await req(cashier.token, 'POST', `/quotes/${q1.id}/cancel`, undefined, 403);
  // Listado y búsqueda.
  const openB = await req(mgrB.token, 'GET', `/quotes?branchId=${B.id}&status=open`) as { id: string }[];
  assert.equal(openB.some((q) => q.id === q1.id), true); checks++;
  const byNumber = await req(mgrB.token, 'GET', `/quotes?branchId=${B.id}&status=all&search=${q1.number}`) as { id: string; number: number }[];
  assert.deepEqual(byNumber.filter((q) => q.number === q1.number).map((q) => q.id), [q1.id]); checks++;   // (el nombre de prueba también tiene dígitos)
  assert.equal((await req(mgrB.token, 'GET', `/quotes?branchId=${B.id}&status=all&search=${encodeURIComponent('juan pérez')}`)).length >= 2, true); checks++;
  // Editar y vender desde el POS.
  const q1u = await req(mgrB.token, 'PUT', `/quotes/${q1.id}`, quoteBody(B.id, [{ variantId: vx.id, quantity: 3, discountAmount: 0 }]));
  assert.equal(q1u.total, 3000); checks++;
  const sq = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
  const soldSale = await req(mgrB.token, 'POST', '/sales', { branchId: B.id, sessionId: sq.id, customerId: null, docType: 'BOLETA', quoteId: q1.id,
    lines: [{ variantId: vx.id, variantGroupId: vx.variantGroupId, quantity: 3, unitPrice: 1000, priceSource: 'NORMAL', discountAmount: 0, subtotal: 3000 }],
    payments: [{ method: 'CASH', amount: 3000 }] }, 201);
  const q1s = await req(mgrB.token, 'GET', `/quotes/${q1.id}`);
  assert.deepEqual([q1s.status, q1s.salesDocumentId], ['SOLD', soldSale.document.id]); checks++;
  await req(mgrB.token, 'PUT', `/quotes/${q1.id}`, quoteBody(B.id, [{ variantId: vx.id, quantity: 1 }]), 409);
  await req(mgrB.token, 'POST', `/quotes/${q1.id}/cancel`, undefined, 409);
  // Una cotización de otro local no se marca (la venta igual pasa).
  const qa = await req(admin.token, 'POST', '/quotes', quoteBody(A.id, [{ variantId: vx.id, quantity: 1 }]), 201);
  await req(mgrB.token, 'POST', '/sales', { branchId: B.id, sessionId: sq.id, customerId: null, docType: 'BOLETA', quoteId: qa.id,
    lines: [{ variantId: vx.id, variantGroupId: vx.variantGroupId, quantity: 1, unitPrice: 1000, priceSource: 'NORMAL', discountAmount: 0, subtotal: 1000 }],
    payments: [{ method: 'CASH', amount: 1000 }] }, 201);
  assert.equal((await app.prisma.quote.findUniqueOrThrow({ where: { id: qa.id } })).status, 'OPEN'); checks++;
  // Anular y vencidas.
  await req(mgrB.token, 'POST', `/quotes/${q2.id}/cancel`);
  await req(mgrB.token, 'POST', `/quotes/${q2.id}/cancel`, undefined, 409);
  const q3 = await req(mgrB.token, 'POST', '/quotes', quoteBody(B.id, [{ variantId: vx.id, quantity: 1 }]), 201);
  await app.prisma.quote.update({ where: { id: q3.id }, data: { validUntil: new Date(`${cday(-3)}T00:00:00Z`) } });
  const expiredB = await req(mgrB.token, 'GET', `/quotes?branchId=${B.id}&status=expired`) as { id: string; expired: boolean }[];
  assert.deepEqual(expiredB.filter((q) => q.id === q3.id).map((q) => q.expired), [true]); checks++;
  assert.equal((await req(mgrB.token, 'GET', `/quotes?branchId=${B.id}&status=open`)).some((q: { id: string }) => q.id === q3.id), false); checks++;
  assert.equal((await req(mgrB.token, 'GET', `/quotes?branchId=${B.id}&status=cancelled`)).some((q: { id: string }) => q.id === q2.id), true); checks++;
  assert.equal(await app.prisma.auditLog.count({ where: { entityType: 'Quote', entityId: { in: [q1.id, q2.id] } } }) >= 4, true); checks++;
  const sumQ = await req(mgrB.token, 'GET', `/cash-sessions/${sq.id}/summary`);
  await req(mgrB.token, 'POST', `/cash-sessions/${sq.id}/close`, { declaredCash: sumQ.expectedCash });

  // ---------------- Promociones ----------------
  const promoBody = (extra: Record<string, unknown> = {}) => ({ name: `${run} 2x1`, type: 'BUY_X_PAY_Y', buyQty: 2, payQty: 1, variantIds: [vx.id], branchIds: [A.id], startsOn: cday(0), endsOn: cday(7), ...extra });
  await req(cashier.token, 'POST', '/promotions', promoBody(), 403);
  await req(mgrB.token, 'POST', '/promotions', promoBody(), 403);                                    // local ajeno
  await req(mgrB.token, 'POST', '/promotions', promoBody({ branchIds: [] }), 403);                   // todos los locales: solo admin
  await req(admin.token, 'POST', '/promotions', promoBody({ payQty: 2 }), 422);
  await req(admin.token, 'POST', '/promotions', promoBody({ variantIds: [] }), 422);
  await req(admin.token, 'POST', '/promotions', promoBody({ endsOn: cday(-1) }), 422);
  const promoA = await req(admin.token, 'POST', '/promotions', promoBody(), 201);
  const promoB = await req(mgrB.token, 'POST', '/promotions', promoBody({ name: `${run} 50% B`, type: 'PERCENT_OFF', percent: 50, branchIds: [B.id] }), 201);
  const activeA = await req(cashier.token, 'GET', `/promotions/active?branchId=${A.id}`) as { id: string; description: string }[];
  assert.deepEqual(activeA.filter((p) => [promoA.id, promoB.id].includes(p.id)).map((p) => [p.id, p.description]), [[promoA.id, 'Lleve 2, pague 1']]); checks++;
  await req(cashier.token, 'GET', `/promotions/active?branchId=${B.id}`, undefined, 403);
  // El cajero vende 2x1 sin autorización ni motivo: la promoción no cuenta para su tope.
  const promoLine = (qty: number, discount: number) => ({ variantId: vx.id, variantGroupId: vx.variantGroupId, quantity: qty, unitPrice: 1000, priceSource: 'NORMAL', discountAmount: discount, subtotal: qty * 1000 - discount });
  await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: A.id, dryRun: false, rows: [{ row: 2, sku: X, stock: 10 }] });
  const csP = await req(cashier.token, 'POST', '/cash-sessions', { cashRegisterId: register.id, initialFund: 0 }, 201);
  const promoSaleBody = (qty: number, discount: number, extra: Record<string, unknown> = {}) =>
    ({ branchId: A.id, sessionId: csP.id, customerId: null, docType: 'BOLETA', lines: [promoLine(qty, discount)], payments: [{ method: 'CASH', amount: qty * 1000 - discount }], ...extra });
  const promoSale = await req(cashier.token, 'POST', '/sales', promoSaleBody(2, 1000), 201);
  const pl = await app.prisma.salesLine.findFirstOrThrow({ where: { salesDocumentId: promoSale.document.id } });
  assert.deepEqual([pl.promotionId, Number(pl.promoDiscount)], [promoA.id, 1000]); checks++;
  const promoDoc = await app.prisma.salesDocument.findUniqueOrThrow({ where: { id: promoSale.document.id } });
  assert.equal(promoDoc.discountReason, `Promoción: ${run} 2x1`); checks++;
  // Encima de la promo, el cajero tiene su tope normal.
  const capP = (await req(cashier.token, 'GET', '/settings/pos')).maxCashierDiscountPct as number;
  await req(cashier.token, 'POST', '/sales', promoSaleBody(2, 1000 + Math.ceil(2000 * capP / 100) + 10, { discountReason: 'Extra' }), 409);
  await req(cashier.token, 'POST', '/sales', promoSaleBody(2, 1000 + Math.ceil(2000 * capP / 100), { discountReason: 'Cliente frecuente' }), 201);
  // La de B no vale en A, y pausada no aplica.
  await req(cashier.token, 'POST', '/sales', promoSaleBody(1, 500, { discountReason: 'Promo de B' }), 409);
  await req(admin.token, 'POST', `/promotions/${promoA.id}/active`, { isActive: false });
  await req(cashier.token, 'POST', '/sales', promoSaleBody(2, 1000, { discountReason: 'Sin promo' }), 409);
  await req(admin.token, 'POST', `/promotions/${promoA.id}/active`, { isActive: true });
  // Listado con lo vendido; una promoción usada no se borra.
  const promoList = await req(admin.token, 'GET', '/promotions') as { id: string; status: string; usage: { units: number; discount: number } }[];
  const rowA = promoList.find((p) => p.id === promoA.id);
  assert.deepEqual([rowA?.status, rowA?.usage.units, rowA?.usage.discount], ['ACTIVE', 4, 2000]); checks++;
  await req(admin.token, 'DELETE', `/promotions/${promoA.id}`, undefined, 409);
  assert.equal((await req(mgrB.token, 'GET', '/promotions')).some((p: { id: string }) => p.id === promoA.id), false); checks++;
  await req(mgrB.token, 'PUT', `/promotions/${promoA.id}`, promoBody({ branchIds: [B.id] }), 403);
  await req(mgrB.token, 'DELETE', `/promotions/${promoB.id}`);
  const promoReceipt = await req(cashier.token, 'GET', `/sales/${promoSale.document.id}/receipt`);
  assert.equal(promoReceipt.lines[0].promotionName, `${run} 2x1`); checks++;
  await app.prisma.promotion.update({ where: { id: promoA.id }, data: { endsOn: new Date(`${cday(-1)}T00:00:00Z`) } });
  assert.equal((await req(cashier.token, 'GET', `/promotions/active?branchId=${A.id}`)).some((p: { id: string }) => p.id === promoA.id), false); checks++;
  assert.equal(await app.prisma.auditLog.count({ where: { entityType: 'Promotion', entityId: { in: [promoA.id, promoB.id] } } }) >= 5, true); checks++;
  const sumP = await req(cashier.token, 'GET', `/cash-sessions/${csP.id}/summary`);
  await req(cashier.token, 'POST', `/cash-sessions/${csP.id}/close`, { declaredCash: sumP.expectedCash });

  // ---------------- Ventas por hora y cajero ----------------
  const pat = await req(admin.token, 'GET', `/reports/sales-patterns?branchId=${A.id}&from=${chileToday}&to=${chileToday}`);
  const nowHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santiago', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  const nowDow = ((new Date(`${chileToday}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;                  // ISO: lunes = 1
  assert.equal(pat.byHour.length, 24); assert.equal(pat.byWeekday.length, 7); checks += 2;
  assert.equal(pat.heatmap.some((c: { dow: number; hour: number; tickets: number }) => c.dow === nowDow && c.hour >= nowHour - 1 && c.tickets > 0), true); checks++;
  assert.equal(pat.totals.tickets, pat.byHour.reduce((s: number, h: { tickets: number }) => s + h.tickets, 0)); checks++;
  const cashierRow = pat.cashiers.find((c: { userId: string }) => c.userId === cashier.user.id);
  // Del cajero en A: las dos ventas con la promo 2x1 (1.000 + lo que pagó con el tope) cuentan como boletas.
  assert.equal(cashierRow.tickets >= 2, true); assert.equal(cashierRow.promoDiscounts >= 2000, true); checks += 2;
  assert.equal(cashierRow.discounts >= Math.ceil(2000 * capP / 100), true); checks++;                // el extra sobre la promo
  assert.equal(cashierRow.closings >= 1, true); checks++;
  await req(cashier.token, 'GET', `/reports/sales-patterns?branchId=${A.id}&from=${chileToday}&to=${chileToday}`, undefined, 403);
  await req(mgrB.token, 'GET', `/reports/sales-patterns?branchId=${A.id}&from=${chileToday}&to=${chileToday}`, undefined, 403);
  await req(admin.token, 'GET', `/reports/sales-patterns?branchId=${A.id}&from=${chileToday}&to=2020-01-01`, undefined, 422);

  // ---------------- Respaldo en Excel ----------------
  {
    type Sheet = { name: string; columns: { header: string; kind: string }[]; rows: (string | number | null)[][] };
    const bk = await req(admin.token, 'GET', `/backup?from=${chileToday}&to=${chileToday}`) as { branches: string[]; sheets: Sheet[] };
    assert.deepEqual(bk.sheets.map((x) => x.name), ['Productos', 'Precios mayoristas', 'Stock', 'Clientes', 'Proveedores', 'Ventas', 'Detalle ventas', 'Compras', 'Gastos', 'Movimientos de caja', 'Cierres de caja', 'Fiado', 'Mermas', 'Devoluciones a proveedor', 'Personal', 'Asistencia', 'Anticipos y bonos']); checks++;
    assert.deepEqual([...bk.branches].sort(), [`${run}-A`, `${run}-B`]); checks++;
    assert.equal(bk.sheets.every((x) => x.rows.every((r) => r.length === x.columns.length)), true); checks++;
    const sheetOf = (b: { sheets: Sheet[] }, name: string) => {
      const found = b.sheets.find((x) => x.name === name)!;
      return { ...found, cell: (row: (string | number | null)[], header: string) => row[found.columns.findIndex((c) => c.header === header)] };
    };
    const both = { in: [A.id, B.id] };
    const dayRange = { gte: new Date(`${chileToday}T00:00:00Z`), lt: new Date(Date.parse(`${chileToday}T00:00:00Z`) + 86_400_000) };
    const ventas = sheetOf(bk, 'Ventas');
    const docsDb = await app.prisma.salesDocument.findMany({ where: { branchId: both }, orderBy: { createdAt: 'asc' } });
    assert.equal(ventas.rows.length, docsDb.length); checks++;
    assert.equal(ventas.rows.every((r) => [`${run}-A`, `${run}-B`].includes(String(ventas.cell(r, 'Local')))), true); checks++;
    const chileStamp = (d: Date) => {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
      return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
    };
    assert.equal(ventas.cell(ventas.rows[0], 'Fecha'), chileStamp(docsDb[0].createdAt)); checks++;                  // hora de Chile
    assert.equal(ventas.rows.reduce((t, r) => t + Number(ventas.cell(r, 'Total')), 0), docsDb.reduce((t, d) => t + Number(d.total), 0)); checks++;
    assert.equal(ventas.columns.find((c) => c.header === 'Fecha')?.kind, 'datetime'); checks++;
    const mermas = sheetOf(bk, 'Mermas');
    const lossesDb = await app.prisma.stockLoss.findMany({ where: { branchId: both }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual([mermas.rows.length, lossesDb.length > 0], [lossesDb.length, true]); checks++;              // las bajas de lotes de vencimientos
    assert.deepEqual([mermas.cell(mermas.rows[0], 'Motivo'), mermas.cell(mermas.rows[0], 'Origen')], ['Vencido', 'Vencimientos']); checks++;
    assert.equal(sheetOf(bk, 'Cierres de caja').columns.some((c) => c.header === 'Diferencia tarjetas'), true); checks++;
    const detalle = sheetOf(bk, 'Detalle ventas');
    assert.equal(detalle.rows.length, await app.prisma.salesLine.count({ where: { salesDocument: { branchId: both } } })); checks++;
    assert.equal(detalle.rows.some((r) => detalle.cell(r, 'Promoción') === `${run} 2x1`), true); checks++;
    const productos = sheetOf(bk, 'Productos');
    const arrozRow = productos.rows.find((r) => productos.cell(r, 'SKU') === sku(1))!;
    const arrozNow = await app.prisma.variant.findUniqueOrThrow({ where: { sku: sku(1) }, include: { prices: { where: { priceListId: list.id } } } });
    assert.equal(productos.cell(arrozRow, /^precio\b/i.test(list.name) ? list.name : `Precio ${list.name}`), Number(arrozNow.prices[0].price)); checks++;
    assert.equal(productos.cell(arrozRow, 'Costo neto'), Number(arrozNow.lastPurchaseCost)); checks++;
    assert.equal(sheetOf(bk, 'Precios mayoristas').rows.length, await app.prisma.wholesaleTier.count()); checks++;
    const stockSheet = sheetOf(bk, 'Stock');
    assert.equal(stockSheet.rows.length, await app.prisma.stock.count({ where: { branchId: both } })); checks++;
    const clientes = sheetOf(bk, 'Clientes');
    const vecina = await app.prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
    assert.equal(clientes.cell(clientes.rows.find((r) => clientes.cell(r, 'RUT') === vecina.rut)!, 'Deuda'), Number(vecina.balance)); checks++;
    assert.equal(sheetOf(bk, 'Compras').rows.length, await app.prisma.purchaseInvoice.count({ where: { branchId: both, invoiceDate: dayRange } })); checks++;
    assert.equal(sheetOf(bk, 'Gastos').rows.length, await app.prisma.expense.count({ where: { branchId: both, date: dayRange } })); checks++;
    assert.equal(sheetOf(bk, 'Movimientos de caja').rows.length, await app.prisma.cashMovement.count({ where: { cashSession: { cashRegister: { branchId: both } } } })); checks++;
    assert.equal(sheetOf(bk, 'Cierres de caja').rows.length, await app.prisma.cashSession.count({ where: { closedAt: { not: null }, cashRegister: { branchId: both } } })); checks++;
    assert.equal(sheetOf(bk, 'Fiado').rows.length, await app.prisma.customerAccountEntry.count({ where: { branchId: both } })); checks++;
    const backupAudit = await app.prisma.auditLog.findFirst({ where: { action: 'EXPORT_BACKUP', userId: admin.user.id }, orderBy: { createdAt: 'desc' } });
    assert.equal((backupAudit?.afterData as { rows?: Record<string, number> } | null)?.rows?.Ventas, ventas.rows.length); checks++;
    // Un ADMIN con un solo local solo respalda ese local (los maestros van completos igual).
    const adminA = await actor('ADMIN', [A.id], 'adminA');
    const bkA = await req(adminA.token, 'GET', `/backup?from=${chileToday}&to=${chileToday}`) as { branches: string[]; sheets: Sheet[] };
    assert.deepEqual(bkA.branches, [`${run}-A`]); checks++;
    for (const name of ['Ventas', 'Stock', 'Movimientos de caja', 'Fiado']) {
      const x = sheetOf(bkA, name);
      assert.equal(x.rows.every((r) => x.cell(r, 'Local') === `${run}-A`), true, name); checks++;
    }
    assert.equal(sheetOf(bkA, 'Productos').rows.length, productos.rows.length); checks++;
    await req(mgrB.token, 'GET', `/backup?from=${chileToday}&to=${chileToday}`, undefined, 403);
    await req(cashier.token, 'GET', `/backup?from=${chileToday}&to=${chileToday}`, undefined, 403);
    await req(admin.token, 'GET', `/backup?from=${chileToday}&to=2020-01-01`, undefined, 422);
    await req(admin.token, 'GET', `/backup?from=2020-01-01&to=${chileToday}`, undefined, 422);            // más de un año
    await req(admin.token, 'GET', `/backup?from=hoy&to=${chileToday}`, undefined, 422);
    await req(admin.token, 'GET', `/backup?from=${chileToday}&to=${chileToday}`);                       // 2.ª y 3.ª del minuto
    await req(admin.token, 'GET', `/backup?from=${chileToday}&to=${chileToday}`);
    await req(admin.token, 'GET', `/backup?from=${chileToday}&to=${chileToday}`, undefined, 429);       // 4.ª: límite
  }

  // ---------------- Productos sin movimiento ----------------
  {
    const D = (n: number) => `${run}-D${n}`;
    const DAY = 86_400_000;
    // D1 llegó hace 100 días y nunca se vendió en A (sí en B); D2 se vendió por última vez hace
    // 100 días y no tiene costo; D3 llegó hace 100 días pero se vendió hoy; D4 recién llegado; D5 sin stock.
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: A.id, dryRun: false, rows: [
      { row: 2, sku: D(1), name: `${run} Parlante`, price: 19990, cost: 10000, stock: 3 },
      { row: 3, sku: D(2), name: `${run} Audífonos`, price: 9990, stock: 4 },
      { row: 4, sku: D(3), name: `${run} Cable`, price: 2990, cost: 1000, stock: 10 },
      { row: 5, sku: D(5), name: `${run} Teclado`, price: 7990, cost: 4000, stock: 0 },
    ] });
    const vd = new Map((await app.prisma.variant.findMany({ where: { sku: { startsWith: `${run}-D` } } })).map((v) => [v.sku, v]));
    const old = new Date(Date.now() - 100 * DAY);
    const oldIds = [D(1), D(2), D(3)].map((k) => vd.get(k)!.id);
    await app.prisma.$executeRaw`UPDATE inventory_movements SET "createdAt" = ${old}
      WHERE "branchId" = ${A.id} AND id IN (SELECT "movementId" FROM inventory_lines WHERE "variantId" = ANY(${oldIds}::text[]))`;
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: A.id, dryRun: false, rows: [{ row: 2, sku: D(4), name: `${run} Mouse`, price: 5990, cost: 3000, stock: 2 }] });
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: B.id, dryRun: false, rows: [{ row: 2, sku: D(1), stock: 2 }] });
    const line = (sku: string, price: number) => {
      const v = vd.get(sku)!;
      return { variantId: v.id, variantGroupId: v.variantGroupId, quantity: 1, unitPrice: price, priceSource: 'NORMAL', discountAmount: 0, subtotal: price };
    };
    const csD = await req(cashier.token, 'POST', '/cash-sessions', { cashRegisterId: register.id, initialFund: 0 }, 201);
    const oldSale = await req(cashier.token, 'POST', '/sales', { branchId: A.id, sessionId: csD.id, customerId: null, docType: 'BOLETA', lines: [line(D(2), 9990)], payments: [{ method: 'CASH', amount: 9990 }] }, 201);
    await app.prisma.salesDocument.update({ where: { id: oldSale.document.id }, data: { createdAt: old } });
    await req(cashier.token, 'POST', '/sales', { branchId: A.id, sessionId: csD.id, customerId: null, docType: 'BOLETA', lines: [line(D(3), 2990)], payments: [{ method: 'CASH', amount: 2990 }] }, 201);
    const sD = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
    await req(mgrB.token, 'POST', '/sales', { branchId: B.id, sessionId: sD.id, customerId: null, docType: 'BOLETA', lines: [line(D(1), 19990)], payments: [{ method: 'CASH', amount: 19990 }] }, 201);

    type DeadItem = { sku: string; stock: number; unitCost: number | null; costValue: number | null; price: number | null; priceValue: number | null;
      lastSale: string | null; daysWithoutSale: number | null; firstEntry: string | null; supplierName: string | null; soldElsewhere: { branchId: string; branchName: string; units: number }[] };
    const ds = await req(admin.token, 'GET', `/reports/dead-stock?branchId=${A.id}&days=90`) as { days: number; totals: Record<string, number>; items: DeadItem[] };
    assert.deepEqual(ds.items.map((i) => i.sku), [D(1), D(2)]); checks++;                                 // con costo primero
    const [i1, i2] = ds.items as [DeadItem, DeadItem];
    assert.deepEqual([i1.stock, i1.unitCost, i1.costValue, i1.price, i1.priceValue, i1.lastSale, i1.daysWithoutSale], [3, 10000, 30000, 19990, 59970, null, null]); checks++;
    assert.deepEqual(i1.soldElsewhere, [{ branchId: B.id, branchName: B.name, units: 1 }]); checks++;
    assert.equal(Math.abs(Date.parse(i1.firstEntry!) - old.getTime()) < 1000, true); checks++;
    assert.deepEqual([i2.stock, i2.unitCost, i2.costValue, i2.priceValue, i2.daysWithoutSale, i2.soldElsewhere.length], [3, null, null, 29970, 100, 0]); checks++;
    assert.deepEqual(ds.totals, { items: 2, units: 6, costValue: 30000, priceValue: 59970 + 29970, withoutCost: 1 }); checks++;
    // Con 120 días: D2 se vendió dentro del período y D1 lleva menos de 120 días en el local.
    const ds120 = await req(admin.token, 'GET', `/reports/dead-stock?branchId=${A.id}&days=120`) as { items: DeadItem[] };
    assert.equal(ds120.items.length, 0); checks++;
    // El encargado de B solo ve B; en B el parlante se vendió hoy.
    const dsB = await req(mgrB.token, 'GET', `/reports/dead-stock?branchId=${B.id}&days=30`) as { items: DeadItem[] };
    assert.equal(dsB.items.some((i) => i.sku === D(1)), false); checks++;
    await req(cashier.token, 'GET', `/reports/dead-stock?branchId=${A.id}`, undefined, 403);
    await req(mgrB.token, 'GET', `/reports/dead-stock?branchId=${A.id}`, undefined, 403);
    await req(admin.token, 'GET', `/reports/dead-stock?branchId=${A.id}&days=5`, undefined, 422);
    await req(cashier.token, 'POST', `/cash-sessions/${csD.id}/close`, { declaredCash: 9990 + 2990 });
    await req(mgrB.token, 'POST', `/cash-sessions/${sD.id}/close`, { declaredCash: 19990 });
  }

  // ---------------- Cuadratura de tarjetas ----------------
  {
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: B.id, dryRun: false, rows: [{ row: 2, sku: `${run}-T1`, name: `${run} Pendrive`, price: 5000, cost: 2000, stock: 20 }] });
    const vt = await app.prisma.variant.findUniqueOrThrow({ where: { sku: `${run}-T1` } });
    const sell = (sessionId: string, quantity: number, payments: { method: string; amount: number }[]) => req(mgrB.token, 'POST', '/sales', {
      branchId: B.id, sessionId, customerId: null, docType: 'BOLETA', payments,
      lines: [{ variantId: vt.id, variantGroupId: vt.variantGroupId, quantity, unitPrice: 5000, priceSource: 'NORMAL', discountAmount: 0, subtotal: quantity * 5000 }],
    }, 201);
    const sT = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
    const t1 = await sell(sT.id, 2, [{ method: 'CARD', amount: 10000 }]);
    await sell(sT.id, 1, [{ method: 'CASH', amount: 1000 }, { method: 'CARD', amount: 4000 }]);
    await sell(sT.id, 1, [{ method: 'CASH', amount: 5000 }]);
    // Devolución de una unidad de la primera venta a la tarjeta: la máquina también la anula.
    await req(mgrB.token, 'POST', '/sales/credit-notes', { originalSaleId: t1.document.id, refType: 'DEVOLUCION_PARCIAL', lines: [{ variantId: vt.id, quantity: 1 }], refundMethod: 'CARD' }, 201);
    const sum = await req(mgrB.token, 'GET', `/cash-sessions/${sT.id}/summary`);
    assert.deepEqual([sum.totalCardSales, sum.totalCardCount], [9000, 2]); checks++;
    await req(mgrB.token, 'POST', `/cash-sessions/${sT.id}/close`, { declaredCash: sum.expectedCash, cardDeclared: -1 }, 422);
    await req(mgrB.token, 'POST', `/cash-sessions/${sT.id}/close`, { declaredCash: sum.expectedCash, cardDeclared: 100.5 }, 422);
    const closedT = await req(mgrB.token, 'POST', `/cash-sessions/${sT.id}/close`, { declaredCash: sum.expectedCash, cardDeclared: 8500, notes: 'Voucher perdido' });
    assert.deepEqual([closedT.cardExpected, closedT.cardCount, closedT.cardDeclared, closedT.cardDifference, closedT.difference], [9000, 2, 8500, -500, 0]); checks++;
    const hist = await req(mgrB.token, 'GET', `/cash-sessions?branchId=${B.id}&from=${chileToday}&to=${chileToday}`) as { id: string; cardExpected?: number; cardDeclared?: number; cardDifference?: number }[];
    const h = hist.find((x) => x.id === sT.id);
    assert.deepEqual([h?.cardExpected, h?.cardDeclared, h?.cardDifference], [9000, 8500, -500]); checks++;
    assert.equal((await req(mgrB.token, 'GET', `/cash-sessions/${sT.id}/summary`)).session.cardDifference, -500); checks++;
    const closeAudit = await app.prisma.auditLog.findFirst({ where: { action: 'CLOSE_CASH', entityId: sT.id } });
    assert.equal((closeAudit?.afterData as { cardDifference?: number } | null)?.cardDifference, -500); checks++;
    // Sin anotar la máquina: queda lo del sistema y la diferencia vacía.
    const sU = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
    await sell(sU.id, 1, [{ method: 'CARD', amount: 5000 }]);
    const closedU = await req(mgrB.token, 'POST', `/cash-sessions/${sU.id}/close`, { declaredCash: 0 });
    assert.deepEqual([closedU.cardExpected, closedU.cardCount, closedU.cardDeclared, closedU.cardDifference], [5000, 1, undefined, undefined]); checks++;
    // Una caja sin ventas con tarjeta cuadra con la máquina en cero.
    const sV = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
    const closedV = await req(mgrB.token, 'POST', `/cash-sessions/${sV.id}/close`, { declaredCash: 0, cardDeclared: 0 });
    assert.deepEqual([closedV.cardExpected, closedV.cardCount, closedV.cardDifference], [0, 0, 0]); checks++;
    // Un abono de fiado con tarjeta en la caja también pasa por la máquina: cuenta en lo esperado.
    const deudor = await req(mgrB.token, 'POST', '/customers', { name: `${run} Deudor tarjeta`, rut: `${run}-DT` }, 201);
    await req(mgrB.token, 'POST', `/customers/${deudor.id}/account/adjustments`, { branchId: B.id, amount: 6000, notes: 'Deuda de la libreta' }, 201);
    const sW = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
    await sell(sW.id, 1, [{ method: 'CARD', amount: 5000 }]);
    await req(mgrB.token, 'POST', `/customers/${deudor.id}/account/payments`, { branchId: B.id, amount: 3000, method: 'CARD', sessionId: sW.id }, 201);
    const sumW = await req(mgrB.token, 'GET', `/cash-sessions/${sW.id}/summary`);
    assert.deepEqual([sumW.totalCardSales, sumW.totalCardCount, sumW.totalCardAbonos, sumW.cardAbonoCount, sumW.expectedCash], [5000, 1, 3000, 1, 0]); checks++;
    const closedW = await req(mgrB.token, 'POST', `/cash-sessions/${sW.id}/close`, { declaredCash: 0, cardDeclared: 8000 });
    assert.deepEqual([closedW.cardExpected, closedW.cardCount, closedW.cardDifference], [8000, 2, 0]); checks++;
  }

  // ---------------- Garantías ----------------
  {
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: A.id, dryRun: false, rows: [{ row: 2, sku: `${run}-W1`, name: `${run} Celular`, price: 199990, cost: 120000, stock: 6 }] });
    const vw = await app.prisma.variant.findUniqueOrThrow({ where: { sku: `${run}-W1` } });
    await req(admin.token, 'PATCH', `/products/${vw.productId}`, { warrantyMonths: 0 }, 422);
    await req(admin.token, 'PATCH', `/products/${vw.productId}`, { warrantyMonths: 121 }, 422);
    const prod = await req(admin.token, 'PATCH', `/products/${vw.productId}`, { warrantyMonths: 12 });
    assert.deepEqual([prod.warrantyMonths, 'requiresSerial' in prod], [12, false]); checks++;
    const csW = await req(cashier.token, 'POST', '/cash-sessions', { cashRegisterId: register.id, initialFund: 0 }, 201);
    // La caja ya no pide series: se vende normal (si un cliente viejo manda series, se ignoran).
    const sold = await req(cashier.token, 'POST', '/sales', {
      branchId: A.id, sessionId: csW.id, customerId: customer.id, docType: 'BOLETA', payments: [{ method: 'CASH', amount: 2 * 199990 }],
      lines: [{ variantId: vw.id, variantGroupId: vw.variantGroupId, quantity: 2, unitPrice: 199990, priceSource: 'NORMAL', discountAmount: 0, subtotal: 2 * 199990, serialNumbers: ['X1'] }],
    }, 201);
    const soldLine = await app.prisma.salesLine.findFirstOrThrow({ where: { salesDocumentId: sold.document.id } });
    assert.equal(soldLine.warrantyMonths, 12); checks++;
    const until = `${Number(chileToday.slice(0, 4)) + 1}${chileToday.slice(4)}`;
    const receipt = await req(cashier.token, 'GET', `/sales/${sold.document.id}/receipt`);
    assert.deepEqual([receipt.lines[0].warrantyMonths, receipt.lines[0].warrantyUntil, 'serialNumbers' in receipt.lines[0]], [12, until, false]); checks++;

    type Found = { salesLineId: string; folio?: string; inWarranty: boolean; warrantyUntil?: string; daysLeft?: number; customerName?: string; claims: { number: number; status: string }[]; returnedQuantity: number };
    const byFolio = await req(cashier.token, 'GET', `/warranties/search?q=${encodeURIComponent(`N° ${sold.document.folio}`)}`) as Found[];
    const found = byFolio.find((f) => f.salesLineId === soldLine.id)!;
    assert.deepEqual([found.inWarranty, found.warrantyUntil, found.customerName, found.returnedQuantity], [true, until, customer.name, 0]); checks++;
    assert.equal(found.daysLeft! >= 364 && found.daysLeft! <= 366, true); checks++;
    const dotted = customer.rut.replace(/^(\d{1,2})(\d{3})(\d{3})-/, '$1.$2.$3-').toLowerCase();
    const byRut = await req(cashier.token, 'GET', `/warranties/search?q=${encodeURIComponent(dotted)}`) as Found[];
    assert.deepEqual(byRut.map((f) => f.salesLineId), [soldLine.id]); checks++;                    // solo lo que tiene garantía
    const byName = await req(cashier.token, 'GET', `/warranties/search?q=${encodeURIComponent(`${run} vecina`)}`) as Found[];
    assert.deepEqual(byName.map((f) => f.salesLineId), [soldLine.id]); checks++;
    assert.equal((await req(mgrB.token, 'GET', `/warranties/search?q=${encodeURIComponent(dotted)}`) as Found[]).length, 0); checks++;  // otro local
    await req(cashier.token, 'GET', '/warranties/search?q=a', undefined, 422);

    // Reclamo desde la venta: producto, cliente y fechas salen de ahí; la serie es opcional y libre.
    const claim = await req(cashier.token, 'POST', '/warranty-claims', { branchId: A.id, salesLineId: soldLine.id, serialNumber: ' imei 002 ', problem: 'No carga', accessories: 'Cargador y caja' }, 201);
    assert.deepEqual([claim.productName, claim.serialNumber, claim.customerName, claim.purchaseDate, claim.warrantyUntil, claim.inWarranty, claim.status, claim.events.length],
      [`${run} Celular`, 'IMEI 002', customer.name, chileToday, until, true, 'RECEIVED', 1]); checks++;
    await req(mgrB.token, 'POST', '/warranty-claims', { branchId: B.id, salesLineId: soldLine.id, problem: 'No carga' }, 403);
    await req(mgrB.token, 'GET', `/warranty-claims/${claim.id}`, undefined, 403);
    await req(mgrB.token, 'POST', `/warranty-claims/${claim.id}/status`, { status: 'IN_REPAIR' }, 403);
    // Sin venta: con la fecha que dice el cliente y la garantía del producto.
    const manualClaim = await req(cashier.token, 'POST', '/warranty-claims', { branchId: A.id, variantId: vw.id, customerName: 'Juan Pérez', customerPhone: '+56922222222', purchaseDate: '2025-01-10', problem: 'Pantalla rota' }, 201);
    assert.deepEqual([manualClaim.productName, manualClaim.warrantyUntil, manualClaim.inWarranty, manualClaim.salesLineId], [`${run} Celular`, '2026-01-10', false, undefined]); checks++;
    await req(cashier.token, 'POST', '/warranty-claims', { branchId: A.id, productName: 'Parlante', problem: 'No suena' }, 409);       // falta el cliente
    await req(cashier.token, 'POST', '/warranty-claims', { branchId: A.id, productName: 'Parlante', customerName: 'Ana', problem: 'x' }, 422);
    await req(cashier.token, 'POST', '/warranty-claims', { branchId: A.id, productName: 'Parlante', customerName: 'Ana', purchaseDate: '2099-01-01', problem: 'No suena' }, 409);

    // Estados: recibido → en revisión → listo (con resolución) → entregado.
    await req(cashier.token, 'POST', `/warranty-claims/${claim.id}/status`, { status: 'DELIVERED' }, 409);
    await req(cashier.token, 'POST', `/warranty-claims/${claim.id}/status`, { status: 'READY' }, 409);     // falta la resolución
    await req(cashier.token, 'POST', `/warranty-claims/${claim.id}/status`, { status: 'IN_REPAIR', note: 'Enviado al servicio técnico' });
    const ready = await req(cashier.token, 'POST', `/warranty-claims/${claim.id}/status`, { status: 'READY', resolution: 'REPLACED', resolutionNotes: 'Cambio por uno nuevo' });
    assert.deepEqual([ready.status, ready.resolution, ready.closedAt], ['READY', 'REPLACED', undefined]); checks++;
    const delivered = await req(cashier.token, 'POST', `/warranty-claims/${claim.id}/status`, { status: 'DELIVERED' });
    assert.deepEqual([delivered.status, typeof delivered.closedAt, delivered.events.map((e: { status: string }) => e.status)], ['DELIVERED', 'string', ['RECEIVED', 'IN_REPAIR', 'READY', 'DELIVERED']]); checks++;
    await req(cashier.token, 'POST', `/warranty-claims/${claim.id}/status`, { status: 'IN_REPAIR' }, 409);
    // Dos cambios a la vez desde "recibido": solo uno pasa.
    const race = await Promise.all(['IN_REPAIR', 'CANCELLED'].map((status) => app.inject({ method: 'POST', url: `/api/v1/warranty-claims/${manualClaim.id}/status`, headers: { authorization: `Bearer ${cashier.token}` }, payload: { status } })));
    assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409]); checks++;
    assert.equal(await app.prisma.warrantyClaimEvent.count({ where: { claimId: manualClaim.id } }), 2); checks++;
    const open = await req(cashier.token, 'GET', `/warranty-claims?branchId=${A.id}&status=open`) as { id: string }[];
    const closed = await req(cashier.token, 'GET', `/warranty-claims?branchId=${A.id}&status=closed`) as { id: string }[];
    assert.equal(open.some((c) => c.id === claim.id) || !closed.some((c) => c.id === claim.id), false); checks++;
    const byNumber = await req(cashier.token, 'GET', `/warranty-claims?branchId=${A.id}&status=all&search=${encodeURIComponent(`N° ${claim.number}`)}`) as { id: string }[];
    assert.deepEqual(byNumber.map((c) => c.id), [claim.id]); checks++;
    const bySerial = await req(cashier.token, 'GET', `/warranty-claims?branchId=${A.id}&status=all&search=imei%20002`) as { id: string }[];
    assert.deepEqual(bySerial.map((c) => c.id), [claim.id]); checks++;
    assert.deepEqual((await req(cashier.token, 'GET', `/warranties/search?q=${encodeURIComponent(dotted)}`) as Found[])[0]!.claims.map((c) => c.status), ['DELIVERED']); checks++;
    assert.equal(await app.prisma.auditLog.count({ where: { entityType: 'WarrantyClaim', entityId: claim.id } }), 4); checks++;
    await req(cashier.token, 'POST', `/cash-sessions/${csW.id}/close`, { declaredCash: 2 * 199990 });
    // La garantía también se carga desde Excel: nueva, cambiada, quitada (0) y valores inválidos.
    const imp = await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: A.id, dryRun: true, rows: [
      { row: 2, sku: `${run}-W2`, name: `${run} Tablet`, price: 99990, warrantyMonths: 6 },
      { row: 3, sku: `${run}-W1`, warrantyMonths: 24 },
      { row: 4, sku: `${run}-W3`, name: `${run} Mouse`, price: 5990, warrantyMonths: 1.5 },
      { row: 5, sku: `${run}-W4`, name: `${run} Teclado`, price: 5990, warrantyMonths: 121 },
    ] }) as { rows: { row: number; action: string; messages: string[] }[] };
    assert.deepEqual(imp.rows.map((r) => r.action), ['create', 'update', 'error', 'error']); checks++;
    assert.equal(imp.rows[0]!.messages.includes('garantía 6 meses') && imp.rows[1]!.messages.includes('garantía 12 meses → 24 meses'), true); checks++;
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: A.id, dryRun: false, rows: [
      { row: 2, sku: `${run}-W2`, name: `${run} Tablet`, price: 99990, warrantyMonths: 6 },
      { row: 3, sku: `${run}-W1`, warrantyMonths: 0 },
    ] });
    const tablet = await app.prisma.variant.findUniqueOrThrow({ where: { sku: `${run}-W2` }, include: { product: true } });
    const celular = await app.prisma.product.findUniqueOrThrow({ where: { id: vw.productId } });
    assert.deepEqual([tablet.product.warrantyMonths, celular.warrantyMonths], [6, null]); checks++;
  }

  // ---------------- Resumen del día ----------------
  {
    type Day = {
      branchName: string; date: string;
      sales: { tickets: number; gross: number; refunds: number; net: number; average: number; tax: number; netWithoutTax: number; discounts: number; promoDiscounts: number; manualDiscounts: number; voidedCount: number; voidedTotal: number };
      profit: { netRevenue: number; cost: number; profit: number };
      payments: Record<string, number>;
      categories: { label: string; netRevenue: number }[]; products: { label: string; units: number; netRevenue: number }[];
      cashiers: { name: string; tickets: number; total: number }[];
      sessions: { id: string; status: string; cardDifference?: number }[];
      movements: { in: number; out: number; items: unknown[] }; expenses: { total: number; items: unknown[] };
      account: { charged: number; paid: number }; purchases: { count: number; total: number };
    };
    const ds = await req(admin.token, 'GET', `/reports/day-summary?branchId=${B.id}&date=${chileToday}`) as Day;
    const docsB = await app.prisma.salesDocument.findMany({ where: { branchId: B.id, status: 'ISSUED' }, include: { payments: true } });
    const salesB = docsB.filter((d) => d.docType !== 'CREDIT_NOTE'), cnB = docsB.filter((d) => d.docType === 'CREDIT_NOTE');
    const total = (list: typeof docsB) => Math.round(list.reduce((t, d) => t + Number(d.total), 0));
    assert.deepEqual([ds.branchName, ds.sales.tickets, ds.sales.gross, ds.sales.refunds, ds.sales.net], [B.name, salesB.length, total(salesB), total(cnB), total(salesB) - total(cnB)]); checks++;
    const card = (list: typeof docsB) => list.reduce((t, d) => t + d.payments.filter((p) => p.method === 'CARD').reduce((u, p) => u + Number(p.amount), 0), 0);
    assert.equal(ds.payments.CARD, Math.round(card(salesB) - card(cnB))); checks++;
    assert.equal(ds.sales.tax + ds.sales.netWithoutTax, ds.sales.net); checks++;
    assert.equal(ds.sales.manualDiscounts + ds.sales.promoDiscounts, ds.sales.discounts); checks++;
    const profitB = await req(admin.token, 'GET', `/reports/profit?branchId=${B.id}&from=${chileToday}&to=${chileToday}&groupBy=category`);
    assert.deepEqual([ds.profit.netRevenue, ds.profit.profit], [profitB.totals.netRevenue, profitB.totals.profit]); checks++;
    assert.equal(ds.cashiers.reduce((t, c) => t + c.tickets, 0), salesB.length); checks++;
    const sessionsB = await app.prisma.cashSession.count({ where: { cashRegister: { branchId: B.id } } });
    assert.equal(ds.sessions.length, sessionsB); checks++;                                                       // todas de hoy
    assert.equal(ds.sessions.some((x) => x.cardDifference === -500), true); checks++;                          // la cuadratura de tarjetas
    assert.equal(ds.movements.items.length, await app.prisma.cashMovement.count({ where: { cashSession: { cashRegister: { branchId: B.id } } } })); checks++;
    assert.equal(ds.products.length <= 10 && ds.products.every((x, i, a) => i === 0 || a[i - 1]!.netRevenue >= x.netRevenue), true); checks++;
    const charged = await app.prisma.customerAccountEntry.aggregate({ where: { branchId: A.id, type: 'CHARGE' }, _sum: { amount: true } });
    const dsA = await req(admin.token, 'GET', `/reports/day-summary?branchId=${A.id}&date=${chileToday}`) as Day;
    assert.equal(dsA.account.charged, Math.round(Number(charged._sum.amount ?? 0))); checks++;
    const paidA = await app.prisma.customerAccountEntry.aggregate({ where: { branchId: A.id, type: 'PAYMENT' }, _sum: { amount: true } });
    assert.equal(dsA.account.paid, Math.round(Math.abs(Number(paidA._sum.amount ?? 0)))); checks++;
    const empty = await req(admin.token, 'GET', `/reports/day-summary?branchId=${A.id}&date=2020-01-01`) as Day;
    assert.deepEqual([empty.sales.tickets, empty.sales.net, empty.sessions.length, empty.movements.items.length, empty.expenses.total], [0, 0, 0, 0, 0]); checks++;
    await req(cashier.token, 'GET', `/reports/day-summary?branchId=${A.id}&date=${chileToday}`, undefined, 403);
    await req(mgrB.token, 'GET', `/reports/day-summary?branchId=${A.id}&date=${chileToday}`, undefined, 403);
    await req(admin.token, 'GET', `/reports/day-summary?branchId=${A.id}&date=hoy`, undefined, 422);
  }

  // ---------------- IVA del mes ----------------
  {
    const month = chileToday.slice(0, 7);
    type T = { count: number; net: number; tax: number; total: number };
    type Vat = { month: string; sales: { boletas: T; facturas: T; creditNotes: T }; purchases: T; netSales: number; debit: number; credit: number; result: number;
      byBranch: { branchId: string; debit: number; credit: number }[]; history: { month: string; debit: number; credit: number; result: number; netSales: number }[] };
    const v = await req(admin.token, 'GET', `/reports/vat?month=${month}`) as Vat;
    const chileMonth = (d: Date) => {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
      return `${p.year}-${p.month}`;
    };
    const docs = await app.prisma.salesDocument.findMany({ where: { branchId: { in: [A.id, B.id] }, status: 'ISSUED' } });
    const buys = await app.prisma.purchaseInvoice.findMany({ where: { branchId: { in: [A.id, B.id] } } });
    const expected = (m: string) => {
      const list = docs.filter((d) => chileMonth(d.createdAt) === m);
      const sum = (type: string, field: 'tax' | 'subtotal') => list.filter((d) => d.docType === type).reduce((t, d) => t + Number(d[field]), 0);
      const credit = buys.filter((b) => b.invoiceDate.toISOString().slice(0, 7) === m).reduce((t, b) => t + Number(b.tax), 0);
      const debit = Math.round(sum('BOLETA', 'tax') + sum('FACTURA', 'tax') - sum('CREDIT_NOTE', 'tax'));
      return { debit, credit: Math.round(credit), netSales: Math.round(sum('BOLETA', 'subtotal') + sum('FACTURA', 'subtotal') - sum('CREDIT_NOTE', 'subtotal')),
        boletas: Math.round(sum('BOLETA', 'tax')), creditNotes: Math.round(sum('CREDIT_NOTE', 'tax')) };
    };
    const e = expected(month);
    assert.deepEqual([v.sales.boletas.tax, v.sales.creditNotes.tax, v.debit, v.credit, v.netSales], [e.boletas, e.creditNotes, e.debit, e.credit, e.netSales]); checks++;
    assert.equal(v.result, v.debit - v.credit); checks++;
    assert.equal(v.debit > 0 && v.credit > 0, true); checks++;
    assert.equal(Math.abs(v.byBranch.reduce((t, b) => t + b.debit, 0) - v.debit) <= 2 && Math.abs(v.byBranch.reduce((t, b) => t + b.credit, 0) - v.credit) <= 2, true); checks++;
    assert.deepEqual(v.history.map((h) => h.month).slice(-1), [month]); checks++;
    assert.equal(v.history.length, 6); checks++;
    for (const h of v.history) {
      const x = expected(h.month);
      assert.deepEqual([h.debit, h.credit, h.netSales], [x.debit, x.credit, x.netSales], h.month); checks++;
    }
    assert.equal(v.history.filter((h) => h.month !== month && (h.debit !== 0 || h.credit !== 0)).length >= 1, true); checks++;   // la venta de hace 100 días o la factura de hace 40
    await req(mgrB.token, 'GET', `/reports/vat?month=${month}`, undefined, 403);
    await req(cashier.token, 'GET', `/reports/vat?month=${month}`, undefined, 403);
    await req(admin.token, 'GET', '/reports/vat?month=2026-13', undefined, 422);
  }

  // ---------------- Mermas ----------------
  {
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: B.id, dryRun: false, rows: [
      { row: 2, sku: `${run}-L1`, name: `${run} Yogurt`, price: 990, cost: 1000, stock: 10 },
      { row: 3, sku: `${run}-L2`, name: `${run} Pan`, price: 1500, cost: 500, stock: 5 },
      { row: 4, sku: `${run}-L3`, name: `${run} Bolsa`, price: 100, stock: 5 },
    ] });
    const lv = new Map((await app.prisma.variant.findMany({ where: { sku: { in: [`${run}-L1`, `${run}-L2`, `${run}-L3`] } } })).map((v) => [v.sku.slice(-2), v]));
    const stockOf = async (key: string) => Number((await app.prisma.stock.findUniqueOrThrow({ where: { branchId_variantId: { branchId: B.id, variantId: lv.get(key)!.id } } })).quantity);
    const lossBody = (lines: [string, number][], reason = 'DAMAGED') => ({ branchId: B.id, reason, notes: 'Se cayó la caja', lines: lines.map(([k, quantity]) => ({ variantId: lv.get(k)!.id, quantity })) });
    const reg = await req(mgrB.token, 'POST', '/stock-losses', lossBody([['L1', 3], ['L2', 1], ['L3', 1]]), 201);
    assert.deepEqual([reg.count, await stockOf('L1'), await stockOf('L2'), await stockOf('L3')], [3, 7, 4, 4]); checks++;
    const mv = await app.prisma.inventoryMovement.findUniqueOrThrow({ where: { id: reg.movementId }, include: { lines: true } });
    assert.deepEqual([mv.type, mv.referenceType, mv.lines.length, mv.lines.every((l) => Number(l.quantity) < 0)], ['ADJUSTMENT', 'StockLoss', 3, true]); checks++;
    await req(mgrB.token, 'POST', '/stock-losses', lossBody([['L1', 8]]), 409);                   // no alcanza
    assert.equal(await stockOf('L1'), 7); checks++;
    await req(mgrB.token, 'POST', '/stock-losses', lossBody([['L1', 1], ['L1', 1]]), 409);          // repetido
    await req(mgrB.token, 'POST', '/stock-losses', lossBody([['L1', 0]]), 422);
    await req(mgrB.token, 'POST', '/stock-losses', lossBody([['L1', 1]], 'LOST'), 422);
    await req(cashier.token, 'POST', '/stock-losses', lossBody([['L1', 1]]), 403);
    await req(mgrB.token, 'POST', '/stock-losses', { ...lossBody([['L1', 1]]), branchId: A.id }, 403);
    type LossReport = { totals: { count: number; units: number; value: number; withoutCost: number }; byReason: { reason: string; count: number; value: number }[];
      byProduct: { sku: string; value: number }[]; items: { id: string; sku: string; reason: string; value: number | null; fromLot: boolean; voidedAt?: string; createdByName: string }[] };
    const rep = await req(mgrB.token, 'GET', `/stock-losses?branchId=${B.id}&from=${chileToday}&to=${chileToday}`) as LossReport;
    const damaged = rep.byReason.find((r) => r.reason === 'DAMAGED');
    assert.deepEqual([damaged?.count, damaged?.value], [3, 3500]); checks++;                         // B también tiene bajas de lotes
    assert.deepEqual([rep.totals.count, rep.totals.value], [rep.items.filter((i) => !i.voidedAt).length, rep.items.reduce((t, i) => t + (i.value ?? 0), 0)]); checks++;
    assert.equal(rep.totals.withoutCost >= 1, true); checks++;
    assert.equal(rep.byProduct.some((p) => p.sku === `${run}-L1` && p.value === 3000), true); checks++;
    // Las bajas de lotes vencidos (sección vencimientos) aparecen como merma "vencido" y no se anulan aquí.
    const lotLoss = rep.items.find((i) => i.fromLot);
    assert.equal(lotLoss?.reason, 'EXPIRED'); checks++;
    await req(mgrB.token, 'POST', `/stock-losses/${lotLoss!.id}/void`, undefined, 409);
    await req(admin.token, 'POST', '/stock-losses', { branchId: A.id, reason: 'INTERNAL_USE', lines: [{ variantId: lv.get('L3')!.id, quantity: 1 }] }, 409); // en A no hay
    await req(mgrB.token, 'GET', `/stock-losses?branchId=${A.id}&from=${chileToday}&to=${chileToday}`, undefined, 403);
    await req(admin.token, 'GET', `/stock-losses?branchId=${A.id}&from=${chileToday}&to=2020-01-01`, undefined, 422);
    // Anular devuelve el stock y la saca del reporte; dos veces no.
    const l1 = rep.items.find((i) => i.sku === `${run}-L1`)!;
    const aVariant = await app.prisma.stock.findFirstOrThrow({ where: { branchId: A.id, quantity: { gte: 2 } } });
    const regA = await req(admin.token, 'POST', '/stock-losses', { branchId: A.id, reason: 'INTERNAL_USE', lines: [{ variantId: aVariant.variantId, quantity: 1 }] }, 201);
    const lossInA = await app.prisma.stockLoss.findFirstOrThrow({ where: { movementId: regA.movementId } });
    await req(mgrB.token, 'POST', `/stock-losses/${lossInA.id}/void`, undefined, 403);               // otro local
    await req(admin.token, 'POST', `/stock-losses/${lossInA.id}/void`);
    await req(mgrB.token, 'POST', `/stock-losses/${l1.id}/void`);
    assert.equal(await stockOf('L1'), 10); checks++;
    await req(mgrB.token, 'POST', `/stock-losses/${l1.id}/void`, undefined, 409);
    const rep2 = await req(mgrB.token, 'GET', `/stock-losses?branchId=${B.id}&from=${chileToday}&to=${chileToday}`) as LossReport;
    const damaged2 = rep2.byReason.find((r) => r.reason === 'DAMAGED');
    assert.deepEqual([damaged2?.count, damaged2?.value, rep2.totals.value, rep2.items.find((i) => i.id === l1.id)?.voidedAt !== undefined], [2, 500, rep.totals.value - 3000, true]); checks++;
    // El resultado del mes descuenta las mermas a costo.
    const res = await req(mgrB.token, 'GET', `/reports/results?branchId=${B.id}&month=${chileToday.slice(0, 7)}`);
    assert.equal(res.losses, rep2.totals.value); checks++;
    assert.equal(res.result, res.grossProfit - res.expenses - res.cashExpenses - res.losses); checks++;
    // El resumen del día las trae (sin las anuladas), de la más cara a la más barata.
    const daySum = await req(mgrB.token, 'GET', `/reports/day-summary?branchId=${B.id}&date=${chileToday}`) as { losses: { count: number; value: number; withoutCost: number; items: { productName: string; value: number | null; reason: string }[] } };
    const activeB = await app.prisma.stockLoss.findMany({ where: { branchId: B.id, voidedAt: null } });
    assert.deepEqual([daySum.losses.count, daySum.losses.value, daySum.losses.withoutCost],
      [activeB.length, rep2.totals.value, activeB.filter((l) => l.unitCost == null).length]); checks++;
    assert.equal(daySum.losses.items.some((i) => i.productName === `${run} Yogurt`), false); checks++;            // la anulada no aparece
    const values = daySum.losses.items.map((i) => i.value ?? -1);
    assert.deepEqual(values, [...values].sort((x, y) => y - x)); checks++;
    await req(admin.token, 'DELETE', `/variants/${lv.get('L2')!.id}`, undefined, 409);
    assert.equal(await app.prisma.auditLog.count({ where: { action: { in: ['REGISTER_STOCK_LOSS', 'VOID_STOCK_LOSS'] }, userId: mgrB.user.id } }), 2); checks++;
  }

  // ---------------- Historial de stock (kardex) ----------------
  {
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: B.id, dryRun: false, rows: [{ row: 2, sku: `${run}-K1`, name: `${run} Kardex`, price: 2000, cost: 800, stock: 10 }] });
    const kv = await app.prisma.variant.findFirstOrThrow({ where: { sku: `${run}-K1` } });
    await req(mgrB.token, 'POST', '/purchases', { branchId: B.id, supplierId: supplier.id, invoiceNumber: `${run}-K`, invoiceDate: chileToday, lines: [{ variantId: kv.id, quantity: 5, unitCost: 800 }] }, 201);
    const sK = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regB.id, initialFund: 0 }, 201);
    const saleK = await req(mgrB.token, 'POST', '/sales', { branchId: B.id, sessionId: sK.id, customerId: null, docType: 'BOLETA', payments: [{ method: 'CASH', amount: 4000 }],
      lines: [{ variantId: kv.id, variantGroupId: kv.variantGroupId, quantity: 2, unitPrice: 2000, priceSource: 'NORMAL', discountAmount: 0, subtotal: 4000 }] }, 201);
    await req(mgrB.token, 'POST', `/cash-sessions/${sK.id}/close`, { declaredCash: 4000 });
    await req(mgrB.token, 'POST', '/stock-losses', { branchId: B.id, reason: 'DAMAGED', lines: [{ variantId: kv.id, quantity: 1 }] }, 201);
    await req(mgrB.token, 'POST', '/stock-transfers', { fromBranchId: B.id, toBranchId: A.id, lines: [{ variantId: kv.id, quantity: 2 }] }, 201);
    await req(mgrB.token, 'POST', '/stock/adjustments', { branchId: B.id, variantId: kv.id, quantity: 1, notes: 'Apareció en bodega' }, 201);
    type History = { opening: number; closing: number; currentStock: number; currentGap?: number; truncated: boolean;
      totals: { in: number; out: number; count: number; gaps: number }; byType: { type: string; in: number; out: number; count: number }[];
      entries: { id: string; movementId: string; type: string; label: string; detail?: string; link?: string; quantity: number; previousStock: number; newStock: number; userName: string; gap?: number }[] };
    const hist = (q = `from=${chileToday}&to=${chileToday}`, token = mgrB.token) => req(token, 'GET', `/stock/history?branchId=${B.id}&variantId=${kv.id}&${q}`) as Promise<History>;
    const h = await hist();
    assert.deepEqual(h.entries.map((e) => [e.type, e.quantity, e.newStock]).reverse(),
      [['ADJUSTMENT', 10, 10], ['PURCHASE', 5, 15], ['SALE', -2, 13], ['ADJUSTMENT', -1, 12], ['TRANSFER', -2, 10], ['ADJUSTMENT', 1, 11]]); checks++;
    assert.deepEqual([h.opening, h.closing, h.currentStock, h.totals, h.currentGap, h.truncated], [0, 11, 11, { in: 16, out: 5, count: 6, gaps: 0 }, undefined, false]); checks++;
    const [adj, transfer, loss, sale, purchase, imported] = h.entries;
    assert.deepEqual([imported!.label, sale!.label, sale!.link, adj!.label, adj!.detail, adj!.userName],
      ['Carga desde Excel', `Boleta N° ${saleK.document.folio}`, `/comprobante/${saleK.document.id}`, 'Ajuste manual', 'Apareció en bodega', mgrB.user.name]); checks++;
    assert.ok(purchase!.label.startsWith(`Compra · factura ${run}-K de `) && loss!.label.startsWith('Merma: Dañado o roto') && /^Traslado N° \d+ enviado a /.test(transfer!.label)); checks++;
    assert.deepEqual(h.byType.find((t) => t.type === 'ADJUSTMENT'), { type: 'ADJUSTMENT', in: 11, out: 1, count: 3 }); checks++;
    // Dos movimientos casi simultáneos con la hora invertida se ordenan por el saldo, sin falsos saltos.
    await req(mgrB.token, 'POST', '/stock/adjustments', { branchId: B.id, variantId: kv.id, quantity: 1, notes: 'X' }, 201);
    await req(mgrB.token, 'POST', '/stock/adjustments', { branchId: B.id, variantId: kv.id, quantity: -1, notes: 'Y' }, 201);
    const [mY, mX] = await app.prisma.inventoryMovement.findMany({ where: { branchId: B.id, notes: { in: ['X', 'Y'] }, lines: { some: { variantId: kv.id } } }, orderBy: { createdAt: 'desc' } });
    await app.prisma.inventoryMovement.update({ where: { id: mY!.id }, data: { createdAt: new Date(mX!.createdAt.getTime() - 1) } });
    const h2 = await hist();
    assert.deepEqual([h2.totals.gaps, h2.entries.slice(0, 2).map((e) => e.detail), h2.closing], [0, ['Y', 'X'], 11]); checks++;
    // Un cambio de stock sin movimiento queda marcado en el siguiente; si es el último, contra el stock actual.
    await app.prisma.stock.update({ where: { branchId_variantId: { branchId: B.id, variantId: kv.id } }, data: { quantity: { increment: 3 } } });
    await req(mgrB.token, 'POST', '/stock/adjustments', { branchId: B.id, variantId: kv.id, quantity: 1, notes: 'Después del salto' }, 201);
    await app.prisma.stock.update({ where: { branchId_variantId: { branchId: B.id, variantId: kv.id } }, data: { quantity: { increment: 2 } } });
    const h3 = await hist();
    assert.deepEqual([h3.entries[0]!.gap, h3.entries[0]!.previousStock, h3.totals.gaps, h3.closing, h3.currentStock, h3.currentGap], [3, 14, 1, 15, 17, 2]); checks++;
    // Un período sin movimientos muestra el stock que había entonces.
    const yesterday = new Date(Date.parse(`${chileToday}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const h4 = await hist(`from=${yesterday}&to=${yesterday}`);
    assert.deepEqual([h4.entries.length, h4.opening, h4.closing, h4.currentGap], [0, 0, 0, undefined]); checks++;
    // Permisos y validación.
    await req(cashier.token, 'GET', `/stock/history?branchId=${A.id}&variantId=${kv.id}&from=${chileToday}&to=${chileToday}`, undefined, 403);
    await req(mgrB.token, 'GET', `/stock/history?branchId=${A.id}&variantId=${kv.id}&from=${chileToday}&to=${chileToday}`, undefined, 403);
    await req(mgrB.token, 'GET', `/stock/history?branchId=${B.id}&variantId=${kv.id}&from=${chileToday}&to=2020-01-01`, undefined, 422);
    await req(mgrB.token, 'GET', `/stock/history?branchId=${B.id}&variantId=nope&from=${chileToday}&to=${chileToday}`, undefined, 404);
    // El traslado recibido aparece en el destino como entrada.
    const tr = await app.prisma.stockTransfer.findFirstOrThrow({ where: { fromBranchId: B.id, lines: { some: { variantId: kv.id } } }, include: { lines: true } });
    await req(admin.token, 'POST', `/stock-transfers/${tr.id}/receive`, { lines: [{ lineId: tr.lines[0]!.id, receivedQuantity: 2 }] });
    const hA = await req(admin.token, 'GET', `/stock/history?branchId=${A.id}&variantId=${kv.id}&from=${chileToday}&to=${chileToday}`) as History;
    assert.deepEqual(hA.entries.map((e) => [e.type, e.quantity, e.newStock]), [['TRANSFER', 2, 2]]); checks++;
    assert.match(hA.entries[0]!.label, /recibido desde/); checks++;
  }

  // ---------------- Devoluciones a proveedor ----------------
  {
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: B.id, dryRun: false, rows: [
      { row: 2, sku: `${run}-R1`, name: `${run} Audífonos`, price: 9990, cost: 1000, stock: 0 },
      { row: 3, sku: `${run}-R2`, name: `${run} Cargador`, price: 4990, cost: 2000, stock: 0 },
      { row: 4, sku: `${run}-R3`, name: `${run} Cable`, price: 1990, cost: 500, stock: 4 },
    ] });
    const rv = new Map((await app.prisma.variant.findMany({ where: { sku: { in: [`${run}-R1`, `${run}-R2`, `${run}-R3`] } } })).map((v) => [v.sku.slice(-2), v]));
    const stockR = async (key: string, branch = B.id) => Number((await app.prisma.stock.findUnique({ where: { branchId_variantId: { branchId: branch, variantId: rv.get(key)!.id } } }))?.quantity ?? 0);
    const month = chileToday.slice(0, 7);
    const vatBefore = await req(admin.token, 'GET', `/reports/vat?month=${month}`) as { credit: number };
    const inv = await req(mgrB.token, 'POST', '/purchases', { branchId: B.id, supplierId: supplier.id, invoiceNumber: `${run}-DEV`, invoiceDate: chileToday,
      lines: [{ variantId: rv.get('R1')!.id, quantity: 10, unitCost: 1000 }, { variantId: rv.get('R2')!.id, quantity: 5, unitCost: 2000 }], payment: { paid: false } }, 201);
    assert.deepEqual([inv.total, inv.pending], [23800, 23800]); checks++;
    const returnable = await req(mgrB.token, 'GET', `/supplier-returns/returnable?purchaseInvoiceId=${inv.id}`) as { pending: number; lines: { variantId: string; bought: number; returnable: number; unitCost: number }[] };
    assert.deepEqual([returnable.pending, returnable.lines.map((l) => [l.bought, l.returnable, l.unitCost])], [23800, [[10, 10, 1000], [5, 5, 2000]]]); checks++;
    type Ret = { id: string; number: number; total: number; tax: number; appliedAmount: number; creditBalance: number; invoiceNumber?: string; voidedAt?: string; lines: { quantity: number }[] };
    const r1 = await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: supplier.id, purchaseInvoiceId: inv.id, reason: 'DEFECTIVE', creditNoteNumber: 'NC-55',
      lines: [{ variantId: rv.get('R1')!.id, quantity: 3, unitCost: 1000 }] }, 201) as Ret;
    assert.deepEqual([r1.total, r1.tax, r1.appliedAmount, r1.creditBalance, r1.invoiceNumber, await stockR('R1')], [3570, 570, 3570, 0, `${run}-DEV`, 7]); checks++;
    const payments = await req(mgrB.token, 'GET', `/purchases/${inv.id}/payments`) as { amount: number; notes?: string }[];
    assert.ok(payments.some((p) => p.amount === 3570 && /Devolución N° \d+ \(nota de crédito NC-55\)/.test(p.notes ?? ''))); checks++;
    // No se devuelve más de lo comprado, ni lo que no viene en la factura, ni con otro proveedor.
    const over = await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: supplier.id, purchaseInvoiceId: inv.id, reason: 'DEFECTIVE',
      lines: [{ variantId: rv.get('R1')!.id, quantity: 8, unitCost: 1000 }] }, 409);
    assert.match(over.message, /se compraron 10 .* ya se devolvieron 3/); checks++;
    await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: supplier.id, purchaseInvoiceId: inv.id, reason: 'OTHER', lines: [{ variantId: rv.get('R3')!.id, quantity: 1, unitCost: 500 }] }, 409);
    const other = await req(admin.token, 'POST', '/suppliers', { name: `${run} Otro proveedor`, rut: `${run}-OP` }, 201);
    await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: other.id, purchaseInvoiceId: inv.id, reason: 'OTHER', lines: [{ variantId: rv.get('R1')!.id, quantity: 1, unitCost: 1000 }] }, 409);
    await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: supplier.id, reason: 'OTHER', lines: [{ variantId: rv.get('R3')!.id, quantity: 100, unitCost: 500 }] }, 409);
    await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: supplier.id, reason: 'OTHER', lines: [{ variantId: rv.get('R3')!.id, quantity: 1, unitCost: 500 }, { variantId: rv.get('R3')!.id, quantity: 1, unitCost: 500 }] }, 409);
    await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: supplier.id, reason: 'LOST', lines: [{ variantId: rv.get('R3')!.id, quantity: 1, unitCost: 500 }] }, 422);
    // Sin factura: el valor queda a favor con el proveedor.
    const r2 = await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: supplier.id, reason: 'WRONG_ITEM', notes: 'Llegó el modelo equivocado',
      lines: [{ variantId: rv.get('R2')!.id, quantity: 1, unitCost: 2000 }] }, 201) as Ret;
    assert.deepEqual([r2.total, r2.appliedAmount, r2.creditBalance, await stockR('R2')], [2380, 0, 2380, 4]); checks++;
    const list = await req(mgrB.token, 'GET', `/supplier-returns?branchId=${B.id}&from=${chileToday}&to=${chileToday}`) as { totals: { count: number; total: number; applied: number; creditBalance: number }; items: Ret[] };
    assert.deepEqual(list.totals, { count: 2, subtotal: 5000, tax: 950, total: 5950, applied: 3570, creditUsed: 0, creditBalance: 2380 }); checks++;
    const vatAfter = await req(admin.token, 'GET', `/reports/vat?month=${month}`) as { credit: number; supplierReturns: { count: number; tax: number } };
    assert.equal(vatAfter.credit, vatBefore.credit + 3800 - 950); checks++;                                          // +IVA de la factura − IVA devuelto
    assert.ok(vatAfter.supplierReturns.count >= 2 && vatAfter.supplierReturns.tax >= 950); checks++;
    const hR = await req(mgrB.token, 'GET', `/stock/history?branchId=${B.id}&variantId=${rv.get('R1')!.id}&from=${chileToday}&to=${chileToday}`) as { entries: { label: string; link?: string; quantity: number }[] };
    assert.deepEqual([hR.entries[0]!.label, hR.entries[0]!.link, hR.entries[0]!.quantity], [`Devolución N° ${r1.number} a ${run} Distribuidora`, '/admin/devoluciones-proveedor', -3]); checks++;
    // Permisos.
    await req(cashier.token, 'GET', `/supplier-returns?from=${chileToday}&to=${chileToday}`, undefined, 403);
    await req(mgrA.token, 'GET', `/supplier-returns/${r1.id}`, undefined, 403);
    await req(mgrA.token, 'POST', `/supplier-returns/${r1.id}/void`, undefined, 403);
    await req(mgrA.token, 'GET', `/supplier-returns/returnable?purchaseInvoiceId=${inv.id}`, undefined, 403);
    await req(mgrB.token, 'POST', '/supplier-returns', { branchId: A.id, supplierId: supplier.id, reason: 'OTHER', lines: [{ variantId: rv.get('R3')!.id, quantity: 1, unitCost: 500 }] }, 403);
    // Anular devuelve el stock y el descuento de la factura; dos veces no.
    const voided = await req(mgrB.token, 'POST', `/supplier-returns/${r1.id}/void`) as Ret;
    assert.ok(voided.voidedAt); checks++;
    assert.deepEqual([await stockR('R1'), Number((await app.prisma.purchaseInvoice.findUniqueOrThrow({ where: { id: inv.id } })).paidAmount),
      (await req(mgrB.token, 'GET', `/purchases/${inv.id}/payments`) as unknown[]).length], [10, 0, 0]); checks++;
    await req(mgrB.token, 'POST', `/supplier-returns/${r1.id}/void`, undefined, 409);
    const vatVoid = await req(admin.token, 'GET', `/reports/vat?month=${month}`) as { credit: number };
    assert.equal(vatVoid.credit, vatAfter.credit + 570); checks++;
    // Tras anular se puede volver a devolver lo comprado.
    const again = await req(mgrB.token, 'GET', `/supplier-returns/returnable?purchaseInvoiceId=${inv.id}`) as typeof returnable;
    assert.deepEqual(again.lines.map((l) => l.returnable), [10, 5]); checks++;
    await req(admin.token, 'DELETE', `/variants/${rv.get('R2')!.id}`, undefined, 409);
    assert.equal(await app.prisma.auditLog.count({ where: { action: { in: ['CREATE_SUPPLIER_RETURN', 'VOID_SUPPLIER_RETURN'] }, userId: mgrB.user.id } }), 3); checks++;

    // ---- Saldo a favor: lo devuelto sin factura paga otras facturas del proveedor ----
    type Credit = { supplierId: string; available: number; returns: { id: string; number: number; available: number }[] };
    type CreditPay = { applied: number; paidAmount: number; pending: number; uses: { returnId: string; returnNumber: number; amount: number }[] };
    type Pay = { amount: number; method: string; notes?: string; creditReturnNumber?: number };
    const creditOf = async (token: string, branch?: string) =>
      ((await req(token, 'GET', `/supplier-credits${branch ? `?branchId=${branch}` : ''}`) as Credit[]).find((c) => c.supplierId === supplier.id));
    const paidOf = async (id: string) => Number((await app.prisma.purchaseInvoice.findUniqueOrThrow({ where: { id } })).paidAmount);
    assert.deepEqual([(await creditOf(mgrB.token, B.id))?.available, (await creditOf(mgrB.token, B.id))?.returns.map((r) => r.number)], [2380, [r2.number]]); checks++;
    const r3 = await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: supplier.id, reason: 'OVERSTOCK',
      lines: [{ variantId: rv.get('R3')!.id, quantity: 1, unitCost: 500 }] }, 201) as Ret;
    assert.equal((await creditOf(mgrB.token))?.available, 2975); checks++;                                            // 2380 + 595
    // Se usa de la devolución más antigua a la más nueva.
    const cp1 = await req(mgrB.token, 'POST', `/purchases/${inv.id}/credit-payments`, { amount: 2500 }, 201) as CreditPay;
    assert.deepEqual([cp1.applied, cp1.pending, cp1.uses.map((u) => [u.returnNumber, u.amount])], [2500, 21300, [[r2.number, 2380], [r3.number, 120]]]); checks++;
    const invPays = await req(mgrB.token, 'GET', `/purchases/${inv.id}/payments`) as Pay[];
    assert.deepEqual(invPays.filter((x) => x.creditReturnNumber).map((x) => [x.creditReturnNumber, x.amount, x.method]).sort(),
      [[r2.number, 2380, 'OTHER'], [r3.number, 120, 'OTHER']].sort()); checks++;
    assert.ok(invPays.every((x) => !x.creditReturnNumber || x.notes === `Saldo a favor de la devolución N° ${x.creditReturnNumber}`)); checks++;
    const r2now = await req(mgrB.token, 'GET', `/supplier-returns/${r2.id}`) as Ret & { creditUsed: number; creditUses: { invoiceNumber: string; amount: number }[] };
    assert.deepEqual([r2now.creditUsed, r2now.creditBalance, r2now.creditUses.map((u) => [u.invoiceNumber, u.amount])], [2380, 0, [[`${run}-DEV`, 2380]]]); checks++;
    assert.deepEqual([(await creditOf(mgrB.token))?.available, (await creditOf(mgrB.token))?.returns.map((r) => r.number)], [475, [r3.number]]); checks++;
    const tooMuch = await req(mgrB.token, 'POST', `/purchases/${inv.id}/credit-payments`, { amount: 10000 }, 409);
    assert.match(tooMuch.message, /saldo a favor con .* es \$475/); checks++;
    await req(mgrB.token, 'POST', `/purchases/${inv.id}/credit-payments`, { amount: -5 }, 422);
    await req(mgrB.token, 'POST', `/purchases/${inv.id}/credit-payments`, { amount: 100.5 }, 422); // pesos enteros
    // Sin monto usa todo lo que alcance; sin saldo, 409.
    const cp2 = await req(mgrB.token, 'POST', `/purchases/${inv.id}/credit-payments`, {}, 201) as CreditPay;
    assert.deepEqual([cp2.applied, cp2.pending, await paidOf(inv.id)], [475, 20825, 2975]); checks++;
    assert.equal(await creditOf(mgrB.token), undefined); checks++;
    const none = await req(mgrB.token, 'POST', `/purchases/${inv.id}/credit-payments`, {}, 409);
    assert.match(none.message, /No hay saldo a favor/); checks++;
    // Dos pagos a la vez no gastan el mismo saldo.
    const r4 = await req(mgrB.token, 'POST', '/supplier-returns', { branchId: B.id, supplierId: supplier.id, reason: 'OTHER',
      lines: [{ variantId: rv.get('R3')!.id, quantity: 1, unitCost: 500 }] }, 201) as Ret;
    const race = await Promise.all([0, 1].map(() => app.inject({ method: 'POST', url: `/api/v1/purchases/${inv.id}/credit-payments`, headers: { authorization: `Bearer ${mgrB.token}` }, payload: { amount: 595 } })));
    assert.deepEqual(race.map((x) => x.statusCode).sort(), [201, 409]); checks++;
    assert.deepEqual([await paidOf(inv.id), Number((await app.prisma.supplierReturn.findUniqueOrThrow({ where: { id: r4.id } })).creditUsed)], [3570, 595]); checks++;
    // La base no deja usar más que el total aunque alguien se salte el servicio.
    await assert.rejects(app.prisma.$executeRaw`UPDATE supplier_returns SET "creditUsed" = total + 1 WHERE id = ${r4.id}`); checks++;
    // Otro proveedor no usa este saldo; permisos.
    const otherInv = await req(mgrB.token, 'POST', '/purchases', { branchId: B.id, supplierId: other.id, invoiceNumber: `${run}-OTRO`, invoiceDate: chileToday,
      lines: [{ variantId: rv.get('R1')!.id, quantity: 1, unitCost: 1000 }], payment: { paid: false } }, 201);
    const otherR = await req(mgrB.token, 'POST', `/purchases/${otherInv.id}/credit-payments`, {}, 409);
    assert.match(otherR.message, new RegExp(`No hay saldo a favor con ${run} Otro proveedor`)); checks++;
    await req(cashier.token, 'GET', '/supplier-credits', undefined, 403);
    await req(cashier.token, 'POST', `/purchases/${inv.id}/credit-payments`, {}, 403);
    await req(mgrA.token, 'GET', `/supplier-credits?branchId=${B.id}`, undefined, 403);
    await req(mgrA.token, 'POST', `/purchases/${inv.id}/credit-payments`, {}, 403);
    // Saldo de otro local: el admin lo usa en B; quien solo ve A no puede anular esa devolución.
    await req(admin.token, 'POST', '/catalog/import', { ...base, branchId: A.id, dryRun: false, rows: [
      { row: 2, sku: `${run}-R3`, name: `${run} Cable`, price: 1990, cost: 500, stock: 2 },
    ] });
    const rA = await req(admin.token, 'POST', '/supplier-returns', { branchId: A.id, supplierId: supplier.id, reason: 'OTHER',
      lines: [{ variantId: rv.get('R3')!.id, quantity: 1, unitCost: 500 }] }, 201) as Ret;
    assert.equal(await creditOf(mgrB.token), undefined); checks++;                                                   // mgrB no ve el saldo de A
    const cpA = await req(admin.token, 'POST', `/purchases/${inv.id}/credit-payments`, {}, 201) as CreditPay;
    assert.deepEqual(cpA.uses.map((u) => [u.returnNumber, u.amount]), [[rA.number, 595]]); checks++;
    const blocked = await req(mgrA.token, 'POST', `/supplier-returns/${rA.id}/void`, undefined, 409);
    assert.match(blocked.message, new RegExp(`pagó la factura N° ${run}-DEV de `)); checks++;
    assert.equal((await app.prisma.supplierReturn.findUniqueOrThrow({ where: { id: rA.id } })).voidedAt, null); checks++;
    await req(admin.token, 'POST', `/supplier-returns/${rA.id}/void`);
    assert.equal(await paidOf(inv.id), 3570); checks++;
    // Anular una devolución cuyo saldo pagó facturas: esos pagos se deshacen.
    const v2 = await req(mgrB.token, 'POST', `/supplier-returns/${r2.id}/void`) as Ret & { creditUsed: number; creditUses: unknown[] };
    assert.deepEqual([v2.creditBalance, v2.creditUsed, v2.creditUses.length, await paidOf(inv.id)], [0, 0, 0, 1190]); checks++;
    const left = await req(mgrB.token, 'GET', `/purchases/${inv.id}/payments`) as Pay[];
    assert.deepEqual(left.map((x) => x.creditReturnNumber).sort(), [r3.number, r3.number, r4.number].sort()); checks++;
    assert.ok(await app.prisma.auditLog.count({ where: { action: 'PAY_SUPPLIER_CREDIT', entityId: inv.id } }) >= 4); checks++;
  }

  // ---------------- Ediciones parciales (zod 4) ----------------
  // zod 4 aplica los valores por defecto dentro de .partial(): editar un campo no debe reactivar nada.
  {
    const sup = await req(admin.token, 'POST', '/suppliers', { name: `${run} Proveedor pausado`, rut: `${run}-PP` }, 201);
    await req(admin.token, 'PATCH', `/suppliers/${sup.id}`, { isActive: false });
    const supEdited = await req(admin.token, 'PATCH', `/suppliers/${sup.id}`, { phone: '+56911111111' });
    assert.deepEqual([supEdited.isActive, supEdited.phone, supEdited.name], [false, '+56911111111', `${run} Proveedor pausado`]); checks++;
    const emp = await req(mgrB.token, 'POST', '/employees', { branchId: B.id, name: `${run} Ex empleado`, rut: `${run}-EE`, position: 'Reponedor' }, 201);
    await req(mgrB.token, 'PATCH', `/employees/${emp.id}`, { isActive: false });
    const empEdited = await req(mgrB.token, 'PATCH', `/employees/${emp.id}`, { position: 'Bodega' });
    assert.deepEqual([empEdited.isActive, empEdited.position], [false, 'Bodega']); checks++;
    const cat = await req(admin.token, 'POST', '/product-categories', { name: `${run} Categoría pausada`, description: 'Temporada' }, 201);
    await req(admin.token, 'PATCH', `/product-categories/${cat.id}`, { isActive: false });
    const catEdited = await req(admin.token, 'PATCH', `/product-categories/${cat.id}`, { name: `${run} Categoría pausada 2` });
    assert.deepEqual([catEdited.isActive, catEdited.description], [false, 'Temporada']); checks++;
  }

  // ---------------- Personal: asistencia, anticipos y pre-liquidación ----------------
  {
    type Emp = { id: string; baseSalary?: number | null; allowances?: number | null; weeklyHours: number };
    type Line = { employee: Emp; workedDays: number; vacationDays: number; lateMinutes: number; balance: number; missingSalary: boolean;
      unpaidDays: { unjustified: number; unpaidLeave: number; sickLeave: number; beforeHire: number; total: number };
      earnings: { base: number; allowances: number; bonusesPaid: number; manual: number; total: number };
      deductions: { late: number; manual: number; total: number }; alreadyPaid: { advances: number; bonuses: number; total: number } };
    const month = chileToday.slice(0, 7);
    const [yy, mm] = month.split('-').map(Number) as [number, number];
    const dayOf = (d: number) => `${month}-${String(d).padStart(2, '0')}`;
    const prevLast = new Date(Date.UTC(yy, mm - 1, 0)).toISOString().slice(0, 10);          // último día del mes anterior
    const prevDay = (back: number) => new Date(Date.UTC(yy, mm - 1, 0 - back)).toISOString().slice(0, 10);
    const nextFirst = new Date(Date.UTC(yy, mm, 1)).toISOString().slice(0, 10);
    const span = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1;

    // Sueldos: solo ADMIN los pone y los ve.
    await req(mgrB.token, 'POST', '/employees', { branchId: B.id, name: `${run} Con sueldo`, rut: `${run}-S1`, position: 'Cajera', baseSalary: 500000 }, 403);
    const ana = await req(admin.token, 'POST', '/employees', { branchId: B.id, name: `${run} Ana`, rut: `${run}-ANA`, position: 'Cajera', baseSalary: 600000, allowances: 60000, weeklyHours: 42 }, 201) as Emp;
    assert.deepEqual([ana.baseSalary, ana.allowances, ana.weeklyHours], [600000, 60000, 42]); checks++;
    await req(admin.token, 'POST', '/employees', { branchId: B.id, name: `${run} Decimal`, rut: `${run}-DEC`, position: 'x', baseSalary: 1000.5 }, 422);
    await req(mgrB.token, 'PATCH', `/employees/${ana.id}`, { baseSalary: 1 }, 403);
    const seenByMgr = (await req(mgrB.token, 'GET', `/employees?branchId=${B.id}`) as Emp[]).find((e) => e.id === ana.id)!;
    assert.ok(!('baseSalary' in seenByMgr) && !('allowances' in seenByMgr)); checks++;
    await req(cashier.token, 'GET', `/employees?branchId=${B.id}`, undefined, 403);
    const pedro = await req(mgrB.token, 'POST', '/employees', { branchId: B.id, name: `${run} Pedro`, rut: `${run}-PED`, position: 'Bodega', hireDate: dayOf(11) }, 201) as Emp;
    const luis = await req(admin.token, 'POST', '/employees', { branchId: B.id, name: `${run} Luis`, rut: `${run}-LUI`, position: 'Reponedor', baseSalary: 540000 }, 201) as Emp;
    const rosa = await req(admin.token, 'POST', '/employees', { branchId: B.id, name: `${run} Rosa`, rut: `${run}-ROS`, position: 'Cajera', baseSalary: 500000 }, 201) as Emp;

    // Asistencia: falta sin justificar que después se justifica, atraso, vacaciones y cruces.
    const f1 = await req(mgrB.token, 'POST', `/employees/${ana.id}/absences`, { type: 'UNJUSTIFIED', startDate: dayOf(3), endDate: dayOf(4), days: 2, minutes: 0 }, 201);
    await req(mgrB.token, 'POST', `/employees/${ana.id}/absences`, { type: 'PAID_LEAVE', startDate: dayOf(4), endDate: dayOf(4), days: 1, minutes: 0 }, 409);   // cruza
    await req(mgrB.token, 'POST', `/employees/${ana.id}/absences`, { type: 'UNJUSTIFIED', startDate: dayOf(6), endDate: dayOf(5), days: 1, minutes: 0 }, 409);  // al revés
    await req(mgrB.token, 'POST', `/employees/${ana.id}/absences`, { type: 'UNJUSTIFIED', startDate: dayOf(6), endDate: dayOf(6), days: 2, minutes: 0 }, 409);  // más días que fechas
    await req(mgrB.token, 'POST', `/employees/${ana.id}/absences`, { type: 'UNJUSTIFIED', startDate: dayOf(6), endDate: dayOf(6), days: 0.3, minutes: 0 }, 409); // ni entero ni medio
    await req(mgrB.token, 'POST', `/employees/${ana.id}/absences`, { type: 'LATE', startDate: dayOf(7), endDate: dayOf(7), days: 0, minutes: 0 }, 409);
    await req(mgrB.token, 'POST', `/employees/${ana.id}/absences`, { type: 'LATE', startDate: dayOf(7), endDate: dayOf(7), days: 0, minutes: 30, note: 'Micro' }, 201);
    await req(mgrB.token, 'POST', `/employees/${ana.id}/absences`, { type: 'VACATION', startDate: dayOf(8), endDate: dayOf(9), days: 2, minutes: 0 }, 201);
    const justified = await req(mgrB.token, 'PATCH', `/employee-absences/${f1.id}`, { type: 'SICK_LEAVE', document: 'LM 123456', note: 'Licencia por 2 días' });
    assert.deepEqual([justified.type, justified.days, justified.document], ['SICK_LEAVE', 2, 'LM 123456']); checks++;
    const audit = await app.prisma.auditLog.findFirst({ where: { action: 'UPDATE_EMPLOYEE_ABSENCE', entityId: f1.id } });
    assert.equal((audit?.beforeData as { type: string }).type, 'UNJUSTIFIED'); checks++;
    const f2 = await req(mgrB.token, 'POST', `/employees/${ana.id}/absences`, { type: 'UNJUSTIFIED', startDate: dayOf(10), endDate: dayOf(10), days: 1, minutes: 0 }, 201);
    await req(mgrB.token, 'POST', `/employees/${pedro.id}/absences`, { type: 'UNJUSTIFIED', startDate: dayOf(20), endDate: dayOf(20), days: 1, minutes: 0 }, 201);
    // Licencia que viene del mes anterior (3 días allá, 4 acá) y otra que cubre el mes entero.
    await req(mgrB.token, 'POST', `/employees/${luis.id}/absences`, { type: 'SICK_LEAVE', startDate: prevDay(2), endDate: dayOf(4), days: span(prevDay(2), dayOf(4)), minutes: 0 }, 201);
    await req(mgrB.token, 'POST', `/employees/${rosa.id}/absences`, { type: 'SICK_LEAVE', startDate: prevLast, endDate: nextFirst, days: span(prevLast, nextFirst), minutes: 0 }, 201);
    // Otro local: el encargado de B no ve ni toca lo de A.
    const empA = await req(admin.token, 'POST', '/employees', { branchId: A.id, name: `${run} De A`, rut: `${run}-EA`, position: 'Cajero' }, 201) as Emp;
    await req(mgrB.token, 'POST', `/employees/${empA.id}/absences`, { type: 'UNJUSTIFIED', startDate: dayOf(3), endDate: dayOf(3), days: 1, minutes: 0 }, 403);
    const absA = await req(admin.token, 'POST', `/employees/${empA.id}/absences`, { type: 'UNJUSTIFIED', startDate: dayOf(3), endDate: dayOf(3), days: 1, minutes: 0 }, 201);
    await req(mgrB.token, 'PATCH', `/employee-absences/${absA.id}`, { note: 'x' }, 403);
    await req(mgrB.token, 'DELETE', `/employee-absences/${absA.id}`, undefined, 403);
    await req(mgrB.token, 'GET', `/employee-absences?branchId=${A.id}&from=${dayOf(1)}&to=${dayOf(28)}`, undefined, 403);
    await req(cashier.token, 'GET', `/employee-absences?branchId=${A.id}&from=${dayOf(1)}&to=${dayOf(28)}`, undefined, 403);
    const listB = await req(mgrB.token, 'GET', `/employee-absences?branchId=${B.id}&from=${dayOf(1)}&to=${dayOf(28)}`) as { employeeId: string }[];
    assert.equal(listB.filter((a) => a.employeeId === ana.id).length, 4); checks++;
    // Dos registros simultáneos del mismo día: entra uno.
    const twins = await Promise.all([0, 1].map(() => app.inject({ method: 'POST', url: `/api/v1/employees/${pedro.id}/absences`,
      headers: { authorization: `Bearer ${mgrB.token}` }, payload: { type: 'UNJUSTIFIED', startDate: dayOf(22), endDate: dayOf(22), days: 1, minutes: 0 } })));
    assert.deepEqual(twins.map((r) => r.statusCode).sort(), [201, 409]); checks++;
    await req(mgrB.token, 'DELETE', `/employee-absences/${twins.find((r) => r.statusCode === 201)!.json().id}`);

    // Anticipos: de caja (con empleado del local) y por transferencia.
    const regP = await app.prisma.cashRegister.create({ data: { branchId: B.id, name: run, code: `${run}-P` } });
    const sp = await req(mgrB.token, 'POST', '/cash-sessions', { cashRegisterId: regP.id, initialFund: 200000 }, 201);
    await req(mgrB.token, 'POST', `/cash-sessions/${sp.id}/movements`, { type: 'OUT', concept: 'ADVANCE_EMPLOYEE', amount: 5000, reason: 'Sin empleado' }, 422);
    await req(mgrB.token, 'POST', `/cash-sessions/${sp.id}/movements`, { type: 'IN', concept: 'ADVANCE_EMPLOYEE', amount: 5000, reason: 'Al revés', employeeId: ana.id }, 422);
    await req(mgrB.token, 'POST', `/cash-sessions/${sp.id}/movements`, { type: 'OUT', concept: 'ADVANCE_EMPLOYEE', amount: 5000, reason: 'De otro local', employeeId: empA.id }, 403);
    await req(mgrB.token, 'POST', `/cash-sessions/${sp.id}/movements`, { type: 'OUT', concept: 'ADVANCE_EMPLOYEE', amount: 50000, reason: 'Pidió adelanto', employeeId: ana.id }, 201);
    await req(mgrB.token, 'POST', `/cash-sessions/${sp.id}/movements`, { type: 'OUT', concept: 'BONUS_AGUINALDO', amount: 10000, reason: 'Bono fiestas', employeeId: ana.id }, 201);
    await req(mgrB.token, 'POST', `/cash-sessions/${sp.id}/movements`, { type: 'OUT', concept: 'ADVANCE_EMPLOYEE', amount: 99000, reason: 'Error de tipeo', employeeId: ana.id }, 201);
    const transfer = await req(mgrB.token, 'POST', `/employees/${ana.id}/advances`, { type: 'ADVANCE', method: 'TRANSFER', amount: 20000, reason: 'Transferencia', paidAt: dayOf(1) }, 201);
    await req(mgrB.token, 'POST', `/employees/${ana.id}/advances`, { type: 'ADVANCE', method: 'CASH', amount: 1000, reason: 'x', paidAt: dayOf(1) }, 422);
    await req(mgrB.token, 'POST', `/employees/${ana.id}/advances`, { type: 'ADVANCE', method: 'TRANSFER', amount: 10.5, reason: 'x', paidAt: dayOf(1) }, 422);
    await req(mgrB.token, 'POST', `/employees/${ana.id}/advances`, { type: 'ADVANCE', method: 'TRANSFER', amount: 1000, reason: 'x', paidAt: nextFirst }, 409); // futuro
    const advs = await req(mgrB.token, 'GET', `/employee-advances?branchId=${B.id}&month=${month}`) as { id: string; amount: number; method: string; paidAt: string; voidedAt: string | null }[];
    assert.deepEqual(advs.filter((a) => a.method === 'CASH').map((a) => a.paidAt), [chileToday, chileToday, chileToday]); checks++;
    const mistake = advs.find((a) => a.amount === 99000)!;
    await req(mgrB.token, 'POST', `/employee-advances/${mistake.id}/void`, {}, 409);                       // sin caja
    await req(mgrA.token, 'POST', `/employee-advances/${mistake.id}/void`, { sessionId: sp.id }, 403);     // otro local
    const cashBefore = Number((await app.prisma.cashSession.findUniqueOrThrow({ where: { id: sp.id } })).expectedCash);
    const voided = await req(mgrB.token, 'POST', `/employee-advances/${mistake.id}/void`, { sessionId: sp.id });
    assert.ok(voided.voidedAt); checks++;
    const cashAfter = Number((await app.prisma.cashSession.findUniqueOrThrow({ where: { id: sp.id } })).expectedCash);
    assert.equal(cashAfter - cashBefore, 99000); checks++;
    await req(mgrB.token, 'POST', `/employee-advances/${mistake.id}/void`, { sessionId: sp.id }, 409);     // ya anulado
    const receipt = await req(mgrB.token, 'GET', `/employee-advances/${transfer.id}`);
    assert.deepEqual([receipt.employeeRut, receipt.branchName, receipt.method], [`${run}-ANA`, B.name, 'TRANSFER']); checks++;
    await req(mgrA.token, 'GET', `/employee-advances/${transfer.id}`, undefined, 403);
    const extra = await req(mgrB.token, 'POST', `/employees/${pedro.id}/advances`, { type: 'ADVANCE', method: 'OTHER', amount: 7000, reason: 'Vale', paidAt: dayOf(1) }, 201);
    await req(mgrB.token, 'POST', `/employee-advances/${extra.id}/void`, {});                              // sin caja: solo se anula

    // Ajustes a mano y pre-liquidación: solo ADMIN.
    await req(mgrB.token, 'GET', `/payroll?branchId=${B.id}&month=${month}`, undefined, 403);
    await req(mgrB.token, 'POST', `/employees/${ana.id}/payroll-items`, { month, kind: 'EARNING', concept: 'Bono metas', amount: 15000 }, 403);
    await req(admin.token, 'POST', `/employees/${ana.id}/payroll-items`, { month, kind: 'EARNING', concept: 'Bono metas', amount: 15000 }, 201);
    const minus = await req(admin.token, 'POST', `/employees/${ana.id}/payroll-items`, { month, kind: 'DEDUCTION', concept: 'Compra de mercadería', amount: 5000 }, 201);
    await req(admin.token, 'POST', `/employees/${ana.id}/payroll-items`, { month: '2026-13', kind: 'DEDUCTION', concept: 'x', amount: 1 }, 422);
    await req(mgrB.token, 'DELETE', `/payroll-items/${minus.id}`, undefined, 403);
    const line = async (id: string) => ((await req(admin.token, 'GET', `/payroll?branchId=${B.id}&month=${month}`)).lines as Line[]).find((l) => l.employee.id === id)!;
    const la = await line(ana.id);
    // Ana: 30 − 2 de licencia − 1 sin justificar = 27 días; 600.000 × 27/30 = 540.000; colación 54.000;
    // atraso 30 min al valor hora legal (600.000/30 × 28 / (42 × 4) = 3.333,33) = 1.667.
    assert.deepEqual([la.unpaidDays.sickLeave, la.unpaidDays.unjustified, la.workedDays, la.vacationDays, la.lateMinutes], [2, 1, 27, 2, 30]); checks++;
    assert.deepEqual([la.earnings.base, la.earnings.allowances, la.earnings.bonusesPaid, la.earnings.manual, la.earnings.total], [540000, 54000, 10000, 15000, 619000]); checks++;
    assert.deepEqual([la.deductions.late, la.deductions.manual, la.deductions.total], [1667, 5000, 6667]); checks++;
    assert.deepEqual([la.alreadyPaid.advances, la.alreadyPaid.bonuses, la.alreadyPaid.total, la.balance], [70000, 10000, 80000, 532333]); checks++;
    // Pedro entró el 11 (10 días antes), una falta el 20 y sin sueldo todavía.
    const lp = await line(pedro.id);
    assert.deepEqual([lp.unpaidDays.beforeHire, lp.unpaidDays.unjustified, lp.workedDays, lp.missingSalary, lp.earnings.base], [10, 1, 19, true, 0]); checks++;
    await req(admin.token, 'PATCH', `/employees/${pedro.id}`, { baseSalary: 450000 });
    assert.equal((await line(pedro.id)).earnings.base, 285000); checks++;
    // Luis: 4 de los 7 días de licencia caen en este mes. Rosa: licencia todo el mes → 0 días.
    const ll = await line(luis.id);
    assert.deepEqual([ll.unpaidDays.sickLeave, ll.workedDays, ll.earnings.base], [4, 26, 468000]); checks++;
    const lr = await line(rosa.id);
    assert.deepEqual([lr.unpaidDays.sickLeave, lr.workedDays, lr.earnings.base], [30, 0, 0]); checks++;
    // Se corrige: sin el descuento a mano y sin la falta del 10, Ana sube 5.000 + 20.000 + 2.000.
    await req(admin.token, 'DELETE', `/payroll-items/${minus.id}`);
    await req(mgrB.token, 'DELETE', `/employee-absences/${f2.id}`);
    const la2 = await line(ana.id);
    assert.deepEqual([la2.workedDays, la2.earnings.base, la2.earnings.allowances, la2.balance], [28, 560000, 56000, 532333 + 5000 + 20000 + 2000]); checks++;
    assert.ok(await app.prisma.auditLog.count({ where: { action: { in: ['CREATE_EMPLOYEE_ABSENCE', 'DELETE_EMPLOYEE_ABSENCE', 'VOID_EMPLOYEE_ADVANCE', 'CREATE_PAYROLL_ITEM'] }, userId: { in: [mgrB.user.id, admin.user.id] } } }) >= 8); checks++;
  }

  // ---------------- Ventas sin conexión e idempotencia ----------------
  {
    const imp = await req(admin.token, 'POST', '/catalog/import', { ...base, dryRun: false, rows: [{ row: 2, sku: sku(50), name: `${run} Pan amasado`, price: 1000, stock: 5 }] });
    assert.equal(imp.created, 1); checks++;
    const pan = await app.prisma.variant.findUniqueOrThrow({ where: { sku: sku(50) } });
    const regOff = await app.prisma.cashRegister.create({ data: { branchId: A.id, name: `${run}-off`, code: `${run}-off` } });
    const so = await req(cashier.token, 'POST', '/cash-sessions', { cashRegisterId: regOff.id, initialFund: 0 }, 201);
    await app.prisma.cashSession.update({ where: { id: so.id }, data: { openedAt: new Date(Date.now() - 60 * 60_000) } });
    const sale = (qty: number, price: number, extra: Record<string, unknown> = {}) => ({
      branchId: A.id, sessionId: so.id, customerId: null, docType: 'BOLETA',
      lines: [{ variantId: pan.id, variantGroupId: pan.variantGroupId, quantity: qty, unitPrice: price, priceSource: 'NORMAL', discountAmount: 0, subtotal: price * qty }],
      payments: [{ method: 'CASH', amount: price * qty }], ...extra,
    });
    const stockOf = async () => Number((await app.prisma.stock.findUniqueOrThrow({ where: { branchId_variantId: { branchId: A.id, variantId: pan.id } } })).quantity);
    const expectedOf = async () => Number((await app.prisma.cashSession.findUniqueOrThrow({ where: { id: so.id } })).expectedCash);
    const post = (token: string, body: object) => app.inject({ method: 'POST', url: '/api/v1/sales', headers: { authorization: `Bearer ${token}` }, payload: body });

    // Reintento con la misma clave (la caja no supo si llegó): una sola venta.
    const first = await req(cashier.token, 'POST', '/sales', sale(1, 1000, { clientId: `${run}-k1` }), 201);
    const again = await req(cashier.token, 'POST', '/sales', sale(1, 1000, { clientId: `${run}-k1` }), 201);
    assert.equal(again.document.id, first.document.id); checks++;
    assert.equal(await stockOf(), 4); assert.equal(await expectedOf(), 1000); checks += 2;
    // Dos envíos simultáneos con la misma clave: también una sola.
    const twin = await Promise.all([0, 1].map(() => post(cashier.token, sale(1, 1000, { clientId: `${run}-k2` }))));
    assert.deepEqual(twin.map(r => r.statusCode), [201, 201]); assert.equal(twin[0].json().document.id, twin[1].json().document.id); checks += 2;
    assert.equal(await app.prisma.salesDocument.count({ where: { clientId: `${run}-k2` } }), 1); assert.equal(await stockOf(), 3); checks += 2;
    // La clave es de quien vendió; una clave mal formada o una venta sin conexión sin clave se rechazan.
    await req(mgrA.token, 'POST', '/sales', sale(1, 1000, { clientId: `${run}-k1` }), 409);
    await req(cashier.token, 'POST', '/sales', sale(1, 1000, { clientId: 'corta' }), 422);
    await req(cashier.token, 'POST', '/sales', sale(1, 1000, { offlineAt: new Date().toISOString() }), 409);

    // Sin conexión, con el precio de antes y más de lo que hay: entra igual y queda anotado.
    await req(admin.token, 'PUT', '/variant-prices', { variantId: pan.id, priceListId: list.id, price: 1200 });
    await req(cashier.token, 'POST', '/sales', sale(1, 1000), 409); // en línea, el precio viejo se rechaza
    const soldAt = new Date(Date.now() - 10 * 60_000).toISOString();
    const off = await req(cashier.token, 'POST', '/sales', sale(5, 1000, { clientId: `${run}-k3`, offlineAt: soldAt }), 201);
    assert.equal(off.document.offlineAt, soldAt); assert.equal(off.document.createdAt, soldAt); checks += 2;
    assert.equal(await stockOf(), -2); assert.equal(await expectedOf(), 2000 + 5000); checks += 2;
    assert.ok(off.document.offlineIssues.some((m: string) => m.includes('se cobró $1.000 y la lista dice $1.200')), off.document.offlineIssues.join(' | '));
    assert.ok(off.document.offlineIssues.some((m: string) => m.includes('el stock quedó en -2'))); checks += 2;
    const mov = await app.prisma.inventoryMovement.findFirstOrThrow({ where: { referenceId: off.document.id } });
    assert.match(mov.notes ?? '', /^Venta sin conexión de las \d\d:\d\d$/); checks++;
    assert.ok(await app.prisma.auditLog.findFirst({ where: { action: 'OFFLINE_SALE_ISSUES', entityId: off.document.id } })); checks++;
    const offAgain = await req(cashier.token, 'POST', '/sales', sale(5, 1000, { clientId: `${run}-k3`, offlineAt: soldAt }), 201);
    assert.equal(offAgain.document.id, off.document.id); assert.equal(await stockOf(), -2); checks += 2;
    // Reloj del PC adelantado: queda en la hora actual, no en el futuro.
    await app.prisma.stock.update({ where: { branchId_variantId: { branchId: A.id, variantId: pan.id } }, data: { quantity: { increment: 10 } } });
    const future = await req(cashier.token, 'POST', '/sales', sale(1, 1200, { clientId: `${run}-k4`, offlineAt: new Date(Date.now() + 3600_000).toISOString() }), 201);
    assert.ok(Date.parse(future.document.createdAt) <= Date.now()); assert.equal(future.document.offlineIssues, undefined); checks += 2;
    // Más de 7 días u hora inválida: se rechaza.
    await req(cashier.token, 'POST', '/sales', sale(1, 1200, { clientId: `${run}-k5`, offlineAt: new Date(Date.now() - 8 * 86400_000).toISOString() }), 409);
    await req(cashier.token, 'POST', '/sales', sale(1, 1200, { clientId: `${run}-k6`, offlineAt: 'ayer' }), 409);
    // Descuento del cajero sobre su tope y producto desactivado después: pasa y queda anotado.
    const capBefore = (await app.prisma.company.findFirstOrThrow({ orderBy: { id: 'asc' } })).maxCashierDiscountPct;
    await app.prisma.company.updateMany({ data: { maxCashierDiscountPct: 10 } });
    try {
      const disc = sale(1, 1200, { clientId: `${run}-k7`, offlineAt: new Date().toISOString(), discountReason: 'Cliente frecuente' });
      disc.lines[0].discountAmount = 600; disc.lines[0].subtotal = 600; disc.payments[0].amount = 600;
      await req(cashier.token, 'POST', '/sales', { ...disc, clientId: `${run}-k8`, offlineAt: undefined }, 409); // en línea pide autorización
      await app.prisma.product.update({ where: { id: pan.productId }, data: { isActive: false } });
      const d = await req(cashier.token, 'POST', '/sales', disc, 201);
      assert.ok(d.document.offlineIssues.some((m: string) => /\$480 sobre el tope del cajero/.test(m)), d.document.offlineIssues.join(' | '));
      assert.ok(d.document.offlineIssues.some((m: string) => /ya no está disponible/.test(m))); checks += 2;
    } finally {
      await app.prisma.product.update({ where: { id: pan.productId }, data: { isActive: true } });
      await app.prisma.company.updateMany({ data: { maxCashierDiscountPct: capBefore } });
    }
    const listedSales = await req(cashier.token, 'GET', `/sales?branchId=${A.id}&sessionId=${so.id}`);
    assert.equal(listedSales.filter((x: { offlineAt?: string }) => x.offlineAt).length, 3); checks++; // k3, k4 y k7
    // El resumen del día las cuenta y lista las que hay que revisar.
    const daySum = await req(admin.token, 'GET', `/reports/day-summary?branchId=${A.id}&date=${chileToday}`);
    assert.ok(daySum.offline.count >= 3); checks++;
    assert.ok(daySum.offline.toReview.some((d: { id: string; issues: string[] }) => d.id === off.document.id && d.issues.length === 2)); checks++;
    assert.ok(!daySum.offline.toReview.some((d: { id: string }) => d.id === future.document.id)); checks++;
    // La caja se cerró antes de que llegara la venta: se avisa para registrarla a mano.
    const sumOff = await req(cashier.token, 'GET', `/cash-sessions/${so.id}/summary`);
    await req(cashier.token, 'POST', `/cash-sessions/${so.id}/close`, { declaredCash: sumOff.expectedCash });
    const late = await post(cashier.token, sale(1, 1200, { clientId: `${run}-k9`, offlineAt: new Date().toISOString() }));
    assert.equal(late.statusCode, 409); assert.match(late.json().message, /se cerró antes/); checks += 2;
  }

  console.log(`EXTRAS OK: ${checks} checks (importación, precios, fiado, pedido sugerido, cuentas por pagar, gastos y resultado, vencimientos, precios en bloque, conteo de caja, cotizaciones, promociones, ventas por hora y cajero, respaldo, productos sin movimiento, cuadratura de tarjetas, garantías, resumen del día, IVA, mermas, historial de stock, devoluciones a proveedor, saldo a favor, categorías del catálogo, facturas duplicadas, personal con pre-liquidación y ventas sin conexión)`);
} finally {
  await app.prisma.user.updateMany({ where: { id: { in: users } }, data: { isActive: false } });
  await app.prisma.branch.updateMany({ where: { id: { in: branches } }, data: { isActive: false } });
  await app.close();
}
