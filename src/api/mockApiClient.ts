import type { ApiClient } from './client';
import {
  mockState,
  BRANCHES,
  CASH_REGISTERS,
  USERS,
  PRICE_LISTS,
  getAllVariantsWithProducts,
} from './mockData';
import { generateId } from '@/utils/format';
import type {
  EmployeeAbsence,
  EmployeeAdvanceReceipt,
  PayrollItem,
  PayrollMonth,
  LoginCredentials,
  LoginResponse,
  Branch,
  CashRegister,
  CashSession,
  CashMovement,
  CashMovementType,
  CashMovementConcept,
  Product,
  Variant,
  VariantGroup,
  VariantWithProduct,
  VariantPrice,
  WholesaleTier,
  Stock,
  InventoryMovement,
  InventoryLine,
  SalesDocument,
  SalesLine,
  Payment,
  DTERequest,
  Customer,
  Supplier,
  PurchaseInvoice,
  PurchaseLine,
  Employee,
  EmployeeAdvance,
  User,
  AuditLog,
  DailySalesReport,
  CashSessionSummary,
  DocumentType,
  PaymentMethod,
  RefType,
  ProductCategory,
  QuickProductPayload,
} from '@/types';

// Simulate network delay
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function generateAutoSku(productName: string, variantName?: string): string {
  const clean = (s: string) =>
    s
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

  const baseProd = clean(productName).slice(0, 8) || "PROD";
  const baseVar = variantName ? clean(variantName).slice(0, 4) : "";
  const base = baseVar ? `${baseProd}-${baseVar}` : baseProd;

  const existing = new Set(
    mockState.variants
      .map((v) => v.sku)
      .filter((s): s is string => !!s)
  );

  let n = 1;
  let candidate = `${base}-${String(n).padStart(3, "0")}`;
  while (existing.has(candidate)) {
    n++;
    candidate = `${base}-${String(n).padStart(3, "0")}`;
  }
  return candidate;
}


export class MockApiClient implements ApiClient {
  async getPriceLists() { return [...PRICE_LISTS]; }
  /** Versión simple para el modo sin servidor: crea productos nuevos por SKU y no toca los existentes. */
  async importCatalog(input: import('@/types').CatalogImportInput): Promise<import('@/types').CatalogImportResult> {
    await delay(200);
    const rows: import('@/types').CatalogImportRowResult[] = [];
    for (const r of input.rows) {
      const sku = r.sku?.trim() ?? '';
      const exists = mockState.variants.find(v => (sku && v.sku === sku) || (r.barcode && v.barcode === r.barcode));
      if (exists) { rows.push({ row: r.row, sku: exists.sku, name: r.name ?? '', action: 'unchanged', messages: ['Ya existe (modo de prueba: no se actualiza)'] }); continue; }
      if (!r.name?.trim()) { rows.push({ row: r.row, sku, name: '', action: 'error', messages: ['Falta el nombre del producto'] }); continue; }
      if (!input.dryRun) {
        await this.createQuickProduct({ mode: 'NEW_PRODUCT', productName: r.name.trim(), sku: sku || undefined, barcode: r.barcode, salePrice: r.price ?? 0, lastPurchaseCost: r.cost, unit: r.unit, branchId: input.branchId } as QuickProductPayload);
      }
      rows.push({ row: r.row, sku: sku || '(se genera)', name: r.name.trim(), action: 'create', messages: ['Producto nuevo'] });
    }
    const count = (a: import('@/types').CatalogImportAction) => rows.filter(x => x.action === a).length;
    return { dryRun: input.dryRun, created: count('create'), updated: 0, unchanged: count('unchanged'), errors: count('error'), rows };
  }
  async getOverview(): Promise<import('@/types').Overview> {
    const branches = await this.getBranches();
    const parts = await Promise.all(branches.map(b => this.getDashboard(b.id)));
    const base = parts[0];
    return { ...base,
      weekNet: parts.reduce((n, p) => n + p.weekNet, 0),
      branches: branches.map((b, i) => ({ branchId: b.id, name: b.name, todayNet: parts[i].today.net, todayTransactions: parts[i].today.transactions,
        weekNet: parts[i].weekNet, openRegisters: parts[i].openSessions.length, lowStockCount: parts[i].lowStockCount })) };
  }

  private company: import('@/types').Company = { id: 'mock-company', name: 'Comercial Demo SpA', rut: '76.123.456-7', address: 'Av. Siempre Viva 123', maxCashierDiscountPct: 5 };
  async getCompany(): Promise<import('@/types').Company> { await delay(100); return { ...this.company }; }
  async updateCompany(patch: Partial<Omit<import('@/types').Company, 'id'>>) { await delay(150); Object.assign(this.company, patch); return { ...this.company }; }
  async listAllBranches(): Promise<import('@/types').BranchWithRegisters[]> {
    await delay(150);
    return BRANCHES.map(b => ({ ...b, cashRegisters: CASH_REGISTERS.filter(r => r.branchId === b.id) }));
  }
  async createBranch(input: { name: string; address: string; comuna?: string | null; city?: string | null; siiCode?: string | null }): Promise<import('@/types').BranchWithRegisters> {
    await delay(150);
    const branch = { id: `branch-${Date.now()}`, companyId: this.company.id, ...input, isActive: true };
    BRANCHES.push(branch);
    const register = { id: `reg-${Date.now()}`, branchId: branch.id, name: 'Caja 1', code: 'C1', isActive: true };
    CASH_REGISTERS.push(register);
    return { ...branch, cashRegisters: [register] };
  }
  async updateBranch(id: string, patch: Partial<{ name: string; address: string; comuna: string | null; city: string | null; siiCode: string | null; isActive: boolean; priceListId: string | null }>): Promise<import('@/types').BranchWithRegisters> {
    await delay(150);
    const b = BRANCHES.find(b => b.id === id);
    if (!b) throw new Error('Sucursal no encontrada');
    Object.assign(b, patch);
    return { ...b, cashRegisters: CASH_REGISTERS.filter(r => r.branchId === id) };
  }
  async createCashRegister(branchId: string, input: { name: string; code: string }): Promise<CashRegister> {
    await delay(150);
    const r = { id: `reg-${Date.now()}`, branchId, ...input, isActive: true };
    CASH_REGISTERS.push(r);
    return r;
  }
  async updateCashRegister(id: string, patch: Partial<{ name: string; code: string; isActive: boolean }>): Promise<CashRegister> {
    await delay(150);
    const r = CASH_REGISTERS.find(r => r.id === id);
    if (!r) throw new Error('Caja no encontrada');
    Object.assign(r, patch);
    return { ...r };
  }

  async getDashboard(branchId: string): Promise<import('@/types').Dashboard> {
    const chileDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    const days = Array.from({ length: 7 }, (_, i) => chileDay(new Date(Date.now() - (6 - i) * 86400000)));
    const reports = await Promise.all(days.map(day => this.getSalesReport(branchId, { from: day, to: day, limit: 0 })));
    const last7Days = days.map((day, i) => ({ day, net: reports[i].netSales, transactions: reports[i].transactions }));
    const stock = mockState.stock.filter(s => s.branchId === branchId && s.minQuantity != null && s.quantity <= s.minQuantity);
    const lowStock = stock.map(s => {
      const v = mockState.variants.find(v => v.id === s.variantId);
      return { branchId, branchName: BRANCHES.find(b => b.id === branchId)?.name ?? '', variantId: s.variantId, name: v?.name ?? s.variantId, sku: v?.sku ?? '', quantity: s.quantity, minQuantity: s.minQuantity ?? 0 };
    });
    return { today: last7Days[6], yesterday: last7Days[5], last7Days, weekNet: last7Days.reduce((n, d) => n + d.net, 0),
      topProducts: [], openSessions: [], lowStock: lowStock.slice(0, 10), lowStockCount: lowStock.length };
  }

  async getSalesReport(branchId: string, filters: import('@/types').SalesReportFilters): Promise<import('@/types').SalesReport> {
    const documents = mockState.salesDocuments.filter(d => {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d.createdAt));
      const c = mockState.customers.find(c => c.id === d.customerId);
      return d.branchId === branchId && day >= filters.from && day <= filters.to &&
        (!filters.docType || d.docType === filters.docType) && (!filters.status || d.status === filters.status) &&
        (!filters.query || `${d.folio} ${c?.name} ${c?.rut}`.toLowerCase().includes(filters.query.toLowerCase()));
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    let grossSales = 0, refunds = 0, transactions = 0;
    const byPaymentMethod = { CASH: 0, CARD: 0, TRANSFER: 0, CHECK: 0, OTHER: 0, ACCOUNT: 0 };
    const byDocType = { BOLETA: 0, FACTURA: 0, CREDIT_NOTE: 0 };
    for (const d of documents) {
      if (d.status !== 'ISSUED') continue;
      const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
      if (sign < 0) refunds += d.total; else { grossSales += d.total; transactions++; }
      byDocType[d.docType] += sign * d.total;
      for (const p of mockState.payments.filter(p => p.salesDocumentId === d.id)) byPaymentMethod[p.method] += sign * p.amount;
    }
    const offset = filters.offset ?? 0, limit = filters.limit ?? 25;
    return { documents: documents.slice(offset, offset + limit), totalDocuments: documents.length, byDocType,
      grossSales, refunds, netSales: grossSales - refunds, transactions, byPaymentMethod };
  }
  
  async updateCustomer(id: string, customer: Partial<Customer>): Promise<Customer> {
    await delay(300);
    const index = mockState.customers.findIndex(c => c.id === id);
    if (index === -1) throw new Error('Cliente no encontrado');
    mockState.customers[index] = { ...mockState.customers[index], ...customer };
    return mockState.customers[index];
  }

  private currentUserId: string | null = null;

