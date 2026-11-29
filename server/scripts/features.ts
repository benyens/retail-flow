// Prueba de integración de traslados, descuentos, ganancia y toma de inventario.
// Crea sus propias sucursales y usuarios (FEAT-...) y los desactiva al terminar.
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { chileDay } from '../src/modules/reports/report.service.js';

const app = await buildApp();
await app.ready();
const run = `FEAT-${Date.now()}`;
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
  const capBefore = Number(company.maxCashierDiscountPct);
  const [A, B, C] = await Promise.all(['A', 'B', 'C'].map(n =>
    app.prisma.branch.create({ data: { companyId: company.id, name: `${run}-${n}`, address: 'Pruebas' } })));
  branches.push(A.id, B.id, C.id);
  async function actor(role: 'ADMIN' | 'MANAGER' | 'CASHIER', branchIds: string[], tag: string) {
    const user = await app.prisma.user.create({ data: { name: `${run}-${tag}`, rut: run, email: `${run}-${tag}@test.local`, role,
      passwordHash: seed.passwordHash, branches: { create: branchIds.map(branchId => ({ branchId })) } } });
    users.push(user.id);
    return { user, token: app.jwt.sign({ sub: user.id, role, email: user.email, name: user.name, rut: user.rut, branchIds }) };
  }
  const admin = await actor('ADMIN', [A.id, B.id], 'admin');
  const mgrA = await actor('MANAGER', [A.id], 'mgrA');
  const mgrB = await actor('MANAGER', [B.id], 'mgrB');
  const mgrC = await actor('MANAGER', [C.id], 'mgrC');
  const cashier = await actor('CASHIER', [A.id], 'cashier');

  // Producto con costo de compra 500 neto y precio 1190 (IVA incluido) en la lista por defecto.
  const variant = await req(admin.token, 'POST', '/products/quick', { mode: 'NEW_PRODUCT', productName: run, sku: run, salePrice: 1190 }, 201);
  const supplier = await app.prisma.supplier.findFirstOrThrow();
  await req(admin.token, 'POST', '/purchases', { branchId: A.id, supplierId: supplier.id, invoiceNumber: run, invoiceDate: chileDay(new Date()), lines: [{ variantId: variant.id, quantity: 20, unitCost: 500 }] }, 201);
  const stockOf = async (branchId: string) => Number((await app.prisma.stock.findUnique({ where: { branchId_variantId: { branchId, variantId: variant.id } } }))?.quantity ?? 0);
  assert.equal(await stockOf(A.id), 20); checks++;

  // ---------------- Traslados ----------------
  await req(cashier.token, 'GET', `/stock-transfers?branchId=${A.id}`, undefined, 403);
  await req(mgrA.token, 'POST', '/stock-transfers', { fromBranchId: A.id, toBranchId: A.id, lines: [{ variantId: variant.id, quantity: 1 }] }, 409);
  await req(mgrA.token, 'POST', '/stock-transfers', { fromBranchId: A.id, toBranchId: B.id, lines: [{ variantId: variant.id, quantity: 999 }] }, 409);
  await req(mgrB.token, 'POST', '/stock-transfers', { fromBranchId: A.id, toBranchId: B.id, lines: [{ variantId: variant.id, quantity: 1 }] }, 403);
  const t1 = await req(mgrA.token, 'POST', '/stock-transfers', { fromBranchId: A.id, toBranchId: B.id, notes: run, lines: [{ variantId: variant.id, quantity: 3 }] }, 201);
  assert.equal(t1.status, 'IN_TRANSIT'); assert.equal(await stockOf(A.id), 17); assert.equal(await stockOf(B.id), 0); checks += 3;
  assert.equal((await req(admin.token, 'GET', `/reports/dashboard?branchId=${B.id}`)).incomingTransfers, 1); checks++;
  await req(mgrC.token, 'GET', `/stock-transfers/${t1.id}`, undefined, 403);
  await req(mgrA.token, 'POST', `/stock-transfers/${t1.id}/receive`, {}, 403);
  // Llegaron 2 de 3: el faltante queda registrado y no entra al destino.
  const r1 = await req(mgrB.token, 'POST', `/stock-transfers/${t1.id}/receive`, { lines: [{ lineId: t1.lines[0].id, receivedQuantity: 2 }] });
  assert.equal(r1.status, 'RECEIVED'); assert.equal(r1.lines[0].receivedQuantity, 2); assert.equal(await stockOf(B.id), 2); checks += 3;
  await req(mgrB.token, 'POST', `/stock-transfers/${t1.id}/receive`, {}, 409);
  await req(mgrA.token, 'POST', `/stock-transfers/${t1.id}/cancel`, {}, 409);
  const t2 = await req(mgrA.token, 'POST', '/stock-transfers', { fromBranchId: A.id, toBranchId: B.id, lines: [{ variantId: variant.id, quantity: 4 }] }, 201);
  await req(mgrB.token, 'POST', `/stock-transfers/${t2.id}/cancel`, {}, 403);
  // Recepciones simultáneas: solo una suma stock.
  const twice = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url: `/api/v1/stock-transfers/${t2.id}/receive`, headers: { authorization: `Bearer ${mgrB.token}` }, payload: {} })));
  assert.deepEqual(twice.map(r => r.statusCode).sort(), [200, 409]); assert.equal(await stockOf(B.id), 6); checks += 2;
  const t3 = await req(mgrA.token, 'POST', '/stock-transfers', { fromBranchId: A.id, toBranchId: B.id, lines: [{ variantId: variant.id, quantity: 5 }] }, 201);
  assert.equal(await stockOf(A.id), 8); checks++;
  await req(mgrA.token, 'POST', `/stock-transfers/${t3.id}/cancel`, {});
  assert.equal(await stockOf(A.id), 13); checks++;
  const listB = await req(mgrB.token, 'GET', `/stock-transfers?branchId=${B.id}`);
  assert.equal(listB.length, 3); checks++;
  const tAudit = await req(admin.token, 'GET', `/audit-logs?entityType=StockTransfer&entityId=${t1.id}`);
  assert.deepEqual(tAudit.map((l: { action: string }) => l.action).sort(), ['CREATE_STOCK_TRANSFER', 'RECEIVE_STOCK_TRANSFER']); checks++;

  // ---------------- Descuentos ----------------
  await req(admin.token, 'PATCH', '/company', { maxCashierDiscountPct: 10 });
  await req(cashier.token, 'PATCH', '/company', { maxCashierDiscountPct: 90 }, 403);
  assert.equal((await req(cashier.token, 'GET', '/settings/pos')).maxCashierDiscountPct, 10); checks++;
  const register = await app.prisma.cashRegister.create({ data: { branchId: A.id, name: run, code: `${run}-1` } });
  const register2 = await app.prisma.cashRegister.create({ data: { branchId: A.id, name: run, code: `${run}-2` } });
  const cs = await req(cashier.token, 'POST', '/cash-sessions', { cashRegisterId: register.id, initialFund: 0 }, 201);
  const ms = await req(mgrA.token, 'POST', '/cash-sessions', { cashRegisterId: register2.id, initialFund: 0 }, 201);
  // Caja ocupada: el aviso dice quién la tiene abierta, para que la cajera sepa a quién pedirle.
  const taken = await req(mgrA.token, 'POST', '/cash-sessions', { cashRegisterId: register.id, initialFund: 0 }, 409);
  assert.match(taken.message, new RegExp(`abierta por ${run}-cashier`)); checks++;
  const line = (qty: number, discount: number) => ({ variantId: variant.id, variantGroupId: variant.variantGroupId, quantity: qty, unitPrice: 1190, priceSource: 'NORMAL', discountAmount: discount, subtotal: 1190 * qty - discount });
  const sale = (sessionId: string, qty: number, discount: number, reason?: string) => ({ branchId: A.id, sessionId, customerId: null, docType: 'BOLETA',
    lines: [line(qty, discount)], payments: [{ method: 'CASH', amount: 1190 * qty - discount }], discountReason: reason });
  await req(cashier.token, 'POST', '/sales', sale(cs.id, 2, 238), 409); // sin motivo
  await req(cashier.token, 'POST', '/sales', sale(cs.id, 2, 357, 'Cliente frecuente'), 409); // 15 % > 10 %
  await req(cashier.token, 'POST', '/sales', { ...sale(cs.id, 2, 238, 'x'), lines: [{ ...line(2, 238), subtotal: 2380 }] }, 409); // subtotal sin descontar
  const ds = await req(cashier.token, 'POST', '/sales', sale(cs.id, 2, 238, 'Cliente frecuente'), 201); // 10 %
  assert.equal(ds.document.total, 2142); assert.equal(ds.document.discountTotal, 238); checks += 2;
  const big = await req(mgrA.token, 'POST', '/sales', sale(ms.id, 3, 1785, 'Producto con detalle'), 201); // 50 % encargado
  assert.equal(big.document.total, 1785); checks++;
  const receipt = await req(cashier.token, 'GET', `/sales/${ds.document.id}/receipt`);
  assert.equal(receipt.lines[0].discountAmount, 238); assert.equal(receipt.document.discountReason, 'Cliente frecuente'); checks += 2;
  // Devolución: se devuelve lo pagado (con descuento), y el remanente exacto en la última.
  const cn1 = await req(mgrA.token, 'POST', '/sales/credit-notes', { originalSaleId: big.document.id, refType: 'DEVOLUCION_PARCIAL', lines: [{ variantId: variant.id, quantity: 1 }], refundMethod: 'CASH' }, 201);
  const cn2 = await req(mgrA.token, 'POST', '/sales/credit-notes', { originalSaleId: big.document.id, refType: 'DEVOLUCION_PARCIAL', lines: [{ variantId: variant.id, quantity: 2 }], refundMethod: 'CASH' }, 201);
  assert.equal(cn1.document.total, 595); assert.equal(cn1.document.total + cn2.document.total, 1785); checks += 2;
  const day = chileDay(new Date());
  const report = await req(admin.token, 'GET', `/reports/sales?branchId=${A.id}&from=${day}&to=${day}`);
  assert.equal(report.discounts, 238 + 1785); assert.equal(report.netSales, 2142); checks += 2;
  const discAudit = await req(admin.token, 'GET', `/audit-logs?entityType=SalesDocument&entityId=${ds.document.id}`);
  assert.ok(discAudit.some((l: { action: string }) => l.action === 'SALE_DISCOUNT')); checks++;
  await req(admin.token, 'PATCH', '/company', { maxCashierDiscountPct: capBefore });

  // ---------------- Ganancia ----------------
  // Vendidas: 2 (cajero) + 3 (encargado) − 3 devueltas = 2 netas, ambas del cajero: 2142 IVA incl.
  const profit = await req(mgrA.token, 'GET', `/reports/profit?branchId=${A.id}&from=${day}&to=${day}&groupBy=product`);
  const row = profit.rows.find((r: { key: string }) => r.key === variant.id);
  assert.equal(row.units, 2); assert.equal(row.netRevenue, Math.round(2142 / 1.19)); assert.equal(row.cost, 1000);
  assert.equal(row.profit, Math.round(2142 / 1.19) - 1000); assert.equal(row.costEstimated, false); checks += 5;
  const byBranch = await req(admin.token, 'GET', `/reports/profit?from=${day}&to=${day}&groupBy=branch`);
  assert.ok(byBranch.rows.some((r: { key: string; profit: number }) => r.key === A.id && r.profit === row.profit)); checks++;
  await req(mgrB.token, 'GET', `/reports/profit?branchId=${A.id}&from=${day}&to=${day}`, undefined, 403);
  await req(cashier.token, 'GET', `/reports/profit?branchId=${A.id}&from=${day}&to=${day}`, undefined, 403);
  await req(admin.token, 'GET', `/reports/profit?branchId=${A.id}&from=${day}&to=2026-01-01`, undefined, 422);

  // ---------------- Toma de inventario ----------------
  const stockBeforeCount = await stockOf(A.id);
  await req(cashier.token, 'POST', '/stock-counts', { branchId: A.id }, 403);
  const count = await req(mgrA.token, 'POST', '/stock-counts', { branchId: A.id, notes: run }, 201);
  await req(mgrA.token, 'POST', '/stock-counts', { branchId: A.id }, 409);
  await req(mgrB.token, 'GET', `/stock-counts/${count.id}`, undefined, 403);
  for (let i = 0; i < 3; i++) await req(mgrA.token, 'PUT', `/stock-counts/${count.id}/lines`, { variantId: variant.id, quantity: 1, mode: 'add' });
  let detail = await req(mgrA.token, 'PUT', `/stock-counts/${count.id}/lines`, { variantId: variant.id, quantity: 4, mode: 'add' });
  assert.equal(detail.lines[0].countedQuantity, 7); assert.equal(detail.lines[0].systemQuantity, stockBeforeCount); checks += 2;
  detail = await req(mgrA.token, 'PUT', `/stock-counts/${count.id}/lines`, { variantId: variant.id, quantity: 9, mode: 'set' });
  assert.equal(detail.lines[0].difference, 9 - stockBeforeCount); assert.equal(detail.lines[0].differenceValue, (9 - stockBeforeCount) * 500); checks += 2;
  // Una venta después de contar no se pierde al aplicar.
  await req(cashier.token, 'POST', '/sales', sale(cs.id, 1, 0), 201);
  const applied = await req(mgrA.token, 'POST', `/stock-counts/${count.id}/apply`, {});
  assert.equal(applied.status, 'APPLIED'); assert.equal(await stockOf(A.id), 9 - 1); checks += 2;
  await req(mgrA.token, 'POST', `/stock-counts/${count.id}/apply`, {}, 409);
  await req(mgrA.token, 'PUT', `/stock-counts/${count.id}/lines`, { variantId: variant.id, quantity: 1, mode: 'add' }, 409);
  await req(mgrA.token, 'POST', `/stock-counts/${count.id}/cancel`, {}, 409);
  const counts = await req(mgrA.token, 'GET', `/stock-counts?branchId=${A.id}`);
  assert.equal(counts[0].id, count.id); assert.equal(counts[0].lineCount, 1); checks += 2;
  const cAudit = await req(admin.token, 'GET', `/audit-logs?entityType=StockCount&entityId=${count.id}`);
  assert.deepEqual(cAudit.map((l: { action: string }) => l.action).sort(), ['APPLY_STOCK_COUNT', 'CREATE_STOCK_COUNT']); checks++;
  const c2 = await req(mgrA.token, 'POST', '/stock-counts', { branchId: A.id }, 201);
  await req(mgrA.token, 'POST', `/stock-counts/${c2.id}/cancel`, {});

  // ---------------- Autorización de descuentos sobre el tope ----------------
  await req(admin.token, 'PATCH', '/company', { maxCashierDiscountPct: 10 });
  const cashier2 = await actor('CASHIER', [A.id], 'cashier2');
  const register3 = await app.prisma.cashRegister.create({ data: { branchId: A.id, name: run, code: `${run}-3` } });
  const cs2 = await req(cashier2.token, 'POST', '/cash-sessions', { cashRegisterId: register3.id, initialFund: 0 }, 201);
  const approvers = (await req(cashier.token, 'GET', `/discount-approvers?branchId=${A.id}`)).map((a: { id: string }) => a.id);
  assert.ok(approvers.includes(mgrA.user.id) && approvers.includes(admin.user.id)); checks++;
  assert.ok(!approvers.includes(mgrB.user.id) && !approvers.includes(cashier.user.id)); checks++;
  await req(cashier.token, 'GET', `/discount-approvers?branchId=${B.id}`, undefined, 403); // local ajeno
  await req(mgrA.token, 'GET', `/discount-approvers?branchId=${A.id}`, undefined, 403); // solo cajeros
  const ask = (approverId: string, password: string, maxExcess: number) => ({ branchId: A.id, approverId, password, maxExcess, reason: 'Cliente frecuente' });
  const PASS = 'admin1234'; // los usuarios FEAT usan el hash del admin del seed
  await req(cashier.token, 'POST', '/discount-approvals', ask(mgrA.user.id, 'clave-incorrecta', 476), 403);
  await req(cashier.token, 'POST', '/discount-approvals', ask(mgrB.user.id, PASS, 476), 403); // sin acceso al local
  await req(cashier.token, 'POST', '/discount-approvals', ask(cashier2.user.id, PASS, 476), 403); // un cajero no autoriza
  // 30 % de 2 unidades = 714; el tope de 10 % deja 238, así que faltan 476 autorizados.
  const over = sale(cs.id, 2, 714, 'Cliente frecuente');
  await req(cashier.token, 'POST', '/sales', over, 409);
  const small = await req(cashier.token, 'POST', '/discount-approvals', ask(mgrA.user.id, PASS, 475), 201);
  await req(cashier.token, 'POST', '/sales', { ...over, discountApprovalId: small.id }, 409); // no alcanza
  const okA = await req(cashier.token, 'POST', '/discount-approvals', ask(mgrA.user.id, PASS, 476), 201);
  assert.equal(okA.approverName, mgrA.user.name); checks++;
  await req(cashier2.token, 'POST', '/sales', { ...sale(cs2.id, 2, 714, 'x'), discountApprovalId: okA.id }, 409); // es de otro cajero
  const approved = await req(cashier.token, 'POST', '/sales', { ...over, discountApprovalId: okA.id }, 201);
  assert.equal(approved.document.total, 1666); assert.equal(approved.document.discountTotal, 714); checks += 2;
  await req(cashier.token, 'POST', '/sales', { ...over, discountApprovalId: okA.id }, 409); // ya se usó
  const late = await req(cashier.token, 'POST', '/discount-approvals', ask(admin.user.id, PASS, 476), 201);
  await app.prisma.discountApproval.update({ where: { id: late.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  await req(cashier.token, 'POST', '/sales', { ...over, discountApprovalId: late.id }, 409); // vencida
  const used = await app.prisma.discountApproval.findUniqueOrThrow({ where: { id: okA.id } });
  assert.equal(used.salesDocumentId, approved.document.id); assert.ok(used.usedAt); assert.equal((await app.prisma.discountApproval.findUniqueOrThrow({ where: { id: small.id } })).usedAt, null); checks += 3;
  const apAudit = await req(admin.token, 'GET', `/audit-logs?entityType=DiscountApproval&entityId=${okA.id}`);
  assert.equal(apAudit[0]?.action, 'APPROVE_DISCOUNT'); assert.equal(apAudit[0]?.userId, mgrA.user.id); checks += 2;
  const saleAudit = await req(admin.token, 'GET', `/audit-logs?entityType=SalesDocument&entityId=${approved.document.id}`);
  assert.equal(saleAudit.find((l: { action: string }) => l.action === 'SALE_DISCOUNT')?.afterData?.approvedBy, mgrA.user.id); checks++;
  // Límite por cuenta que autoriza: al sexto intento en un minuto responde 429.
  for (let i = 0; i < 5; i++) await req(cashier2.token, 'POST', '/discount-approvals', ask(mgrC.user.id, 'x', 10), 403);
  await req(cashier2.token, 'POST', '/discount-approvals', ask(mgrC.user.id, PASS, 10), 429);
  await req(cashier2.token, 'POST', `/cash-sessions/${cs2.id}/close`, { declaredCash: 0 });
  await req(admin.token, 'PATCH', '/company', { maxCashierDiscountPct: capBefore });

  // Arqueo: el efectivo esperado ya viene neto de descuentos (2142 + 1190 + 1666 del cajero;
  // 1785 − 595 − 1190 devueltos en la caja del encargado).
  const closedC = await req(cashier.token, 'POST', `/cash-sessions/${cs.id}/close`, { declaredCash: 2142 + 1190 + 1666 });
  const closedM = await req(mgrA.token, 'POST', `/cash-sessions/${ms.id}/close`, { declaredCash: 0 });
  assert.equal(closedC.difference, 0); assert.equal(closedM.difference, 0); checks += 2;
  console.log(`FEATURES OK: ${checks} checks (traslados, descuentos y su autorización, ganancia, toma de inventario).`);
} finally {
  await app.prisma.user.updateMany({ where: { id: { in: users } }, data: { isActive: false } });
  await app.prisma.branch.updateMany({ where: { id: { in: branches } }, data: { isActive: false } });
  await app.close();
}
