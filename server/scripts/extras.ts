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

  console.log(`EXTRAS OK: ${checks} checks (importación de catálogo, fecha de cambio de precios).`);
} finally {
  await app.prisma.user.updateMany({ where: { id: { in: users } }, data: { isActive: false } });
  await app.prisma.branch.updateMany({ where: { id: { in: branches } }, data: { isActive: false } });
  await app.close();
}