  // ============ Auth ============
  async login(credentials: LoginCredentials): Promise<LoginResponse> {
    await delay(500);
    
    const user = USERS.find(u => u.email === credentials.email && u.password === credentials.password);
    if (!user) {
      throw new Error('Credenciales inválidas');
    }
    
    this.currentUserId = user.id;
    const { password, ...userWithoutPassword } = user;
    
    return {
      user: userWithoutPassword,
      token: `mock-token-${user.id}-${Date.now()}`,
    };
  }

  async logout(): Promise<void> {
    await delay(200);
    this.currentUserId = null;
  }

  async refreshToken(): Promise<LoginResponse> {
    await delay(100);
    const user = mockState.users.find(u => u.id === this.currentUserId);
    if (!user) throw new Error('Sesión no válida');
    const { password, ...userWithoutPassword } = user;
    return { user: userWithoutPassword, token: `mock-token-${user.id}-${Date.now()}` };
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<{ token: string }> {
    await delay(300);
    const user = mockState.users.find(u => u.id === this.currentUserId);
    if (!user) throw new Error('Sesión no válida');
    if (user.password !== currentPassword) throw new Error('La contraseña actual no es correcta');
    if (newPassword.length < 10) throw new Error('La contraseña debe tener al menos 10 caracteres');
    user.password = newPassword;
    return { token: `mock-token-${user.id}-${Date.now()}` };
  }

  // ============ Branches & Cash Registers ============
  async getBranches(): Promise<Branch[]> {
    await delay(200);
    return BRANCHES;
  }

  async getCashRegisters(branchId: string): Promise<CashRegister[]> {
    await delay(200);
    return CASH_REGISTERS.filter(r => r.branchId === branchId);
  }

  // ============ Cash Sessions ============
  async openCashSession(cashRegisterId: string, initialFund: number): Promise<CashSession> {
    await delay(300);
    
    const existing = mockState.cashSessions.find(
      s => s.cashRegisterId === cashRegisterId && s.status === 'OPEN'
    );
    if (existing) {
      throw new Error('Ya existe una sesión abierta para esta caja');
    }

    const session: CashSession = {
      id: generateId(),
      cashRegisterId,
      userId: this.currentUserId || 'user-1',
      openedAt: new Date().toISOString(),
      initialFund,
      expectedCash: initialFund,
      status: 'OPEN',
    };
    
    mockState.cashSessions.push(session);
    return session;
  }

  async getClosedCashSessions(_filters: { branchId?: string; from: string; to: string }): Promise<import('@/types').OpenCashSession[]> { await delay(100); return []; }
  async closeCashSession(sessionId: string, declaredCash: number, notes?: string, _count?: import('@/types').CashCount, cardDeclared?: number): Promise<CashSession> {
    await delay(300);
    
    const session = mockState.cashSessions.find(s => s.id === sessionId);
    if (!session) throw new Error('Sesión no encontrada');
    if (session.status === 'CLOSED') throw new Error('La sesión ya está cerrada');

    session.closedAt = new Date().toISOString();
    session.declaredCash = declaredCash;
    if (cardDeclared != null) { session.cardExpected = 0; session.cardDeclared = cardDeclared; session.cardDifference = cardDeclared; }
    session.difference = declaredCash - session.expectedCash;
    session.status = 'CLOSED';
    session.closingNotes = notes;
    
    return session;
  }

  async getOpenSessions(branchId: string): Promise<import('@/types').OpenCashSession[]> {
    await delay(150);
    return mockState.cashSessions
      .filter(s => s.status === 'OPEN' && CASH_REGISTERS.find(r => r.id === s.cashRegisterId)?.branchId === branchId)
      .map(s => ({ ...s, registerName: CASH_REGISTERS.find(r => r.id === s.cashRegisterId)?.name ?? '', branchId,
        branchName: BRANCHES.find(b => b.id === branchId)?.name ?? '',
        userName: mockState.users.find(u => u.id === s.userId)?.name ?? '', salesCount: 0, salesNet: 0 }));
  }

  async getCurrentSession(cashRegisterId: string): Promise<CashSession | null> {
    await delay(200);
    return mockState.cashSessions.find(
      s => s.cashRegisterId === cashRegisterId && s.status === 'OPEN'
    ) || null;
  }

  async getSessionSummary(sessionId: string): Promise<CashSessionSummary> {
    await delay(300);
    
    const session = mockState.cashSessions.find(s => s.id === sessionId);
    if (!session) throw new Error('Sesión no encontrada');

    const sessionSales = mockState.salesDocuments.filter(d => d.cashSessionId === sessionId);
    const sessionPayments = mockState.payments.filter(p => p.cashSessionId === sessionId);
    const movements = mockState.cashMovements.filter(m => m.cashSessionId === sessionId);

    const totalCashSales = sessionPayments.filter(p => p.method === 'CASH').reduce((sum, p) => sum + p.amount, 0);
    const totalCardSales = sessionPayments.filter(p => p.method === 'CARD').reduce((sum, p) => sum + p.amount, 0);
    const totalTransferSales = sessionPayments.filter(p => p.method === 'TRANSFER').reduce((sum, p) => sum + p.amount, 0);
    const totalOtherSales = sessionPayments.filter(p => p.method === 'OTHER').reduce((sum, p) => sum + p.amount, 0);

    const movementsCashIn = movements.filter(m => m.type === 'IN').reduce((sum, m) => sum + m.amount, 0);
    const movementsCashOut = movements.filter(m => m.type === 'OUT').reduce((sum, m) => sum + m.amount, 0);

    const expectedCash = session.initialFund + totalCashSales + movementsCashIn - movementsCashOut;

    return {
      session: { ...session, expectedCash },
      totalSales: sessionSales.reduce((sum, d) => sum + d.total, 0),
      totalCashSales,
      totalCardSales,
      totalTransferSales,
      totalOtherSales,
      movements,
      expectedCash,
    };
  }

  // ============ Cash Movements ============
  async createCashMovement(
    sessionId: string,
    type: CashMovementType,
    concept: CashMovementConcept,
    amount: number,
    reason: string,
    employeeId?: string
  ): Promise<CashMovement> {
    await delay(300);

    const session = mockState.cashSessions.find(s => s.id === sessionId);
    if (!session || session.status !== 'OPEN') {
      throw new Error('La sesión de caja no está abierta');
    }

    const movement: CashMovement = {
      id: generateId(),
      cashSessionId: sessionId,
      type,
      concept,
      amount,
      reason,
      employeeId,
      authorizedBy: this.currentUserId || undefined,
      createdAt: new Date().toISOString(),
    };

    mockState.cashMovements.push(movement);

    // Update expected cash
    if (type === 'IN') {
      session.expectedCash += amount;
    } else {
      session.expectedCash -= amount;
    }

    // If employee advance/bonus, create advance record
    if (employeeId && (concept === 'ADVANCE_EMPLOYEE' || concept === 'BONUS_AGUINALDO')) {
      const advance: EmployeeAdvance = {
        id: generateId(),
        employeeId,
        cashSessionId: sessionId,
        cashMovementId: movement.id,
        type: concept === 'ADVANCE_EMPLOYEE' ? 'ADVANCE' : 'BONUS',
        method: 'CASH',
        amount,
        reason,
        paidAt: new Date().toISOString().slice(0, 10),
        createdAt: new Date().toISOString(),
      };
      mockState.employeeAdvances.push(advance);
    }

    return movement;
  }

  async getSessionMovements(sessionId: string): Promise<CashMovement[]> {
    await delay(200);
    return mockState.cashMovements.filter(m => m.cashSessionId === sessionId);
  }

  // ============ Catalog ============
  async getProducts(): Promise<Product[]> {
    await delay(200);
    return mockState.products;
  }

  async createProduct(product: Omit<Product, 'id'>): Promise<Product> {
    await delay(300);
    const newProduct: Product = { ...product, id: generateId() };
    mockState.products.push(newProduct);
    return newProduct;
  }

  async updateProduct(id: string, product: Partial<Product>): Promise<Product> {
    await delay(300);
    const index = mockState.products.findIndex(p => p.id === id);
    if (index === -1) throw new Error('Producto no encontrado');
    mockState.products[index] = { ...mockState.products[index], ...product };
    return mockState.products[index];
  }

  async deleteProduct(id: string): Promise<void> {
    await delay(300);
    const index = mockState.products.findIndex(p => p.id === id);
    if (index === -1) throw new Error('Producto no encontrado');
    mockState.products.splice(index, 1);
  }

  /** Genera un SKU único basado en el nombre del producto + un contador */
  private generateUniqueSku(baseName: string): string {
    const base =
      baseName
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')   // solo letras/números con guiones
        .replace(/^-+|-+$/g, '')       // quita guiones al inicio/fin
        .slice(0, 10) || 'SKU';

    const existing = new Set(mockState.variants.map(v => v.sku));
    let i = 1;
    // SKU tipo: COCA-COLA-001, COCA-COLA-002, ...
    let candidate = `${base}-${String(i).padStart(3, '0')}`;
    while (existing.has(candidate)) {
      i += 1;
      candidate = `${base}-${String(i).padStart(3, '0')}`;
    }
    return candidate;
  }

  // ------- NUEVO PRODUCTO RÁPIDO --------
  async createQuickProduct(payload: QuickProductPayload): Promise<VariantWithProduct> {
    await delay(300);

    // ---- Validaciones base ----
    const mode = payload.mode;
    const variantName = (payload.variantName ?? "").trim() || "Única";
    const unit = payload.unit?.trim() || "UN";

    const salePrice =
      typeof payload.salePrice === "number" ? payload.salePrice : Number(payload.salePrice);

    if (!salePrice || salePrice <= 0) {
      throw new Error("Precio de venta (lista normal) es obligatorio para que el producto aparezca en POS/Precios.");
    }

    const lastPurchaseCost =
      typeof payload.lastPurchaseCost === "number"
        ? payload.lastPurchaseCost
        : payload.lastPurchaseCost != null
        ? Number(payload.lastPurchaseCost)
        : undefined;

    // ---- Resolver Product + VariantGroup según modo ----
    let product: Product | null = null;

    if (mode === "ADD_VARIANT") {
      const pid = payload.existingProductId?.trim();
      if (!pid) throw new Error("Debes seleccionar un producto existente para agregar una variante.");

      product = mockState.products.find(p => p.id === pid) ?? null;
      if (!product) throw new Error("Producto existente no encontrado.");
    } else {
      const productName = (payload.productName ?? "").trim();
      if (!productName) throw new Error("Nombre de producto es obligatorio.");

      // Crear Product (mínimo y consistente con tu interface)
      product = {
        id: generateId(),
        name: productName,
        description: "",
        category: "Sin categoría",
        isActive: true,
      };
      mockState.products.push(product);
    }

    // Asegurar un VariantGroup coherente (1:1 por nombre del producto, para mayorista)
    let variantGroup = mockState.variantGroups.find(
      g => g.name.trim().toLowerCase() === product!.name.trim().toLowerCase()
    );

    if (!variantGroup) {
      variantGroup = {
        id: generateId(),
        name: product!.name.trim(),
        description: `Grupo para ${product!.name}`,
      };
      mockState.variantGroups.push(variantGroup);
    }

    // SKU
    const sku = payload.sku?.trim() || generateAutoSku(product!.name, variantName);
    const barcode = payload.barcode?.trim() || undefined;

    // Crear Variant
    const variant: Variant = {
      id: generateId(),
      productId: product!.id,
      variantGroupId: variantGroup.id,
      name: variantName,
      sku,
      barcode,
      unit,
      attributes: {},
      isActive: true,
      lastPurchaseCost: typeof lastPurchaseCost === "number" ? lastPurchaseCost : null,
      lastPurchaseDate: typeof lastPurchaseCost === "number" ? new Date().toISOString() : null,
    } as Variant;

    mockState.variants.push(variant);

    // ✅ Crear SIEMPRE precio lista normal "pl-1"
    const normalListId = "pl-1";
    const existingPrice = mockState.variantPrices.find(
      vp => vp.variantId === variant.id && vp.priceListId === normalListId
    );

    if (existingPrice) {
      existingPrice.price = salePrice;
    } else {
      mockState.variantPrices.push({
        id: generateId(),
        variantId: variant.id,
        priceListId: normalListId,
        price: salePrice,
      } as VariantPrice);
    }

    // Devolver VariantWithProduct consistente
    const full: VariantWithProduct = {
      ...variant,
      product: product!,
      variantGroup,
    } as VariantWithProduct;

    return full;
  }


  // ---------- VARIANTES ----------

  async getVariantGroups(): Promise<VariantGroup[]> {
    await delay(200);
    return mockState.variantGroups;
  }

  async createVariantGroup(group: Omit<VariantGroup, 'id'>): Promise<VariantGroup> {
    await delay(300);
    const newGroup: VariantGroup = { ...group, id: generateId() };
    mockState.variantGroups.push(newGroup);
    return newGroup;
  }

  async updateVariantGroup(id: string, group: Partial<VariantGroup>): Promise<VariantGroup> {
    await delay(300);
    const index = mockState.variantGroups.findIndex(g => g.id === id);
    if (index === -1) throw new Error('Grupo no encontrado');
    mockState.variantGroups[index] = { ...mockState.variantGroups[index], ...group };
    return mockState.variantGroups[index];
  }

  async deleteVariantGroup(id: string): Promise<void> {
    await delay(300);
    const index = mockState.variantGroups.findIndex(g => g.id === id);
    if (index === -1) throw new Error('Grupo no encontrado');
    mockState.variantGroups.splice(index, 1);
  }

  async getVariants(branchId?: string, options?: { assortment?: boolean }): Promise<VariantWithProduct[]> {
    await delay(200);
    const all = getAllVariantsWithProducts(); // tu fuente actual

  if (!branchId) return all;
  const branch = BRANCHES.find(b => b.id === branchId);
  const listId = branch?.priceListId ?? PRICE_LISTS.find(l => l.type === 'NORMAL')?.id;

  return all.filter(v => {
    const allowed = v.product.allowedBranchIds;
    if (allowed && allowed.length > 0 && !allowed.includes(branchId)) return false;
    if (!options?.assortment) return true;
    return mockState.variantPrices.some(p => p.variantId === v.id && p.priceListId === listId) ||
      mockState.stock.some(s => s.branchId === branchId && s.variantId === v.id && s.quantity !== 0);
  });
  }

  async createVariant(variant: Omit<Variant, 'id'>): Promise<Variant> {
    await delay(300);
    const newVariant: Variant = { ...variant, id: generateId() };
    mockState.variants.push(newVariant);
    return newVariant;
  }

  async updateVariant(id: string, variant: Partial<Variant>): Promise<Variant> {
    await delay(300);
    const index = mockState.variants.findIndex(v => v.id === id);
    if (index === -1) throw new Error('Variante no encontrada');
    mockState.variants[index] = { ...mockState.variants[index], ...variant };
    return mockState.variants[index];
  }

  async deleteVariant(id: string): Promise<void> {
    await delay(300);
    const index = mockState.variants.findIndex(v => v.id === id);
    if (index === -1) throw new Error('Variante no encontrada');
    mockState.variants.splice(index, 1);
  }

  async searchVariants(query: string): Promise<VariantWithProduct[]> {
    await delay(200);
    const q = query.toLowerCase();
    return getAllVariantsWithProducts().filter(v =>
      v.sku.toLowerCase().includes(q) ||
      v.name.toLowerCase().includes(q) ||
      v.barcode?.toLowerCase().includes(q) ||
      v.product.name.toLowerCase().includes(q)
    );
  }

    // ============ Product Categories ============
  async getProductCategories(): Promise<ProductCategory[]> {
    await delay(200);
    return mockState.categories;
  }

  async createProductCategory(category: Omit<ProductCategory, 'id'>): Promise<ProductCategory> {
    await delay(300);
    const newCategory: ProductCategory = { ...category, id: generateId() };
    mockState.categories.push(newCategory);
    return newCategory;
  }

  async updateProductCategory(id: string, category: Partial<ProductCategory>): Promise<ProductCategory> {
    await delay(300);
    const index = mockState.categories.findIndex(c => c.id === id);
    if (index === -1) throw new Error('Categoría no encontrada');
    mockState.categories[index] = { ...mockState.categories[index], ...category };
    return mockState.categories[index];
  }

  async deleteProductCategory(id: string): Promise<void> {
    await delay(300);
    const index = mockState.categories.findIndex(c => c.id === id);
    if (index === -1) throw new Error('Categoría no encontrada');

    const name = mockState.categories[index].name;
    const usedByProduct = mockState.products.some(p => p.category === name);
    if (usedByProduct) {
      throw new Error('No se puede eliminar una categoría que tiene productos asociados');
    }

    mockState.categories.splice(index, 1);
  }

  // ============ Pricing ============
  async bulkSetVariantPrices(priceListId: string, changes: { variantId: string; from: number; price: number }[]): Promise<{ updated: number; skipped: string[] }> {
    let updated = 0;
    for (const c of changes) { if (c.price !== c.from) { await this.setVariantPrice(c.variantId, priceListId, c.price); updated++; } }
    return { updated, skipped: [] };
  }
  async getLastSuppliers(): Promise<{ variantId: string; supplierId: string; supplierName: string }[]> { await delay(50); return []; }
  async getVariantPrices(): Promise<VariantPrice[]> {
    await delay(200);
    return mockState.variantPrices;
  }

  async removeVariantPrice(variantId: string, priceListId: string): Promise<void> {
    await delay(150);
    mockState.variantPrices = mockState.variantPrices.filter(p => !(p.variantId === variantId && p.priceListId === priceListId));
  }

  async createPriceList(input: { name: string; copyFromId?: string }): Promise<import('@/types').PriceList> {
    await delay(150);
    const list = { id: generateId(), name: input.name, type: 'NORMAL' as const };
    PRICE_LISTS.push(list);
    if (input.copyFromId) {
      for (const p of mockState.variantPrices.filter(p => p.priceListId === input.copyFromId)) {
        mockState.variantPrices.push({ ...p, id: generateId(), priceListId: list.id });
      }
    }
    return list;
  }

  async renamePriceList(id: string, name: string): Promise<import('@/types').PriceList> {
    await delay(150);
    const list = PRICE_LISTS.find(l => l.id === id);
    if (!list) throw new Error('Lista no encontrada');
    list.name = name;
    return { ...list };
  }

  async setVariantPrice(variantId: string, priceListId: string, price: number): Promise<VariantPrice> {
    await delay(300);
    const existing = mockState.variantPrices.find(
      vp => vp.variantId === variantId && vp.priceListId === priceListId
    );
    if (existing) {
      existing.price = price;
      return existing;
    }
    const newPrice: VariantPrice = { id: generateId(), variantId, priceListId, price };
    mockState.variantPrices.push(newPrice);
    return newPrice;
  }

  async getWholesaleTiers(): Promise<WholesaleTier[]> {
    await delay(200);
    return mockState.wholesaleTiers;
  }

  async createWholesaleTier(tier: Omit<WholesaleTier, 'id'>): Promise<WholesaleTier> {
    await delay(300);
    const newTier: WholesaleTier = { ...tier, id: generateId() };
    mockState.wholesaleTiers.push(newTier);
    return newTier;
  }

  async updateWholesaleTier(id: string, tier: Partial<WholesaleTier>): Promise<WholesaleTier> {
    await delay(300);
    const index = mockState.wholesaleTiers.findIndex(t => t.id === id);
    if (index === -1) throw new Error('Tramo no encontrado');
    mockState.wholesaleTiers[index] = { ...mockState.wholesaleTiers[index], ...tier };
    return mockState.wholesaleTiers[index];
  }

  async deleteWholesaleTier(id: string): Promise<void> {
    await delay(300);
    const index = mockState.wholesaleTiers.findIndex(t => t.id === id);
    if (index === -1) throw new Error('Tramo no encontrado');
    mockState.wholesaleTiers.splice(index, 1);
  }

  // ============ Stock ============
  async getStock(branchId: string): Promise<Stock[]> {
    await delay(200);
    return mockState.stock.filter(s => s.branchId === branchId);
  }

  // ---- Traslados (modo de prueba: en memoria, sin validar permisos) ----
  private transfers: import('@/types').StockTransfer[] = [];
  private counts: import('@/types').StockCount[] = [];
  private bump(branchId: string, variantId: string, qty: number) {
    let row = mockState.stock.find(s => s.branchId === branchId && s.variantId === variantId);
    if (!row) { row = { branchId, variantId, quantity: 0, lastUpdated: new Date().toISOString() }; mockState.stock.push(row); }
    row.quantity += qty;
    row.lastUpdated = new Date().toISOString();
    return row.quantity;
  }
  private variantLabel(variantId: string) {
    const v = getAllVariantsWithProducts().find(x => x.id === variantId);
    return { name: v ? (v.name && v.name !== 'Única' ? `${v.product.name} · ${v.name}` : v.product.name) : variantId, sku: v?.sku ?? '', barcode: v?.barcode };
  }
  async getTransferDestinations() { await delay(100); return BRANCHES.filter(b => b.isActive).map(b => ({ id: b.id, name: b.name })); }
  async getStockTransfers(branchId: string, status?: import('@/types').StockTransferStatus) {
    await delay(150);
    return this.transfers.filter(t => (t.fromBranchId === branchId || t.toBranchId === branchId) && (!status || t.status === status));
  }
  async createStockTransfer(input: { fromBranchId: string; toBranchId: string; notes?: string; lines: { variantId: string; quantity: number }[] }) {
    await delay(200);
    if (input.fromBranchId === input.toBranchId) throw new Error('El origen y el destino deben ser distintos');
    for (const l of input.lines) {
      const have = mockState.stock.find(s => s.branchId === input.fromBranchId && s.variantId === l.variantId)?.quantity ?? 0;
      if (have < l.quantity) throw new Error(`Stock insuficiente de ${this.variantLabel(l.variantId).name}`);
    }
    input.lines.forEach(l => this.bump(input.fromBranchId, l.variantId, -l.quantity));
    const t: import('@/types').StockTransfer = {
      id: generateId(), number: this.transfers.length + 1, status: 'IN_TRANSIT', notes: input.notes,
      fromBranchId: input.fromBranchId, fromBranchName: BRANCHES.find(b => b.id === input.fromBranchId)?.name ?? '',
      toBranchId: input.toBranchId, toBranchName: BRANCHES.find(b => b.id === input.toBranchId)?.name ?? '',
      createdAt: new Date().toISOString(), createdBy: this.currentUserId ?? '', createdByName: '',
      lines: input.lines.map(l => ({ id: generateId(), variantId: l.variantId, ...this.variantLabel(l.variantId), quantity: l.quantity, receivedQuantity: null })),
    };
    this.transfers.unshift(t);
    return t;
  }
  async receiveStockTransfer(id: string, lines?: { lineId: string; receivedQuantity: number }[]) {
    await delay(200);
    const t = this.transfers.find(x => x.id === id);
    if (!t || t.status !== 'IN_TRANSIT') throw new Error('El traslado ya fue recibido o anulado');
    for (const l of t.lines) {
      l.receivedQuantity = lines?.find(x => x.lineId === l.id)?.receivedQuantity ?? l.quantity;
      if (l.receivedQuantity > 0) this.bump(t.toBranchId, l.variantId, l.receivedQuantity);
    }
    t.status = 'RECEIVED'; t.closedAt = new Date().toISOString();
    return t;
  }
  async cancelStockTransfer(id: string) {
    await delay(200);
    const t = this.transfers.find(x => x.id === id);
    if (!t || t.status !== 'IN_TRANSIT') throw new Error('Solo se puede anular un traslado en tránsito');
    t.lines.forEach(l => this.bump(t.fromBranchId, l.variantId, l.quantity));
    t.status = 'CANCELLED'; t.closedAt = new Date().toISOString();
    return t;
  }

  // ---- Toma de inventario (modo de prueba) ----
  async getStockCounts(branchId: string) {
    await delay(150);
    return this.counts.filter(c => c.branchId === branchId).map(({ lines, ...c }) => ({ ...c, lineCount: lines.length }));
  }
  async createStockCount(branchId: string, notes?: string) {
    await delay(150);
    if (this.counts.some(c => c.branchId === branchId && c.status === 'OPEN')) throw new Error('Ya hay un conteo abierto en esta sucursal');
    const c: import('@/types').StockCount = { id: generateId(), number: this.counts.length + 1, branchId, status: 'OPEN', notes,
      createdAt: new Date().toISOString(), createdByName: '', lineCount: 0, lines: [] };
    this.counts.unshift(c);
    return c;
  }
  async getStockCount(id: string) {
    await delay(100);
    const c = this.counts.find(x => x.id === id);
    if (!c) throw new Error('Conteo no encontrado');
    for (const l of c.lines) l.currentQuantity = mockState.stock.find(s => s.branchId === c.branchId && s.variantId === l.variantId)?.quantity ?? 0;
    return { ...c, lineCount: c.lines.length };
  }
  async setStockCountLine(id: string, variantId: string, quantity: number, mode: 'add' | 'set') {
    const c = this.counts.find(x => x.id === id);
    if (!c || c.status !== 'OPEN') throw new Error('Este conteo ya fue aplicado o anulado');
    const system = mockState.stock.find(s => s.branchId === c.branchId && s.variantId === variantId)?.quantity ?? 0;
    let line = c.lines.find(l => l.variantId === variantId);
    const v = getAllVariantsWithProducts().find(x => x.id === variantId);
    if (!line) {
      line = { variantId, ...this.variantLabel(variantId), countedQuantity: 0, systemQuantity: system, currentQuantity: system,
        difference: 0, unitCost: v?.lastPurchaseCost ?? null, differenceValue: null, countedAt: '' };
      c.lines.unshift(line);
    }
    line.countedQuantity = mode === 'add' ? line.countedQuantity + quantity : quantity;
    line.systemQuantity = system;
    line.difference = line.countedQuantity - system;
    line.differenceValue = line.unitCost == null ? null : Math.round(line.difference * line.unitCost);
    line.countedAt = new Date().toISOString();
    return this.getStockCount(id);
  }
  async removeStockCountLine(id: string, variantId: string) {
    const c = this.counts.find(x => x.id === id);
    if (c) c.lines = c.lines.filter(l => l.variantId !== variantId);
    return this.getStockCount(id);
  }
  async applyStockCount(id: string) {
    const c = this.counts.find(x => x.id === id);
    if (!c || c.status !== 'OPEN') throw new Error('Este conteo ya fue aplicado o anulado');
    c.lines.forEach(l => { if (l.difference) this.bump(c.branchId, l.variantId, l.difference); });
    c.status = 'APPLIED'; c.closedAt = new Date().toISOString();
    return this.getStockCount(id);
  }
  async cancelStockCount(id: string) {
    const c = this.counts.find(x => x.id === id);
    if (!c || c.status !== 'OPEN') throw new Error('Solo se puede anular un conteo abierto');
    c.status = 'CANCELLED'; c.closedAt = new Date().toISOString();
    return this.getStockCount(id);
  }

async getReorderSuggestions(branchId: string, days: number, coverDays: number): Promise<import('@/types').ReorderReport> {
    await delay(150);
    return { branchId, days, coverDays, generatedAt: new Date().toISOString(), groups: [] };
  }
    async getPosSettings() {
      return { maxCashierDiscountPct: this.company.maxCashierDiscountPct ?? 5, company: { name: this.company.name, rut: this.company.rut, address: this.company.address } };
    }
  async getDiscountApprovers(_branchId: string): Promise<import('@/types').DiscountApprover[]> {
    await delay(100);
    return mockState.users.filter(u => u.isActive && (u.role === 'ADMIN' || u.role === 'MANAGER'))
      .map(u => ({ id: u.id, name: u.name, role: u.role as 'ADMIN' | 'MANAGER' }));
  }
  async requestDiscountApproval(input: { branchId: string; approverId: string; password: string; maxExcess: number; reason: string }): Promise<import('@/types').DiscountApproval> {
    await delay(200);
    const user = mockState.users.find(u => u.id === input.approverId);
    if (!user || (user.role !== 'ADMIN' && user.role !== 'MANAGER') || user.password !== input.password) {
      throw new Error('Contraseña incorrecta, o esa persona no puede autorizar descuentos en este local');
    }
    return { id: generateId(), approverId: user.id, approverName: user.name, maxExcess: input.maxExcess, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() };
  }

  async getProfitReport(filters: { branchId?: string; from: string; to: string; groupBy: import('@/types').ProfitGroupBy }): Promise<import('@/types').ProfitReport> {
    await delay(200);
    const docs = mockState.salesDocuments.filter(d => d.status === 'ISSUED' && (!filters.branchId || d.branchId === filters.branchId)
      && d.createdAt.slice(0, 10) >= filters.from && d.createdAt.slice(0, 10) <= filters.to);
    const rows = new Map<string, import('@/types').ProfitRow>();
    for (const d of docs) {
      const sign = d.docType === 'CREDIT_NOTE' ? -1 : 1;
      for (const l of mockState.salesLines.filter(x => x.salesDocumentId === d.id)) {
        const v = getAllVariantsWithProducts().find(x => x.id === l.variantId);
        const key = filters.groupBy === 'branch' ? d.branchId : filters.groupBy === 'category' ? (v?.product.category ?? 'Sin categoría') : l.variantId;
        const label = filters.groupBy === 'branch' ? (BRANCHES.find(b => b.id === d.branchId)?.name ?? key) : filters.groupBy === 'category' ? key : this.variantLabel(l.variantId).name;
        const row = rows.get(key) ?? { key, label, units: 0, netRevenue: 0, cost: 0, profit: 0, marginPct: null, netRevenueWithoutCost: 0, costEstimated: true };
        row.units += sign * l.quantity;
        row.netRevenue += Math.round(sign * l.subtotal / 1.19);
        row.cost += Math.round(sign * l.quantity * (v?.lastPurchaseCost ?? 0));
        row.profit = row.netRevenue - row.cost;
        row.marginPct = row.netRevenue > 0 ? Math.round(row.profit / row.netRevenue * 1000) / 10 : null;
        rows.set(key, row);
      }
    }
    const list = [...rows.values()].sort((a, b) => b.profit - a.profit);
    const totals = list.reduce((t, r) => ({ ...t, units: t.units + r.units, netRevenue: t.netRevenue + r.netRevenue, cost: t.cost + r.cost, profit: t.profit + r.profit }),
      { units: 0, netRevenue: 0, cost: 0, profit: 0, marginPct: null as number | null, netRevenueWithoutCost: 0, costEstimated: true });
    totals.marginPct = totals.netRevenue > 0 ? Math.round(totals.profit / totals.netRevenue * 1000) / 10 : null;
    return { from: filters.from, to: filters.to, groupBy: filters.groupBy, totals, rows: list };
  }

  async setMinStock(branchId: string, variantId: string, minQuantity: number | null): Promise<Stock> {
    await delay(200);
    let row = mockState.stock.find(s => s.branchId === branchId && s.variantId === variantId);
    if (!row) {
      row = { branchId, variantId, quantity: 0, lastUpdated: new Date().toISOString() };
      mockState.stock.push(row);
    }
    row.minQuantity = minQuantity;
    return { ...row };
  }

  async getStockByVariant(variantId: string): Promise<{ branchId: string; branchName: string; quantity: number }[]> {
    await delay(200);
    const stocks = mockState.stock.filter(s => s.variantId === variantId);

    return stocks.map(s => {
      const branch = BRANCHES.find(b => b.id === s.branchId);
      return {
        branchId: s.branchId,
        branchName: branch?.name ?? 'Sucursal',
        quantity: s.quantity,
      };
    });
  }

  async getInventoryMovements(branchId: string): Promise<InventoryMovement[]> {
    await delay(200);
    return mockState.inventoryMovements.filter(m => m.branchId === branchId);
  }

  async getInventoryLines(movementId: string): Promise<InventoryLine[]> {
    await delay(200);
    return mockState.inventoryLines.filter(l => l.movementId === movementId);
  }

  async createAdjustment(branchId: string, variantId: string, quantity: number, notes: string): Promise<InventoryMovement> {
    await delay(300);
    
    const stockItem = mockState.stock.find(s => s.branchId === branchId && s.variantId === variantId);
    const previousStock = stockItem?.quantity ?? 0;
    const newStock = previousStock + quantity;

    const movement: InventoryMovement = {
      id: generateId(),
      branchId,
      type: 'ADJUSTMENT',
      notes,
      createdAt: new Date().toISOString(),
      createdBy: this.currentUserId || 'user-1',
    };
    mockState.inventoryMovements.push(movement);

    const line: InventoryLine = {
      id: generateId(),
      movementId: movement.id,
      variantId,
      quantity,
      previousStock,
      newStock,
    };
    mockState.inventoryLines.push(line);

    if (stockItem) {
      stockItem.quantity = newStock;
      stockItem.lastUpdated = new Date().toISOString();
    } else {
      mockState.stock.push({
        branchId,
        variantId,
        quantity: newStock,
        lastUpdated: new Date().toISOString(),
      });
    }

    return movement;
  }

  // ============ Customers ============
  async getCustomers(): Promise<Customer[]> {
    await delay(200);
    return mockState.customers;
  }

  async createCustomer(customer: Omit<Customer, 'id'>): Promise<Customer> {
    await delay(300);
    const newCustomer: Customer = { ...customer, id: generateId() };
    mockState.customers.push(newCustomer);
    return newCustomer;
  }

  private accountEntries: import('@/types').CustomerAccountEntry[] = [];
  private moveAccount(customerId: string, branchId: string, type: import('@/types').AccountEntryType, amount: number, extra: Partial<import('@/types').CustomerAccountEntry> = {}) {
    const customer = mockState.customers.find(c => c.id === customerId);
    if (!customer) throw new Error('El cliente no existe');
    customer.balance = (customer.balance ?? 0) + amount;
    const entry = { id: generateId(), customerId, branchId, branchName: BRANCHES.find(b => b.id === branchId)?.name ?? '', type, amount,
      balanceAfter: customer.balance, createdAt: new Date().toISOString(), createdByName: 'Modo de prueba', ...extra };
    this.accountEntries.unshift(entry);
    return entry;
  }
  async getCustomerAccount(customerId: string): Promise<import('@/types').CustomerAccount> {
    await delay(100);
    const customer = mockState.customers.find(c => c.id === customerId);
    if (!customer) throw new Error('El cliente no existe');
    return { customer: { ...customer, balance: customer.balance ?? 0 }, entries: this.accountEntries.filter(e => e.customerId === customerId) };
  }
  async setCustomerCredit(customerId: string, creditLimit: number | null): Promise<Customer> {
    await delay(100);
    const customer = mockState.customers.find(c => c.id === customerId);
    if (!customer) throw new Error('El cliente no existe');
    customer.creditLimit = creditLimit;
    return { ...customer };
  }
  async registerAccountPayment(customerId: string, input: { branchId: string; amount: number; method: Exclude<import('@/types').PaymentMethod, 'ACCOUNT'>; sessionId?: string; notes?: string }) {
    await delay(150);
    const customer = mockState.customers.find(c => c.id === customerId);
    if (!customer || (customer.balance ?? 0) < input.amount) throw new Error('El abono supera la deuda');
    const e = this.moveAccount(customerId, input.branchId, 'PAYMENT', -input.amount, { method: input.method, notes: input.notes });
    return { id: e.id, balanceAfter: e.balanceAfter };
  }
  async adjustCustomerAccount(customerId: string, input: { branchId: string; amount: number; notes: string }) {
    await delay(150);
    const e = this.moveAccount(customerId, input.branchId, 'ADJUSTMENT', input.amount, { notes: input.notes });
    return { id: e.id, balanceAfter: e.balanceAfter };
  }

  async searchCustomers(query: string): Promise<Customer[]> {
    await delay(200);
    const q = query.toLowerCase();
    return mockState.customers.filter(c =>
      c.name.toLowerCase().includes(q) || c.rut.toLowerCase().includes(q)
    );
  }

  // ============ Sales ============
  async createSale(
    branchId: string,
    sessionId: string,
    customerId: string | null,
    docType: DocumentType,
    lines: Omit<SalesLine, 'id' | 'salesDocumentId'>[],
    payments: Omit<Payment, 'id' | 'salesDocumentId' | 'cashSessionId' | 'createdAt'>[],
    discountReason?: string,
    _discountApprovalId?: string,
    _quoteId?: string,
    _options?: import('@/types').SaleOptions
  ): Promise<{ document: SalesDocument; dteRequest: DTERequest }> {
    await delay(500);
    const discountTotal = lines.reduce((acc, l) => acc + (l.discountAmount ?? 0), 0);
    if (discountTotal > 0 && !discountReason?.trim()) throw new Error('Indica el motivo del descuento');

    const session = mockState.cashSessions.find(s => s.id === sessionId);
    if (!session || session.status !== 'OPEN') {
      throw new Error('No hay sesión de caja abierta');
    }
    const total = lines.reduce(
          (acc, l) => acc + l.subtotal,
          0
        );

    const subtotal = Math.round(total / 1.19);   
    const tax = total - subtotal;  

    const document: SalesDocument = {
      id: generateId(),
      branchId,
      cashSessionId: sessionId,
      customerId: customerId || undefined,
      docType,
      status: 'PENDING_ISSUE',
      subtotal,
      tax,
      total,
      discountTotal,
      discountReason: discountTotal > 0 ? discountReason?.trim() : undefined,
      createdAt: new Date().toISOString(),
      createdBy: this.currentUserId || 'user-1',
    };
    mockState.salesDocuments.push(document);

    // Add lines
    for (const line of lines) {
      mockState.salesLines.push({
        ...line,
        id: generateId(),
        salesDocumentId: document.id,
      });

      // Update stock
      const stockItem = mockState.stock.find(s => s.branchId === branchId && s.variantId === line.variantId);
      if (stockItem) {
        stockItem.quantity -= line.quantity;
        stockItem.lastUpdated = new Date().toISOString();
      }
    }

    // Add payments
    let totalCashPayment = 0;
    for (const payment of payments) {
      mockState.payments.push({
        ...payment,
        id: generateId(),
        salesDocumentId: document.id,
        cashSessionId: sessionId,
        createdAt: new Date().toISOString(),
      });
      if (payment.method === 'CASH') {
        totalCashPayment += payment.amount;
      }
    }

    // Update session expected cash
    session.expectedCash += totalCashPayment;

    // Create inventory movement
    const movement: InventoryMovement = {
      id: generateId(),
      branchId,
      type: 'SALE',
      referenceId: document.id,
      referenceType: 'sales_document',
      createdAt: new Date().toISOString(),
      createdBy: this.currentUserId || 'user-1',
    };
    mockState.inventoryMovements.push(movement);

    // Create DTE request (simulated)
    const dteRequest: DTERequest = {
      id: generateId(),
      salesDocumentId: document.id,
      status: 'PENDING',
      providerName: 'MOCK_PROVIDER',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    mockState.dteRequests.push(dteRequest);

    // Simulate DTE emission after 2 seconds
    setTimeout(() => {
      const dte = mockState.dteRequests.find(d => d.id === dteRequest.id);
      const doc = mockState.salesDocuments.find(d => d.id === document.id);
      if (dte && doc) {
        dte.status = 'ACCEPTED';
        dte.folio = `${Date.now()}`;
        dte.providerExternalId = `EXT-${dte.folio}`;
        doc.status = 'ISSUED';
        doc.folio = dte.folio;
        dte.updatedAt = new Date().toISOString();
      }
    }, 500);

    return { document, dteRequest };
  }

  async getSales(branchId: string, sessionId?: string): Promise<SalesDocument[]> {
    await delay(200);
    let sales = mockState.salesDocuments.filter(d => d.branchId === branchId);
    if (sessionId) {
      sales = sales.filter(d => d.cashSessionId === sessionId);
    }
    return sales.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async getReceipt(saleId: string): Promise<import('@/types').Receipt> {
    const { document, lines, payments } = await this.getSaleDetail(saleId);
    const branch = BRANCHES.find(b => b.id === document.branchId);
    const customer = mockState.customers.find(c => c.id === document.customerId);
    return {
      company: { name: 'Comercial Demo SpA', rut: '76.123.456-7', address: branch?.address ?? '' },
      branch: { name: branch?.name ?? '', address: branch?.address ?? '' },
      registerName: '', cashierName: '',
      customer: customer ? { name: customer.name, rut: customer.rut } : null,
      document,
      lines: lines.map(l => {
        const v = mockState.variants.find(v => v.id === l.variantId);
        return { name: v?.name ?? l.variantId, sku: v?.sku ?? '', quantity: l.quantity, unitPrice: l.unitPrice, subtotal: l.subtotal, priceSource: l.priceSource };
      }),
      payments, cashPaid: payments.filter(p => p.method === 'CASH').reduce((n, p) => n + p.amount, 0),
    };
  }

  async getSaleDetail(saleId: string): Promise<{ document: SalesDocument; lines: SalesLine[]; payments: Payment[]; dte: DTERequest | null }> {
    await delay(200);
    const document = mockState.salesDocuments.find(d => d.id === saleId);
    if (!document) throw new Error('Venta no encontrada');

    return {
      document,
      lines: mockState.salesLines.filter(l => l.salesDocumentId === saleId),
      payments: mockState.payments.filter(p => p.salesDocumentId === saleId),
      dte: mockState.dteRequests.find(d => d.salesDocumentId === saleId) || null,
    };
  }

  async voidSaleInternal(saleId: string, reason: string): Promise<SalesDocument> {
    await delay(400);
    
    const doc = mockState.salesDocuments.find((d) => d.id === saleId);
    if (!doc) {
      throw new Error("Documento no encontrado");
    }

    // 2) Validar estado
    if (doc.status !== "ISSUED") {
      throw new Error("Solo se pueden anular documentos emitidos");
    }

    // 3) Cambiar estado a anulado interno
    const beforeStatus = doc.status;
    doc.status = "VOID_INTERNAL";

    // 4) Registrar en auditoría (opcional, pero útil)
    mockState.auditLogs.push({
      id: `audit-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      userId: mockState.users[0]?.id ?? "user-1",
      action: "VOID_SALE",
      entityType: "SalesDocument",
      entityId: doc.id,
      beforeData: { status: beforeStatus },
      afterData: { status: doc.status, reason },
      createdAt: new Date().toISOString(),
    });

    return doc;
  }

  async createCreditNote(
    originalSaleId: string,
    refType: RefType,
    lines: { variantId: string; quantity: number }[],
    refundMethod: PaymentMethod
  ): Promise<{ document: SalesDocument; dteRequest: DTERequest }> {
    await delay(500);

    const originalDoc = mockState.salesDocuments.find(d => d.id === originalSaleId);
    if (!originalDoc) throw new Error('Documento original no encontrado');
    if (originalDoc.status !== 'ISSUED') {
      throw new Error('Solo se puede crear NC para documentos emitidos');
    }

    const originalLines = mockState.salesLines.filter(l => l.salesDocumentId === originalSaleId);
    
    let subtotal = 0;
    const creditNoteLines: Omit<SalesLine, 'id' | 'salesDocumentId'>[] = [];

    for (const { variantId, quantity } of lines) {
      const origLine = originalLines.find(l => l.variantId === variantId);
      if (!origLine) continue;
      
      const lineSubtotal = origLine.unitPrice * quantity;
      subtotal += lineSubtotal;

      creditNoteLines.push({
        variantId,
        variantGroupId: origLine.variantGroupId,
        quantity,
        unitPrice: origLine.unitPrice,
        priceSource: origLine.priceSource,
        subtotal: lineSubtotal,
      });

      // Return stock
      const stockItem = mockState.stock.find(s => s.branchId === originalDoc.branchId && s.variantId === variantId);
      if (stockItem) {
        stockItem.quantity += quantity;
        stockItem.lastUpdated = new Date().toISOString();
      }
    }

    const tax = Math.round(subtotal * 0.19);
    const total = subtotal + tax;

    // Get current session for cash refund
    const session = mockState.cashSessions.find(s => s.cashRegisterId && s.status === 'OPEN');

    const creditNote: SalesDocument = {
      id: generateId(),
      branchId: originalDoc.branchId,
      cashSessionId: session?.id || originalDoc.cashSessionId,
      customerId: originalDoc.customerId,
      docType: 'CREDIT_NOTE',
      status: 'PENDING_ISSUE',
      subtotal,
      tax,
      total,
      createdAt: new Date().toISOString(),
      createdBy: this.currentUserId || 'user-1',
    };
    mockState.salesDocuments.push(creditNote);

    // Add lines
    for (const line of creditNoteLines) {
      mockState.salesLines.push({
        ...line,
        id: generateId(),
        salesDocumentId: creditNote.id,
      });
    }

    // Create refund movement if cash and session is open
    if (refundMethod === 'CASH' && session) {
      const movement: CashMovement = {
        id: generateId(),
        cashSessionId: session.id,
        type: 'OUT',
        concept: 'REFUND_CUSTOMER',
        amount: total,
        reason: `Devolución NC ref. ${originalDoc.folio}`,
        createdAt: new Date().toISOString(),
      };
      mockState.cashMovements.push(movement);
      session.expectedCash -= total;
    }

    // Create DTE request
    const dteRequest: DTERequest = {
      id: generateId(),
      salesDocumentId: creditNote.id,
      status: 'PENDING',
      providerName: 'MOCK_PROVIDER',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    mockState.dteRequests.push(dteRequest);

    // Simulate emission
    setTimeout(() => {
      const dte = mockState.dteRequests.find(d => d.id === dteRequest.id);
      const doc = mockState.salesDocuments.find(d => d.id === creditNote.id);
      if (dte && doc) {
        dte.status = 'ACCEPTED';
        dte.folio = `NC-${Date.now()}`;
        doc.status = 'ISSUED';
        doc.folio = dte.folio;
        dte.updatedAt = new Date().toISOString();
      }
    }, 2000);

    return { document: creditNote, dteRequest };
  }

  async retryDTE(dteRequestId: string): Promise<DTERequest> {
    await delay(500);
    
    const dte = mockState.dteRequests.find(d => d.id === dteRequestId);
    if (!dte) throw new Error('DTE no encontrado');

    dte.status = 'PENDING';
    dte.lastError = undefined;
    dte.updatedAt = new Date().toISOString();

    // Simulate retry
    setTimeout(() => {
      const dteRetry = mockState.dteRequests.find(d => d.id === dteRequestId);
      const doc = mockState.salesDocuments.find(d => d.id === dte.salesDocumentId);
      if (dteRetry && doc) {
        dteRetry.status = 'ACCEPTED';
        dteRetry.folio = `${Date.now()}`;
        doc.status = 'ISSUED';
        doc.folio = dteRetry.folio;
        dteRetry.updatedAt = new Date().toISOString();
      }
    }, 2000);

    return dte;
  }

  // ============ Suppliers & Purchases ============
  async getSuppliers(): Promise<Supplier[]> {
    await delay(200);
    return mockState.suppliers;
  }

  async createSupplier(supplier: Omit<Supplier, 'id'>): Promise<Supplier> {
    await delay(300);
    const newSupplier: Supplier = { ...supplier, id: generateId() };
    mockState.suppliers.push(newSupplier);
    return newSupplier;
  }

  async updateSupplier(id: string, supplier: Partial<Supplier>): Promise<Supplier> {
    await delay(300);
    const index = mockState.suppliers.findIndex(s => s.id === id);
    if (index === -1) throw new Error('Proveedor no encontrado');
    mockState.suppliers[index] = { ...mockState.suppliers[index], ...supplier };
    return mockState.suppliers[index];
  }

  async getPurchases(branchId: string): Promise<PurchaseInvoice[]> {
    await delay(200);
    return mockState.purchaseInvoices.filter(p => p.branchId === branchId);
  }

  async searchPurchases(branchId: string, f: import('@/types').PurchaseSearchFilters): Promise<import('@/types').PurchaseSearchResult> {
    await delay(200);
    const q = f.query?.trim().toLowerCase() ?? '';
    const items = mockState.purchaseInvoices.filter(p => {
      const s = mockState.suppliers.find(s => s.id === p.supplierId);
      const day = p.invoiceDate.slice(0, 10);
      return p.branchId === branchId && (!f.supplierId || p.supplierId === f.supplierId) && (!f.status || p.status === f.status) &&
        (!f.from || day >= f.from) && (!f.to || day <= f.to) &&
        `${p.invoiceNumber} ${s?.name ?? ''} ${s?.rut ?? ''}`.toLowerCase().includes(q);
    }).sort((a, b) => f.sort === 'amount' ? b.total - a.total : b.invoiceDate.localeCompare(a.invoiceDate));
    const offset = f.offset ?? 0, limit = f.limit ?? 25;
    return { items: items.slice(offset, offset + limit), total: items.length,
      totalAmount: items.reduce((sum, i) => sum + i.total, 0), supplierCount: new Set(items.map(i => i.supplierId)).size };
  }

  async getPayables(_filters: { branchId?: string; status?: 'pending' | 'overdue' | 'all'; supplierId?: string }): Promise<import('@/types').Payable[]> { await delay(100); return []; }
  async getSupplierPayments(_id: string): Promise<import('@/types').SupplierPayment[]> { await delay(100); return []; }
  async paySupplier(_id: string, _input: { amount: number }): Promise<{ id: string; paidAmount: number; pending: number }> { throw new Error('No disponible en el modo de prueba'); }
  async setPurchaseDueDate(id: string, dueDate: string | null) { await delay(100); return { id, dueDate: dueDate ?? undefined }; }
  async getSupplierCredits(_filters?: { branchId?: string; supplierId?: string }): Promise<import('@/types').SupplierCredit[]> { await delay(100); return []; }
  async paySupplierWithCredit(_purchaseInvoiceId: string, _amount?: number): Promise<import('@/types').SupplierCreditPaymentResult> { throw new Error('No disponible en el modo de prueba'); }
  async getSalesPatterns(filters: { branchId?: string; from: string; to: string }): Promise<import('@/types').SalesPatterns> {
    await delay(80);
    return { from: filters.from, to: filters.to, totals: { tickets: 0, sales: 0, average: 0 }, heatmap: [],
      byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, tickets: 0, sales: 0 })), byWeekday: Array.from({ length: 7 }, (_, i) => ({ dow: i + 1, tickets: 0, sales: 0 })), cashiers: [] };
  }
  async getVatReport(month: string): Promise<import('@/types').VatReport> {
    await delay(60);
    const t = { count: 0, net: 0, tax: 0, total: 0 };
    return { month, branches: [], sales: { boletas: t, facturas: t, creditNotes: t }, purchases: t, netSales: 0, debit: 0, credit: 0, result: 0, byBranch: [], history: [] };
  }
  async getDaySummary(branchId: string, date: string): Promise<import('@/types').DaySummary> {
    await delay(60);
    const zero = { CASH: 0, CARD: 0, TRANSFER: 0, CHECK: 0, OTHER: 0, ACCOUNT: 0 };
    return {
      branchId, branchName: 'Demo', date, generatedAt: new Date().toISOString(),
      sales: { tickets: 0, gross: 0, refunds: 0, net: 0, average: 0, netWithoutTax: 0, tax: 0, discounts: 0, promoDiscounts: 0, manualDiscounts: 0, voidedCount: 0, voidedTotal: 0, byDocType: { BOLETA: 0, FACTURA: 0, CREDIT_NOTE: 0 } },
      profit: { units: 0, netRevenue: 0, cost: 0, profit: 0, marginPct: null, netRevenueWithoutCost: 0, costEstimated: false },
      payments: zero, categories: [], products: [], cashiers: [], sessions: [],
      movements: { in: 0, out: 0, items: [] }, expenses: { total: 0, items: [] }, account: { charged: 0, paid: 0 }, purchases: { count: 0, total: 0 },
    };
  }
  async searchWarranties(_q: string): Promise<import('@/types').WarrantySaleLine[]> { await delay(60); return []; }
  async getWarrantyClaims(_filters: { branchId?: string; status?: 'open' | 'closed' | 'all'; search?: string }): Promise<import('@/types').WarrantyClaim[]> { await delay(60); return []; }
  async getWarrantyClaim(_id: string): Promise<import('@/types').WarrantyClaim> { throw new Error('Garantías no disponibles en modo demo'); }
  async createWarrantyClaim(_input: import('@/types').WarrantyClaimInput): Promise<import('@/types').WarrantyClaim> { throw new Error('Garantías no disponibles en modo demo'); }
  async updateWarrantyClaimStatus(_id: string, _input: { status: import('@/types').WarrantyClaimStatus }): Promise<import('@/types').WarrantyClaim> { throw new Error('Garantías no disponibles en modo demo'); }
  async getDeadStock(branchId: string, days: number): Promise<import('@/types').DeadStockReport> {
    await delay(80);
    return { branchId, days, generatedAt: new Date().toISOString(), totals: { items: 0, units: 0, costValue: 0, priceValue: 0, withoutCost: 0 }, items: [] };
  }
  async getBackup(range: { from: string; to: string }): Promise<import('@/types').BackupData> {
    await delay(80);
    return { company: 'Demo', from: range.from, to: range.to, generatedAt: new Date().toISOString(), branches: [], sheets: [
      { name: 'Productos', columns: [{ header: 'SKU', kind: 'text' }, { header: 'Producto', kind: 'text' }], rows: [] },
    ] };
  }
  async getActivePromotions(_branchId: string): Promise<import('@/types').ActivePromotion[]> { await delay(50); return []; }
  async getPromotions(): Promise<import('@/types').Promotion[]> { await delay(50); return []; }
  async createPromotion(_input: import('@/types').PromotionInput): Promise<{ id: string }> { throw new Error('No disponible en el modo de prueba'); }
  async updatePromotion(_id: string, _input: import('@/types').PromotionInput): Promise<{ id: string }> { throw new Error('No disponible en el modo de prueba'); }
  async setPromotionActive(_id: string, _isActive: boolean): Promise<{ id: string; isActive: boolean }> { throw new Error('No disponible en el modo de prueba'); }
  async deletePromotion(_id: string): Promise<{ id: string }> { throw new Error('No disponible en el modo de prueba'); }
  async getQuotes(_filters: { branchId?: string; status?: import('@/types').QuoteListStatus; search?: string }): Promise<import('@/types').QuoteSummary[]> { await delay(100); return []; }
  async getQuote(_id: string): Promise<import('@/types').Quote> { throw new Error('No disponible en el modo de prueba'); }
  async createQuote(_input: import('@/types').QuoteInput): Promise<{ id: string; number: number; total: number }> { throw new Error('No disponible en el modo de prueba'); }
  async updateQuote(_id: string, _input: import('@/types').QuoteInput): Promise<{ id: string; number: number; total: number }> { throw new Error('No disponible en el modo de prueba'); }
  async cancelQuote(_id: string): Promise<{ id: string }> { throw new Error('No disponible en el modo de prueba'); }
  async getStockLots(_filters: { branchId?: string; status?: import('@/types').StockLotStatus; days?: number }): Promise<import('@/types').StockLot[]> { await delay(100); return []; }
  async createStockLot(_input: { branchId: string; variantId: string; expiryDate: string; quantity: number; notes?: string }): Promise<{ id: string }> { throw new Error('No disponible en el modo de prueba'); }
  async writeOffStockLot(_id: string, _input: { quantity: number; notes?: string }): Promise<{ id: string; quantity: number; stock: number; closed: boolean }> { throw new Error('No disponible en el modo de prueba'); }
  async updateStockLot(_id: string, _patch: { quantity?: number; expiryDate?: string; notes?: string | null }): Promise<{ id: string; quantity: number; expiryDate: string; closed: boolean }> { throw new Error('No disponible en el modo de prueba'); }
  async closeStockLot(_id: string): Promise<{ id: string }> { throw new Error('No disponible en el modo de prueba'); }
  async getSupplierReturns(filters: { branchId?: string; supplierId?: string; from: string; to: string }): Promise<import('@/types').SupplierReturnList> {
    await delay(100);
    return { from: filters.from, to: filters.to, totals: { count: 0, subtotal: 0, tax: 0, total: 0, applied: 0, creditUsed: 0, creditBalance: 0 }, items: [] };
  }
  async getSupplierReturn(_id: string): Promise<import('@/types').SupplierReturn> { throw new Error('No disponible en el modo de prueba'); }
  async getSupplierReturnable(_purchaseInvoiceId: string): Promise<import('@/types').SupplierReturnable> { throw new Error('No disponible en el modo de prueba'); }
  async createSupplierReturn(_input: import('@/types').SupplierReturnInput): Promise<import('@/types').SupplierReturn> { throw new Error('No disponible en el modo de prueba'); }
  async voidSupplierReturn(_id: string): Promise<import('@/types').SupplierReturn> { throw new Error('No disponible en el modo de prueba'); }
  async getStockHistory(filters: { branchId: string; variantId: string; from: string; to: string }): Promise<import('@/types').StockHistory> {
    await delay(100);
    const v = getAllVariantsWithProducts().find((x) => x.id === filters.variantId);
    const stock = mockState.stock.find((s) => s.branchId === filters.branchId && s.variantId === filters.variantId)?.quantity ?? 0;
    return {
      branchId: filters.branchId, branchName: '', variantId: filters.variantId, productName: v?.name ?? '', sku: v?.sku ?? '',
      currentStock: stock, from: filters.from, to: filters.to, opening: stock, closing: stock,
      totals: { in: 0, out: 0, count: 0, gaps: 0 }, byType: [], entries: [], truncated: false,
    };
  }
  async getStockLosses(filters: { branchId?: string; from: string; to: string; reason?: import('@/types').StockLossReason }): Promise<import('@/types').StockLossReport> {
    await delay(100);
    return { from: filters.from, to: filters.to, totals: { count: 0, units: 0, value: 0, withoutCost: 0 }, byReason: [], byProduct: [], items: [] };
  }
  async registerStockLoss(_input: { branchId: string; reason: import('@/types').StockLossReason; notes?: string; lines: { variantId: string; quantity: number }[] }): Promise<{ movementId: string; count: number }> { throw new Error('No disponible en el modo de prueba'); }
  async voidStockLoss(_id: string): Promise<{ id: string; stock: number }> { throw new Error('No disponible en el modo de prueba'); }
  async getExpenses(_filters: { branchId?: string; from: string; to: string }): Promise<import('@/types').Expense[]> { await delay(100); return []; }
  async createExpense(_input: import('@/types').ExpenseInput): Promise<{ id: string }> { throw new Error('No disponible en el modo de prueba'); }
  async deleteExpense(_id: string): Promise<{ id: string }> { throw new Error('No disponible en el modo de prueba'); }
  async getMonthlyResults(filters: { branchId?: string; month: string }): Promise<import('@/types').MonthlyResults> {
    await delay(100);
    const [y, m] = filters.month.split('-').map(Number) as [number, number];
    const months = Array.from({ length: 6 }, (_, i) => ({
      month: new Date(Date.UTC(y, m - 6 + i, 1)).toISOString().slice(0, 7),
      netRevenue: 0, cost: 0, grossProfit: 0, netRevenueWithoutCost: 0, expenses: 0, cashExpenses: 0, losses: 0, result: 0,
    }));
    return { ...months[5]!, today: new Date().toISOString().slice(0, 10), byCategory: [], months };
  }
  async createPurchase(
    branchId: string,
    supplierId: string,
    invoiceNumber: string,
    invoiceDate: string,
    notes: string,
    lines: { variantId: string; quantity: number; unitCost: number; expiryDate?: string }[]
  ): Promise<PurchaseInvoice> {
    await delay(400);

    const subtotal = lines.reduce((sum, l) => sum + l.quantity * l.unitCost, 0);
    const tax = Math.round(subtotal * 0.19);
    const total = subtotal + tax;

    const now = new Date().toISOString();

    const invoice: PurchaseInvoice = {
      id: generateId(),
      branchId,
      supplierId,
      invoiceNumber,

      // ✅ NUEVO
      invoiceDate: invoiceDate || now.slice(0, 10),
      notes: notes?.trim() || "",

      subtotal,
      tax,
      total,

      // ✅ NUEVO
      status: "DRAFT",
      siiTrackId: null,
      lastError: null,
      updatedAt: now,

      createdAt: now,
      createdBy: this.currentUserId || "user-1",
    };

    mockState.purchaseInvoices.push(invoice);

    // Add lines and update stock
    for (const line of lines) {
      mockState.purchaseLines.push({
        id: generateId(),
        purchaseInvoiceId: invoice.id,
        variantId: line.variantId,
        quantity: line.quantity,
        unitCost: line.unitCost,
        subtotal: line.quantity * line.unitCost,
      });

      const stockItem = mockState.stock.find(
        s => s.branchId === branchId && s.variantId === line.variantId
      );
      if (stockItem) {
        stockItem.quantity += line.quantity;
        stockItem.lastUpdated = now;
      } else {
        mockState.stock.push({
          branchId,
          variantId: line.variantId,
          quantity: line.quantity,
          lastUpdated: now,
        });
      }

      // actualizar lastPurchaseCost
      const variant = mockState.variants.find(v => v.id === line.variantId);
      if (variant) {
        (variant as Variant).lastPurchaseCost = line.unitCost;
        (variant as Variant).lastPurchaseDate = now;
      }
    }

    // Inventory movement
    const movement: InventoryMovement = {
      id: generateId(),
      branchId,
      type: "PURCHASE",
      referenceId: invoice.id,
      referenceType: "purchase_invoice",
      createdAt: now,
      createdBy: this.currentUserId || "user-1",
    };
    mockState.inventoryMovements.push(movement);

    return invoice;
  }


  async getPurchaseLines(
    purchaseInvoiceId: string
  ): Promise<PurchaseLine[]> {
    await delay(200);
    return mockState.purchaseLines.filter(
      (l) => l.purchaseInvoiceId === purchaseInvoiceId
    );
  }

  async updatePurchaseInvoice(id: string, patch: Partial<PurchaseInvoice>) {
    await delay(300);

    const inv = mockState.purchaseInvoices.find((x: PurchaseInvoice) => x.id === id);
    if (!inv) throw new Error("Factura no encontrada");

    if (inv.status !== "DRAFT") {
      throw new Error("Esta factura ya fue enviada al SII y no se puede editar.");
    }

    Object.assign(inv, patch, { updatedAt: new Date().toISOString() });
    return inv;
  }

  async sendPurchaseInvoiceToSII(id: string) {
    await delay(600);

    const inv = mockState.purchaseInvoices.find((x: PurchaseInvoice) => x.id === id);
    if (!inv) throw new Error("Factura no encontrada");

    if (inv.status !== "DRAFT") return inv;

    inv.status = "SII_SENT";
    inv.siiTrackId = `trk-${Date.now()}`;
    inv.updatedAt = new Date().toISOString();
    return inv;
  }


  // ============ Employees ============
  async getEmployees(branchId: string): Promise<Employee[]> {
    await delay(200);
    return mockState.employees.filter(e => e.branchId === branchId);
  }

  async createEmployee(employee: Omit<Employee, 'id'>): Promise<Employee> {
    await delay(300);
    const newEmployee: Employee = { ...employee, id: generateId() };
    mockState.employees.push(newEmployee);
    return newEmployee;
  }

  async updateEmployee(id: string, employee: Partial<Employee>): Promise<Employee> {
    await delay(300);
    const index = mockState.employees.findIndex(e => e.id === id);
    if (index === -1) throw new Error('Empleado no encontrado');
    mockState.employees[index] = { ...mockState.employees[index], ...employee };
    return mockState.employees[index];
  }

  async getEmployeeAdvances(employeeId: string): Promise<EmployeeAdvance[]> {
    await delay(200);
    return mockState.employeeAdvances.filter(a => a.employeeId === employeeId);
  }

  // Personal (asistencia, anticipos fuera de caja y pre-liquidación): solo con el servidor.
  async getEmployeeAbsences(): Promise<EmployeeAbsence[]> { return []; }
  async createEmployeeAbsence(): Promise<EmployeeAbsence> { throw new Error('No disponible en el modo de prueba'); }
  async updateEmployeeAbsence(): Promise<EmployeeAbsence> { throw new Error('No disponible en el modo de prueba'); }
  async deleteEmployeeAbsence(): Promise<void> { throw new Error('No disponible en el modo de prueba'); }
  async listEmployeeAdvances(filters: { branchId: string; month: string }): Promise<EmployeeAdvance[]> {
    const ids = new Set(mockState.employees.filter(e => e.branchId === filters.branchId).map(e => e.id));
    return mockState.employeeAdvances.filter(a => ids.has(a.employeeId) && a.paidAt.startsWith(filters.month));
  }
  async createEmployeeAdvance(): Promise<EmployeeAdvance> { throw new Error('No disponible en el modo de prueba'); }
  async getEmployeeAdvanceReceipt(): Promise<EmployeeAdvanceReceipt> { throw new Error('No disponible en el modo de prueba'); }
  async voidEmployeeAdvance(): Promise<EmployeeAdvance> { throw new Error('No disponible en el modo de prueba'); }
  async getPayroll(): Promise<PayrollMonth> { throw new Error('No disponible en el modo de prueba'); }
  async createPayrollItem(): Promise<PayrollItem> { throw new Error('No disponible en el modo de prueba'); }
  async deletePayrollItem(): Promise<void> { throw new Error('No disponible en el modo de prueba'); }

  // ============ Users ============
  async getUsers(): Promise<User[]> {
    await delay(200);
    return mockState.users.map(({ password, ...user }) => user);
  }

  async createUser(user: Omit<User, 'id'> & { password: string }): Promise<User> {
    await delay(300);
    const newUser = { ...user, id: generateId() };
    mockState.users.push(newUser);
    const { password, ...userWithoutPassword } = newUser;
    return userWithoutPassword;
  }

  async updateUser(id: string, user: Partial<User>): Promise<User> {
    await delay(300);
    const index = mockState.users.findIndex(u => u.id === id);
    if (index === -1) throw new Error('Usuario no encontrado');
    mockState.users[index] = { ...mockState.users[index], ...user };
    const { password, ...userWithoutPassword } = mockState.users[index];
    return userWithoutPassword;
  }

  async resetUserPassword(userId: string, newPassword: string): Promise<void> {
    await delay(300);
    const user = mockState.users.find(u => u.id === userId);
    if (!user) throw new Error('Usuario no encontrado');
    if (newPassword.length < 10) throw new Error('La contraseña debe tener al menos 10 caracteres');
    user.password = newPassword;
  }

  // ============ Reports ============
  async getDailySalesReport(branchId: string, date: string): Promise<DailySalesReport> {
    const report = await this.getSalesReport(branchId, { from: date, to: date });
    const byDocType: Record<DocumentType, number> = { BOLETA: 0, FACTURA: 0, CREDIT_NOTE: 0 };
    for (const d of report.documents) if (d.status === 'ISSUED') byDocType[d.docType] += (d.docType === 'CREDIT_NOTE' ? -1 : 1) * d.total;
    return { date, branchId, totalSales: report.netSales, totalTransactions: report.transactions, byDocType, byPaymentMethod: report.byPaymentMethod };
  }

  // ============ Audit ============
  async getAuditLogs(entityType?: string, entityId?: string, filters: import('@/types').AuditFilters = {}): Promise<AuditLog[]> {
    await delay(200);
    let logs = mockState.auditLogs;
    if (entityType) logs = logs.filter(l => l.entityType === entityType);
    if (entityId) logs = logs.filter(l => l.entityId === entityId);
    return [...logs].filter(l => (!filters.action || l.action === filters.action) &&
      (!filters.userId || l.userId === filters.userId) && (!filters.from || l.createdAt >= filters.from) &&
      (!filters.to || l.createdAt <= filters.to)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(filters.offset ?? 0, (filters.offset ?? 0) + 100);
  }
}

// Export singleton instance
export const mockApiClient = new MockApiClient();
