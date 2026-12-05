import type {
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
  EmployeeAdvanceInput,
  EmployeeAdvanceReceipt,
  EmployeeAbsence,
  EmployeeAbsenceInput,
  PayrollItem,
  PayrollMonth,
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

// ============ API Client Interface ============

export interface ApiClient {
  // Auth
  login(credentials: LoginCredentials): Promise<LoginResponse>;
  logout(): Promise<void>;
  /** Token nuevo (rol y sucursales actuales) para no cortar la sesión mientras se usa. */
  refreshToken(): Promise<LoginResponse>;
  /** Cambia la contraseña propia. Cierra las demás sesiones y devuelve un token nuevo. */
  changePassword(currentPassword: string, newPassword: string): Promise<{ token: string }>;
  
  // Branches & Cash Registers
  getBranches(): Promise<Branch[]>;
  getCashRegisters(branchId: string): Promise<CashRegister[]>;

  // Empresa, sucursales y cajas (solo ADMIN)
  getCompany(): Promise<import('@/types').Company>;
  updateCompany(patch: Partial<Omit<import('@/types').Company, 'id'>>): Promise<import('@/types').Company>;
  listAllBranches(): Promise<import('@/types').BranchWithRegisters[]>;
  createBranch(input: { name: string; address: string; comuna?: string | null; city?: string | null; siiCode?: string | null }): Promise<import('@/types').BranchWithRegisters>;
  updateBranch(id: string, patch: Partial<{ name: string; address: string; comuna: string | null; city: string | null; siiCode: string | null; isActive: boolean; priceListId: string | null }>): Promise<import('@/types').BranchWithRegisters>;
  createCashRegister(branchId: string, input: { name: string; code: string }): Promise<CashRegister>;
  updateCashRegister(id: string, patch: Partial<{ name: string; code: string; isActive: boolean }>): Promise<CashRegister>;
  
  // Cash Sessions
  /** `count`: conteo de billetes y monedas (opcional); tiene que sumar el monto. */
  openCashSession(cashRegisterId: string, initialFund: number, count?: import('@/types').CashCount): Promise<CashSession>;
  /** `cardDeclared`: total del cierre de la máquina de tarjetas (opcional), para la cuadratura. */
  closeCashSession(sessionId: string, declaredCash: number, notes?: string, count?: import('@/types').CashCount, cardDeclared?: number): Promise<CashSession>;
  /** Cierres de caja entre dos días (ADMIN/MANAGER); sin branchId, de todas las sucursales del usuario. */
  getClosedCashSessions(filters: { branchId?: string; from: string; to: string }): Promise<import('@/types').OpenCashSession[]>;
  getCurrentSession(cashRegisterId: string): Promise<CashSession | null>;
  /** Cajas abiertas de la sucursal, con quién las abrió. */
  getOpenSessions(branchId: string): Promise<import('@/types').OpenCashSession[]>;
  getSessionSummary(sessionId: string): Promise<CashSessionSummary>;
  
  // Cash Movements
  createCashMovement(
    sessionId: string,
    type: CashMovementType,
    concept: CashMovementConcept,
    amount: number,
    reason: string,
    employeeId?: string
  ): Promise<CashMovement>;
  getSessionMovements(sessionId: string): Promise<CashMovement[]>;
  
  // Catalog
  getProducts(): Promise<Product[]>;
  createProduct(product: Omit<Product, 'id'>): Promise<Product>;
  updateProduct(id: string, product: Partial<Product>): Promise<Product>;
  deleteProduct(id: string): Promise<void>;
  createQuickProduct(payload: QuickProductPayload): Promise<VariantWithProduct>;
  
  getVariantGroups(): Promise<VariantGroup[]>;
  createVariantGroup(group: Omit<VariantGroup, 'id'>): Promise<VariantGroup>;
  updateVariantGroup(id: string, group: Partial<VariantGroup>): Promise<VariantGroup>;
  deleteVariantGroup(id: string): Promise<void>;
  
  /** Con `assortment`, solo el surtido del local: con precio en su lista o con stock ahí. */
  getVariants(branchId?: string, options?: { assortment?: boolean }): Promise<VariantWithProduct[]>;
  createVariant(variant: Omit<Variant, 'id'>): Promise<Variant>;
  updateVariant(id: string, variant: Partial<Variant>): Promise<Variant>;
  deleteVariant(id: string): Promise<void>;
  searchVariants(query: string): Promise<VariantWithProduct[]>;
  

  // Product categories
  getProductCategories(): Promise<ProductCategory[]>;
  createProductCategory(category: Omit<ProductCategory, 'id'>): Promise<ProductCategory>;
  updateProductCategory(id: string, category: Partial<ProductCategory>): Promise<ProductCategory>;
  deleteProductCategory(id: string): Promise<void>;

  // Pricing
  getPriceLists(): Promise<import('@/types').PriceList[]>;
  /** Carga masiva desde planilla: crea o actualiza por SKU/código de barras (ADMIN/MANAGER). */
  importCatalog(input: import('@/types').CatalogImportInput): Promise<import('@/types').CatalogImportResult>;
  getVariantPrices(): Promise<VariantPrice[]>;
  /** Cambia muchos precios de una lista a la vez (solo los que ya tienen precio). `from` es el precio que se vio: si cambió entretanto, se salta. */
  bulkSetVariantPrices(priceListId: string, changes: { variantId: string; from: number; price: number }[]): Promise<{ updated: number; skipped: string[] }>;
  /** Último proveedor al que se le compró cada producto (en las sucursales del usuario). */
  getLastSuppliers(): Promise<{ variantId: string; supplierId: string; supplierName: string }[]>;
  setVariantPrice(variantId: string, priceListId: string, price: number): Promise<VariantPrice>;
  /** Quita el precio: el producto deja de verse y venderse en los locales con esa lista. */
  removeVariantPrice(variantId: string, priceListId: string): Promise<void>;
  /** Nueva lista de venta (solo ADMIN); `copyFromId` copia los precios de otra lista. */
  createPriceList(input: { name: string; copyFromId?: string }): Promise<import('@/types').PriceList>;
  renamePriceList(id: string, name: string): Promise<import('@/types').PriceList>;
  
  getWholesaleTiers(): Promise<WholesaleTier[]>;
  createWholesaleTier(tier: Omit<WholesaleTier, 'id'>): Promise<WholesaleTier>;
  updateWholesaleTier(id: string, tier: Partial<WholesaleTier>): Promise<WholesaleTier>;
  deleteWholesaleTier(id: string): Promise<void>;
  
  // Stock
  getStock(branchId: string): Promise<Stock[]>;

  // Traslados entre sucursales (ADMIN/MANAGER)
  getTransferDestinations(): Promise<{ id: string; name: string }[]>;
  getStockTransfers(branchId: string, status?: import('@/types').StockTransferStatus): Promise<import('@/types').StockTransfer[]>;
  createStockTransfer(input: { fromBranchId: string; toBranchId: string; notes?: string; lines: { variantId: string; quantity: number }[] }): Promise<import('@/types').StockTransfer>;
  /** Sin `lines` se recibe todo lo enviado; con `lines` se registran faltantes. */
  receiveStockTransfer(id: string, lines?: { lineId: string; receivedQuantity: number }[]): Promise<import('@/types').StockTransfer>;
  cancelStockTransfer(id: string): Promise<import('@/types').StockTransfer>;

  // Toma de inventario (ADMIN/MANAGER)
  getStockCounts(branchId: string): Promise<import('@/types').StockCountSummary[]>;
  createStockCount(branchId: string, notes?: string): Promise<import('@/types').StockCount>;
  getStockCount(id: string): Promise<import('@/types').StockCount>;
  /** `add` suma (cada escaneo +1); `set` fija la cantidad contada. */
  setStockCountLine(id: string, variantId: string, quantity: number, mode: 'add' | 'set'): Promise<import('@/types').StockCount>;
  removeStockCountLine(id: string, variantId: string): Promise<import('@/types').StockCount>;
  applyStockCount(id: string): Promise<import('@/types').StockCount>;
  cancelStockCount(id: string): Promise<import('@/types').StockCount>;
  /** Fija el stock mínimo de una variante en la sucursal (null lo quita). Solo ADMIN/MANAGER. */
  setMinStock(branchId: string, variantId: string, minQuantity: number | null): Promise<Stock>;
  getInventoryMovements(branchId: string): Promise<InventoryMovement[]>;
  getInventoryLines(movementId: string): Promise<InventoryLine[]>;
  createAdjustment(branchId: string, variantId: string, quantity: number, notes: string): Promise<InventoryMovement>;
  getStockByVariant(variantId: string): Promise<{branchId: string;branchName: string;quantity: number;}[]>;



  // Customers
  getCustomers(): Promise<Customer[]>;
  createCustomer(customer: Omit<Customer, 'id'>): Promise<Customer>;
  updateCustomer(id: string, customer: Partial<Customer>): Promise<Customer>;
  searchCustomers(query: string): Promise<Customer[]>;
  /** Fiado: cuenta corriente del cliente con sus movimientos. */
  getCustomerAccount(customerId: string): Promise<import('@/types').CustomerAccount>;
  /** Cupo de fiado (null = sin fiado). ADMIN/MANAGER. */
  setCustomerCredit(customerId: string, creditLimit: number | null): Promise<Customer>;
  /** Abono a la deuda. En efectivo exige la caja abierta de quien lo recibe (entra a la caja). */
  registerAccountPayment(customerId: string, input: { branchId: string; amount: number; method: Exclude<import('@/types').PaymentMethod, 'ACCOUNT'>; sessionId?: string; notes?: string }): Promise<{ id: string; balanceAfter: number }>;
  /** Ajuste manual (p. ej. saldo inicial de la libreta); positivo sube la deuda. ADMIN/MANAGER. */
  adjustCustomerAccount(customerId: string, input: { branchId: string; amount: number; notes: string }): Promise<{ id: string; balanceAfter: number }>;
  
  // Sales
  createSale(
    branchId: string,
    sessionId: string,
    customerId: string | null,
    docType: DocumentType,
    lines: Omit<SalesLine, 'id' | 'salesDocumentId'>[],
    payments: Omit<Payment, 'id' | 'salesDocumentId' | 'cashSessionId' | 'createdAt'>[],
    /** Obligatorio si alguna línea lleva descuento. */
    discountReason?: string,
    /** Autorización de encargado cuando el cajero supera su tope de descuento. */
    discountApprovalId?: string,
    /** Cotización que se vende: queda vendida con esta venta. */
    quoteId?: string,
    /** Clave de la caja (un reintento no duplica la venta) y hora si se vendió sin conexión. */
    options?: import('@/types').SaleOptions
  ): Promise<{ document: SalesDocument; dteRequest: DTERequest }>;
  /** Tope de descuento de cajeros y otros ajustes del POS. */
  getPosSettings(): Promise<import('@/types').PosSettings>;
  /** Encargados y admins del local que pueden autorizar descuentos (solo cajeros). */
  getDiscountApprovers(branchId: string): Promise<import('@/types').DiscountApprover[]>;
  /** El encargado escribe su contraseña en la caja; no abre sesión, solo autoriza esta venta. */
  requestDiscountApproval(input: { branchId: string; approverId: string; password: string; maxExcess: number; reason: string }): Promise<import('@/types').DiscountApproval>;
  
  getSales(branchId: string, sessionId?: string): Promise<SalesDocument[]>;
  /** Datos para imprimir o compartir el comprobante de una venta. */
  getReceipt(saleId: string): Promise<import('@/types').Receipt>;
  getSaleDetail(saleId: string): Promise<{ document: SalesDocument; lines: SalesLine[]; payments: Payment[]; dte: DTERequest | null }>;
  
  voidSaleInternal(saleId: string, reason: string): Promise<SalesDocument>;
  createCreditNote(
    originalSaleId: string,
    refType: RefType,
    lines: { variantId: string; quantity: number }[],
    refundMethod: PaymentMethod
  ): Promise<{ document: SalesDocument; dteRequest: DTERequest }>;
  
  retryDTE(dteRequestId: string): Promise<DTERequest>;
  
  // Suppliers & Purchases
  getSuppliers(): Promise<Supplier[]>;
  createSupplier(supplier: Omit<Supplier, 'id'>): Promise<Supplier>;
  updateSupplier(id: string, supplier: Partial<Supplier>): Promise<Supplier>;
  
  getPurchases(branchId: string): Promise<PurchaseInvoice[]>;
  /** Búsqueda paginada en el servidor (listado de facturas). */
  searchPurchases(branchId: string, filters: import('@/types').PurchaseSearchFilters): Promise<import('@/types').PurchaseSearchResult>;
  createPurchase(
    branchId: string,
    supplierId: string,
    invoiceNumber: string,
    invoiceDate: string,
    notes: string,
    lines: { variantId: string; quantity: number; unitCost: number; expiryDate?: string }[],
    /** Contado (por defecto) o crédito con vencimiento. */
    payment?: { paid?: boolean; dueDate?: string | null; method?: import('@/types').SupplierPaymentMethod }
  ): Promise<PurchaseInvoice>;
  /** Cuentas por pagar: facturas con saldo (pending), solo vencidas (overdue) o todas. */
  getPayables(filters: { branchId?: string; status?: 'pending' | 'overdue' | 'all'; supplierId?: string }): Promise<import('@/types').Payable[]>;
  getSupplierPayments(purchaseInvoiceId: string): Promise<import('@/types').SupplierPayment[]>;
  /** Pago total o parcial; en efectivo con `sessionId` sale de la caja propia abierta. */
  paySupplier(purchaseInvoiceId: string, input: { amount: number; method: import('@/types').SupplierPaymentMethod; paidAt?: string; notes?: string; sessionId?: string }): Promise<{ id: string; paidAmount: number; pending: number }>;
  setPurchaseDueDate(purchaseInvoiceId: string, dueDate: string | null): Promise<{ id: string; dueDate?: string }>;
  /** Saldo a favor por proveedor (devoluciones), en las sucursales del usuario o en una. ADMIN/MANAGER. */
  getSupplierCredits(filters?: { branchId?: string; supplierId?: string }): Promise<import('@/types').SupplierCredit[]>;
  /** Paga la factura con el saldo a favor del mismo proveedor; sin monto, todo lo que alcance. ADMIN/MANAGER. */
  paySupplierWithCredit(purchaseInvoiceId: string, amount?: number): Promise<import('@/types').SupplierCreditPaymentResult>;

  /** Ventas por hora y día de la semana, y desempeño por cajero/a (ADMIN/MANAGER). */
  getSalesPatterns(filters: { branchId?: string; from: string; to: string }): Promise<import('@/types').SalesPatterns>;
  /** IVA estimado de un mes (solo ADMIN, sus locales): débito de ventas − crédito de compras. */
  getVatReport(month: string): Promise<import('@/types').VatReport>;
  /** Resumen de un día de un local (ADMIN/MANAGER): ventas, pagos, ganancia, cajas, movimientos y gastos. */
  getDaySummary(branchId: string, date: string): Promise<import('@/types').DaySummary>;
  /** Lo vendido por folio, RUT o nombre del cliente, con su garantía (locales del usuario). */
  searchWarranties(q: string): Promise<import('@/types').WarrantySaleLine[]>;
  getWarrantyClaims(filters: { branchId?: string; status?: 'open' | 'closed' | 'all'; search?: string }): Promise<import('@/types').WarrantyClaim[]>;
  getWarrantyClaim(id: string): Promise<import('@/types').WarrantyClaim>;
  createWarrantyClaim(input: import('@/types').WarrantyClaimInput): Promise<import('@/types').WarrantyClaim>;
  updateWarrantyClaimStatus(id: string, input: { status: import('@/types').WarrantyClaimStatus; note?: string; resolution?: import('@/types').WarrantyResolution; resolutionNotes?: string }): Promise<import('@/types').WarrantyClaim>;
  /** Productos con stock que no se venden hace `days` días en el local (ADMIN/MANAGER). */
  getDeadStock(branchId: string, days: number): Promise<import('@/types').DeadStockReport>;
  /** Respaldo para Excel (solo ADMIN): maestros completos y movimientos del rango, de sus locales. */
  getBackup(range: { from: string; to: string }): Promise<import('@/types').BackupData>;

  // Promociones
  /** Las vigentes hoy en el local (para la caja). */
  getActivePromotions(branchId: string): Promise<import('@/types').ActivePromotion[]>;
  /** Todas (ADMIN) o las de los locales del encargado. */
  getPromotions(): Promise<import('@/types').Promotion[]>;
  createPromotion(input: import('@/types').PromotionInput): Promise<{ id: string }>;
  updatePromotion(id: string, input: import('@/types').PromotionInput): Promise<{ id: string }>;
  setPromotionActive(id: string, isActive: boolean): Promise<{ id: string; isActive: boolean }>;
  /** Solo si nunca se usó (si no, se pausa). */
  deletePromotion(id: string): Promise<{ id: string }>;

  // Cotizaciones (cualquier usuario del local)
  getQuotes(filters: { branchId?: string; status?: import('@/types').QuoteListStatus; search?: string }): Promise<import('@/types').QuoteSummary[]>;
  getQuote(id: string): Promise<import('@/types').Quote>;
  createQuote(input: import('@/types').QuoteInput): Promise<{ id: string; number: number; total: number }>;
  updateQuote(id: string, input: import('@/types').QuoteInput): Promise<{ id: string; number: number; total: number }>;
  cancelQuote(id: string): Promise<{ id: string }>;

  // Vencimientos (ADMIN/MANAGER)
  /** Lotes con vencimiento y lo que probablemente queda de cada uno; sin branchId, de todas las sucursales del usuario. */
  getStockLots(filters: { branchId?: string; status?: import('@/types').StockLotStatus; days?: number }): Promise<import('@/types').StockLot[]>;
  /** Anota un lote a mano (productos que ya estaban en la repisa). */
  createStockLot(input: { branchId: string; variantId: string; expiryDate: string; quantity: number; notes?: string }): Promise<{ id: string }>;
  /** Saca del stock unidades vencidas del lote (ajuste de inventario). */
  writeOffStockLot(id: string, input: { quantity: number; notes?: string }): Promise<{ id: string; quantity: number; stock: number; closed: boolean }>;
  /** Corrige el lote (cuánto queda, fecha o nota) sin tocar el stock. Cantidad 0 lo cierra. */
  updateStockLot(id: string, patch: { quantity?: number; expiryDate?: string; notes?: string | null }): Promise<{ id: string; quantity: number; expiryDate: string; closed: boolean }>;
  /** Quita el aviso del lote. */
  closeStockLot(id: string): Promise<{ id: string }>;

  // Devoluciones a proveedor (ADMIN/MANAGER)
  /** Del período (días de Chile); sin branchId, de todas las sucursales del usuario. */
  getSupplierReturns(filters: { branchId?: string; supplierId?: string; from: string; to: string }): Promise<import('@/types').SupplierReturnList>;
  getSupplierReturn(id: string): Promise<import('@/types').SupplierReturn>;
  /** Lo que todavía se puede devolver de una factura. */
  getSupplierReturnable(purchaseInvoiceId: string): Promise<import('@/types').SupplierReturnable>;
  /** Saca del stock y descuenta el valor (con IVA) del saldo de la factura, si viene de una. */
  createSupplierReturn(input: import('@/types').SupplierReturnInput): Promise<import('@/types').SupplierReturn>;
  /** Devuelve el stock y el descuento de la factura. */
  voidSupplierReturn(id: string): Promise<import('@/types').SupplierReturn>;

  /** Historial de un producto en un local (kardex): cada entrada y salida con su saldo. ADMIN/MANAGER. */
  getStockHistory(filters: { branchId: string; variantId: string; from: string; to: string }): Promise<import('@/types').StockHistory>;

  // Mermas (ADMIN/MANAGER)
  /** Mermas del período (días de Chile); sin branchId, de todas las sucursales del usuario. */
  getStockLosses(filters: { branchId?: string; from: string; to: string; reason?: import('@/types').StockLossReason }): Promise<import('@/types').StockLossReport>;
  /** Da de baja productos del stock con un motivo (una sola merma con varias líneas). */
  registerStockLoss(input: { branchId: string; reason: import('@/types').StockLossReason; notes?: string; lines: { variantId: string; quantity: number }[] }): Promise<{ movementId: string; count: number }>;
  /** Anula una merma registrada por error: devuelve las unidades al stock. */
  voidStockLoss(id: string): Promise<{ id: string; stock: number }>;

  // Gastos del local (ADMIN/MANAGER)
  /** Gastos entre dos días (AAAA-MM-DD); sin branchId, de todas las sucursales del usuario. */
  getExpenses(filters: { branchId?: string; from: string; to: string }): Promise<import('@/types').Expense[]>;
  createExpense(input: import('@/types').ExpenseInput): Promise<{ id: string }>;
  deleteExpense(id: string): Promise<{ id: string }>;
  /** Resultado del mes (AAAA-MM) y de los 5 anteriores: ganancia bruta − gastos. */
  getMonthlyResults(filters: { branchId?: string; month: string }): Promise<import('@/types').MonthlyResults>;


  updatePurchaseInvoice(
    id: string,
    patch: Partial<PurchaseInvoice>
  ): Promise<PurchaseInvoice>;

  sendPurchaseInvoiceToSII(id: string): Promise<PurchaseInvoice>;

  getPurchaseLines(purchaseInvoiceId: string): Promise<PurchaseLine[]>;

  // Employees
  getEmployees(branchId: string): Promise<Employee[]>;
  createEmployee(employee: Omit<Employee, 'id'>): Promise<Employee>;
  updateEmployee(id: string, employee: Partial<Employee>): Promise<Employee>;
  getEmployeeAdvances(employeeId: string): Promise<EmployeeAdvance[]>;
  /** Asistencia por excepción de los empleados de un local entre dos días (ADMIN/MANAGER). */
  getEmployeeAbsences(filters: { branchId: string; from: string; to: string; employeeId?: string }): Promise<EmployeeAbsence[]>;
  createEmployeeAbsence(employeeId: string, input: EmployeeAbsenceInput): Promise<EmployeeAbsence>;
  /** Corregir o justificar (por ejemplo, pasar una falta sin justificar a licencia médica). */
  updateEmployeeAbsence(id: string, input: Partial<EmployeeAbsenceInput>): Promise<EmployeeAbsence>;
  deleteEmployeeAbsence(id: string): Promise<void>;
  /** Anticipos y bonos de los empleados de un local en un mes (de la caja y los anotados aparte). */
  listEmployeeAdvances(filters: { branchId: string; month: string }): Promise<EmployeeAdvance[]>;
  /** Anticipo o bono que no salió de la caja (transferencia u otro). */
  createEmployeeAdvance(employeeId: string, input: EmployeeAdvanceInput): Promise<EmployeeAdvance>;
  getEmployeeAdvanceReceipt(id: string): Promise<EmployeeAdvanceReceipt>;
  /** Anula un anticipo. Si salió de la caja, la plata vuelve a la caja abierta propia (`sessionId`). */
  voidEmployeeAdvance(id: string, input: { sessionId?: string }): Promise<EmployeeAdvance>;
  /** Pre-liquidación del mes de los empleados de un local (solo ADMIN). */
  getPayroll(filters: { branchId: string; month: string }): Promise<PayrollMonth>;
  createPayrollItem(employeeId: string, input: Omit<PayrollItem, 'id' | 'employeeId' | 'createdAt'>): Promise<PayrollItem>;
  deletePayrollItem(id: string): Promise<void>;
  
  // Users
  getUsers(): Promise<User[]>;
  createUser(user: Omit<User, 'id'> & { password: string }): Promise<User>;
  updateUser(id: string, user: Partial<User>): Promise<User>;
  /** Solo ADMIN: asigna una contraseña nueva y cierra las sesiones de ese usuario. */
  resetUserPassword(userId: string, newPassword: string): Promise<void>;
  
  // Reports
  getSalesReport(branchId: string, filters: import('@/types').SalesReportFilters): Promise<import('@/types').SalesReport>;
  /** Resumen de la pantalla de inicio (ADMIN/MANAGER). */
  getDashboard(branchId: string): Promise<import('@/types').Dashboard>;
  /** Todas las sucursales a las que el usuario tiene acceso (ADMIN/MANAGER). */
  getOverview(): Promise<import('@/types').Overview>;
  /** Ganancia del período; sin branchId, todas las sucursales del usuario. */
/** Pedido sugerido del local: cubrir `coverDays` días al ritmo de los últimos `days`, mínimo incluido. */
  getReorderSuggestions(branchId: string, days: number, coverDays: number): Promise<import('@/types').ReorderReport>;
    getProfitReport(filters: { branchId?: string; from: string; to: string; groupBy: import('@/types').ProfitGroupBy }): Promise<import('@/types').ProfitReport>;
  getDailySalesReport(branchId: string, date: string): Promise<DailySalesReport>;
  
  // Audit
  getAuditLogs(entityType?: string, entityId?: string, filters?: import('@/types').AuditFilters): Promise<AuditLog[]>;
}
