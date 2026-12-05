// ============ Core Types ============

export interface Company {
  id: string;
  name: string;
  rut: string;
  address: string;
  /** Descuento máximo (%) por producto para cajeros; encargado y admin sin tope. */
  maxCashierDiscountPct?: number;
  /** Datos que pide la boleta y factura electrónica. */
  giro?: string;
  /** Código de actividad económica del SII (6 dígitos). */
  acteco?: string;
  comuna?: string;
  city?: string;
}

/** Ajustes que el POS necesita (cualquier usuario). */
export interface PosSettings {
  maxCashierDiscountPct: number;
  /** Datos del comprobante (para imprimir ventas hechas sin conexión). */
  company?: { name: string; rut: string; address: string; giro?: string };
}

/** Encargado o admin del local que puede autorizar un descuento sobre el tope del cajero. */
export interface DiscountApprover {
  id: string;
  name: string;
  role: 'ADMIN' | 'MANAGER';
}

/** Autorización de un uso para superar el tope de descuento en una venta (vence en 15 min). */
export interface DiscountApproval {
  id: string;
  approverId: string;
  approverName: string;
  /** Pesos por sobre el tope del cajero que cubre, sumando todas las líneas. */
  maxExcess: number;
  expiresAt: string;
}

export interface Branch {
  id: string;
  companyId: string;
  name: string;
  address: string;
  comuna?: string | null;
  city?: string | null;
  /** Código de la sucursal en el SII (va en cada documento electrónico). */
  siiCode?: string | null;
  isActive: boolean;
  /** Lista de precios de venta del local; null = la lista por defecto. */
  priceListId?: string | null;
}

export interface BranchWithRegisters extends Branch {
  cashRegisters: CashRegister[];
}

export interface CashRegister {
  id: string;
  branchId: string;
  name: string;
  code: string;
  isActive: boolean;
}

export type CashSessionStatus = 'OPEN' | 'CLOSED';

export interface CashSession {
  id: string;
  cashRegisterId: string;
  userId: string;
  openedAt: string;
  closedAt?: string;
  initialFund: number;
  expectedCash: number;
  declaredCash?: number;
  difference?: number;
  status: CashSessionStatus;
  closingNotes?: string;
  /** Conteo por denominación al abrir y cerrar ({"20000": 2, "500": 3}); vacío si se escribió el total. */
  openingCount?: CashCount;
  closingCount?: CashCount;
  /** Cuadratura de tarjetas (solo cierres desde que existe): cobrado con tarjeta según el sistema (neto de devoluciones). */
  cardExpected?: number;
  /** Pagos con tarjeta de la sesión. */
  cardCount?: number;
  /** Total del cierre de la máquina de tarjetas, si se anotó. */
  cardDeclared?: number;
  /** Máquina − sistema (0 = cuadra). */
  cardDifference?: number;
}

/** Cantidad de billetes o monedas por denominación en pesos ("20000", "500"…). */
export type CashCount = Record<string, number>;

/** Sesión abierta con quién la abrió y lo vendido (ventas − notas de crédito). */
export interface OpenCashSession extends CashSession {
  registerName: string;
  branchId: string;
  branchName: string;
  userName: string;
  salesCount: number;
  salesNet: number;
}

export type CashMovementType = 'IN' | 'OUT';
export type CashMovementConcept = 
  | 'WITHDRAW_TO_SAFE' 
  | 'PETTY_CASH_EXPENSE' 
  | 'ADVANCE_EMPLOYEE' 
  | 'BONUS_AGUINALDO' 
  | 'REFUND_CUSTOMER' 
  | 'OTHER'
  /** Abono de fiado en efectivo (lo crea el sistema). */
  | 'ACCOUNT_PAYMENT'
  /** Pago a proveedor con efectivo de la caja (lo crea el sistema). */
  | 'SUPPLIER_PAYMENT';

export interface CashMovement {
  id: string;
  cashSessionId: string;
  type: CashMovementType;
  concept: CashMovementConcept;
  amount: number;
  reason: string;
  employeeId?: string;
  authorizedBy?: string;
  createdAt: string;
}

// ============ Users & Auth ============

export type UserRole = 'ADMIN' | 'MANAGER' | 'CASHIER';

export interface User {
  id: string;
  email: string;
  name: string;
  rut: string;
  role: UserRole;
  branchIds: string[];
  isActive: boolean;
}

export interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface LoginResponse {
  user: User;
  token: string;
}

// ============ Employee ============

export interface Employee {
  id: string;
  branchId: string;
  name: string;
  rut: string;
  position: string;
  isActive: boolean;
  /** Sueldo base mensual bruto. Solo viene (y solo se puede cambiar) para ADMIN. */
  baseSalary?: number | null;
  /** Colación y movilización del mes, proporcional a los días trabajados. Solo ADMIN. */
  allowances?: number | null;
  /** Horas semanales del contrato (valor de los minutos de atraso). */
  weeklyHours?: number;
  /** Fecha de ingreso AAAA-MM-DD. */
  hireDate?: string | null;
}

export type EmployeeAdvanceMethod = 'CASH' | 'TRANSFER' | 'OTHER';

/** Anticipo o bono entregado. Los de caja nacen de un movimiento de caja; los demás se anotan en Personal. */
export interface EmployeeAdvance {
  id: string;
  employeeId: string;
  employeeName?: string;
  cashSessionId?: string | null;
  cashMovementId?: string | null;
  type: 'ADVANCE' | 'BONUS';
  method: EmployeeAdvanceMethod;
  amount: number;
  reason: string;
  /** Día de la entrega en Chile (AAAA-MM-DD): el mes en que se descuenta. */
  paidAt: string;
  createdAt: string;
  createdByName?: string;
  voidedAt?: string | null;
  voidedByName?: string;
}

/** Datos para imprimir el vale de un anticipo. */
export interface EmployeeAdvanceReceipt extends EmployeeAdvance {
  employeeRut: string;
  branchName: string;
  companyName: string;
  companyRut: string;
}

export interface EmployeeAdvanceInput {
  type: 'ADVANCE' | 'BONUS';
  /** Los de caja se registran en Movimientos de caja. */
  method: 'TRANSFER' | 'OTHER';
  amount: number;
  reason: string;
  paidAt: string;
}

export type AbsenceType = 'UNJUSTIFIED' | 'SICK_LEAVE' | 'PAID_LEAVE' | 'UNPAID_LEAVE' | 'VACATION' | 'LATE';

/** Lo que no fue un día normal de trabajo (la asistencia se anota por excepción). */
export interface EmployeeAbsence {
  id: string;
  employeeId: string;
  employeeName: string;
  type: AbsenceType;
  startDate: string;
  endDate: string;
  /** Días que cuenta (medios días permitidos); 0 en atrasos. */
  days: number;
  /** Minutos de atraso (solo LATE). */
  minutes: number;
  note?: string;
  /** N° de licencia u otro respaldo. */
  document?: string;
  createdAt: string;
  updatedAt: string;
  createdByName?: string;
}

export interface EmployeeAbsenceInput {
  type: AbsenceType;
  startDate: string;
  endDate: string;
  days: number;
  minutes: number;
  note?: string;
  document?: string;
}

/** Haber o descuento puesto a mano en la pre-liquidación de un mes (solo ADMIN). */
export interface PayrollItem {
  id: string;
  employeeId: string;
  month: string;
  kind: 'EARNING' | 'DEDUCTION';
  concept: string;
  amount: number;
  createdAt: string;
}

/** Pre-liquidación de un empleado en un mes. No incluye AFP, salud, cesantía ni impuesto. */
export interface PayrollLine {
  employee: Employee;
  month: string;
  /** Sin sueldo base definido: solo se muestra la asistencia y lo entregado. */
  missingSalary: boolean;
  /** Días del mes para el cálculo (30, como en las liquidaciones). */
  periodDays: number;
  unpaidDays: { unjustified: number; unpaidLeave: number; sickLeave: number; beforeHire: number; total: number };
  paidLeaveDays: number;
  vacationDays: number;
  lateMinutes: number;
  workedDays: number;
  dayValue: number;
  minuteValue: number;
  earnings: { base: number; allowances: number; bonusesPaid: number; manual: number; total: number };
  deductions: { late: number; manual: number; total: number };
  alreadyPaid: { advances: number; bonuses: number; total: number };
  /** Haberes − descuentos − ya entregado. Falta restar las imposiciones y el impuesto. */
  balance: number;
  absences: EmployeeAbsence[];
  advances: EmployeeAdvance[];
  items: PayrollItem[];
}

export interface PayrollMonth {
  month: string;
  branchId: string;
  branchName: string;
  companyName: string;
  companyRut: string;
  lines: PayrollLine[];
  totals: { earnings: number; deductions: number; alreadyPaid: number; balance: number };
}

// ============ Catalog ============

export interface Product {
  id: string;
  name: string;
  description?: string;
  category: string;
  isActive: boolean;
  allowedBranchIds?: string[] | null;
  /** Meses de garantía que se informan al vender (null = sin garantía). */
  warrantyMonths?: number | null;
} 

export interface ProductCategory {
  id: string;
  name: string;
  description?: string;
  isActive: boolean;
}


export interface VariantGroup {
  id: string;
  name: string;
  description?: string;
}

export interface Variant {
  id: string;
  productId: string;
  variantGroupId: string;
  sku: string;
  name: string;
  attributes: Record<string, string>;
  unit: string;
  barcode?: string;
  isActive: boolean;
  lastPurchaseCost?: number | null;
  lastPurchaseDate?: string | null;
}

export interface VariantWithProduct extends Variant {
  product: Product;
  variantGroup: VariantGroup;
}


export type QuickProductMode = "NEW_PRODUCT" | "ADD_VARIANT";

export interface SalesReportFilters {
  from: string;
  to: string;
  docType?: DocumentType;
  status?: DocumentStatus;
  query?: string;
  /** Paginación de `documents` (los totales siempre cubren todo el período). */
  offset?: number;
  limit?: number;
}

export interface SalesReport {
  /** Solo la página pedida; `totalDocuments` es el total que cumple los filtros. */
  documents: SalesDocument[];
  totalDocuments: number;
  byDocType: Record<DocumentType, number>;
  grossSales: number;
  refunds: number;
  netSales: number;
  transactions: number;
  /** Descuentos dados en ventas del período (IVA incluido). */
  discounts?: number;
  byPaymentMethod: Record<PaymentMethod, number>;
}

export interface Receipt {
  company: { name: string; rut: string; address: string; giro?: string };
  branch: { name: string; address: string };
  registerName: string;
  cashierName: string;
  customer: { name: string; rut: string } | null;
  document: SalesDocument;
  lines: {
    name: string; sku: string; quantity: number; unitPrice: number; subtotal: number; priceSource: PriceSource; discountAmount?: number; promotionName?: string;
    warrantyMonths?: number;
    /** Último día cubierto por la garantía (AAAA-MM-DD, horario de Chile). */
    warrantyUntil?: string;
  }[];
  payments: Payment[];
  /** Total pagado en efectivo (para calcular vuelto si se ingresó más). */
  cashPaid: number;
}

export interface DashboardDay {
  /** Día en horario de Chile (YYYY-MM-DD). */
  day: string;
  /** Ventas menos notas de crédito, IVA incluido. */
  net: number;
  transactions: number;
}

export interface Dashboard {
  today: DashboardDay;
  yesterday: DashboardDay;
  last7Days: DashboardDay[];
  weekNet: number;
  topProducts: { variantId: string; name: string; quantity: number; total: number }[];
  openSessions: OpenCashSession[];
  lowStock: { branchId: string; branchName: string; variantId: string; name: string; sku: string; quantity: number; minQuantity: number }[];
  lowStockCount: number;
  /** Traslados enviados a estas sucursales que aún no se reciben. */
  incomingTransfers?: number;
  /** Fiado por cobrar en toda la empresa. */
  receivables?: { total: number; customers: number };
  /** Facturas de compra por pagar de las sucursales del panel. */
  payables?: { total: number; overdue: number; overdueCount: number; dueSoon: number };
  /** Lotes con stock estimado vencidos o que vencen en 7 días, y lo que valen a costo. */
  expiring?: { expired: number; soon: number; value: number };
}

/** Resumen de todas las sucursales del usuario, con una fila por sucursal. */
export interface Overview extends Dashboard {
  branches: { branchId: string; name: string; todayNet: number; todayTransactions: number; weekNet: number; openRegisters: number; lowStockCount: number }[];
}

export interface AuditFilters {
  action?: string;
  userId?: string;
  from?: string;
  to?: string;
  offset?: number;
}

export type QuickProductPayload = {
  mode: QuickProductMode;
  /** El precio se guarda en la lista de este local. */
  branchId?: string;

  // NEW_PRODUCT
  productName?: string;         // requerido si mode=NEW_PRODUCT

  // ADD_VARIANT
  existingProductId?: string;   // requerido si mode=ADD_VARIANT

  // Ambos
  variantName?: string;         // default: "Única"
  sku?: string;
  barcode?: string;
  salePrice: number;            // ✅ obligatorio (lista normal)
  lastPurchaseCost?: number;
  unit?: string;                // "UN", "KG", etc.
  categoryId?: string | null;
};




// ============ Pricing ============

export type PriceListType = 'NORMAL' | 'MAYORISTA';

export interface PriceList {
  id: string;
  name: string;
  type: PriceListType;
  /** La lista NORMAL que usan las sucursales sin lista asignada. */
  isDefault?: boolean;
}

export interface VariantPrice {
  id: string;
  variantId: string;
  priceListId: string;
  price: number;
  /** Último cambio real del precio (ISO). */
  changedAt?: string;
}

export interface WholesaleTier {
  id: string;
  variantGroupId: string;
  priceListId: string;
  minQty: number;
  unitPrice: number;
}

// ============ Stock ============

export interface Stock {
  branchId: string;
  variantId: string;
  quantity: number;
  /** Stock mínimo en la sucursal; null/undefined = sin alerta. */
  minQuantity?: number | null;
  lastUpdated: string;
}

export type InventoryMovementType = 'PURCHASE' | 'SALE' | 'ADJUSTMENT' | 'TRANSFER' | 'RETURN';

export interface InventoryMovement {
  id: string;
  branchId: string;
  type: InventoryMovementType;
  referenceId?: string;
  referenceType?: string;
  notes?: string;
  createdAt: string;
  createdBy: string;
}

export interface InventoryLine {
  id: string;
  movementId: string;
  variantId: string;
  quantity: number;
  previousStock: number;
  newStock: number;
}

// ============ Sales ============

export type DocumentType = 'BOLETA' | 'FACTURA' | 'CREDIT_NOTE';
export type DocumentStatus = 'PENDING_ISSUE' | 'ISSUED' | 'REJECTED' | 'VOID_INTERNAL';
export type PriceSource = 'NORMAL' | 'WHOLESALE' | 'MANUAL';
/** ACCOUNT = fiado (queda como deuda en la cuenta del cliente). */
export type PaymentMethod = 'CASH' | 'CARD' | 'TRANSFER' | 'CHECK' | 'OTHER' | 'ACCOUNT';

export interface Customer {
  id: string;
  name: string;
  rut: string;
  email?: string;
  phone?: string;
  address?: string;
  /** Giro y comuna: los pide la factura electrónica. */
  giro?: string;
  comuna?: string;
  city?: string;
  /** Cupo de fiado; null o ausente = no compra fiado. */
  creditLimit?: number | null;
  /** Deuda de fiado (negativa = saldo a favor). */
  balance?: number;
}

export type AccountEntryType = 'CHARGE' | 'PAYMENT' | 'REFUND' | 'VOID' | 'ADJUSTMENT';

/** Movimiento de la cuenta de fiado: monto positivo sube la deuda, negativo la baja. */
export interface CustomerAccountEntry {
  id: string;
  customerId: string;
  branchId: string;
  branchName: string;
  type: AccountEntryType;
  amount: number;
  balanceAfter: number;
  salesDocumentId?: string;
  folio?: string;
  docType?: DocumentType;
  method?: PaymentMethod;
  notes?: string;
  createdAt: string;
  createdByName: string;
}

export interface CustomerAccount {
  customer: Customer;
  /** Más recientes primero (hasta 300). */
  entries: CustomerAccountEntry[];
}

export interface SalesDocument {
  id: string;
  branchId: string;
  cashSessionId: string;
  customerId?: string;
  docType: DocumentType;
  status: DocumentStatus;
  folio?: string;
  subtotal: number;
  tax: number;
  total: number;
  /** Descuentos de la venta (IVA incluido); `total` ya viene descontado. */
  discountTotal?: number;
  discountReason?: string;
  createdAt: string;
  createdBy: string;
  /** Venta hecha sin conexión: hora real de la venta (se registró al volver internet). */
  offlineAt?: string;
  /** Lo que no calzó al registrar la venta sin conexión (precio distinto, stock…), para revisar. */
  offlineIssues?: string[];
}

/** Clave de idempotencia de la caja y, si la venta se hizo sin conexión, su hora real. */
export interface SaleOptions {
  clientId?: string;
  offlineAt?: string;
}

export interface SalesLine {
  id: string;
  salesDocumentId: string;
  variantId: string;
  variantGroupId: string;
  quantity: number;
  unitPrice: number;
  priceSource: PriceSource;
  wholesaleMinQtyApplied?: number;
  wholesaleUnitPriceApplied?: number;
  /** Descuento de la línea en pesos: subtotal = round(unitPrice × quantity) − discountAmount. */
  discountAmount?: number;
  subtotal: number;
  /** Meses de garantía del producto al vender. */
  warrantyMonths?: number;
}

export interface Payment {
  id: string;
  salesDocumentId: string;
  cashSessionId: string;
  method: PaymentMethod;
  amount: number;
  reference?: string;
  createdAt: string;
}

export type DTEStatus = 'PENDING' | 'SENT' | 'ACCEPTED' | 'REJECTED';

export interface DTERequest {
  id: string;
  salesDocumentId: string;
  status: DTEStatus;
  providerName: string;
  providerExternalId?: string;
  folio?: string;
  siiTrackId?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export type RefType = 'ANULACION_TOTAL' | 'DEVOLUCION_PARCIAL' | 'CORRECCION_MONTO';

export interface SalesDocumentReference {
  id: string;
  creditNoteId: string;
  originalDocumentId: string;
  refType: RefType;
}

// ============ Cart (Frontend State) ============

export interface CartLine {
  id: string;
  variantId: string;
  variantGroupId: string;
  variant: VariantWithProduct;
  quantity: number;
  basePrice: number;
  unitPrice: number;
  priceSource: PriceSource;
  wholesaleMinQtyApplied?: number;
  wholesaleUnitPriceApplied?: number;
  /** Descuento aplicado a la línea, en pesos (IVA incluido). */
  discountAmount?: number;
  subtotal: number;
}

export interface CartGroupSummary {
  variantGroupId: string;
  variantGroupName: string;
  totalQty: number;
  activeTier?: WholesaleTier;
  appliedUnitPrice: number;
  isWholesale: boolean;
}

export interface Cart {
  lines: CartLine[];
  groupSummaries: CartGroupSummary[];
  subtotal: number;
  tax: number;
  total: number;
}

// ============ Purchases ============

export interface Supplier {
  id: string;
  name: string;
  rut: string;
  email?: string;
  phone?: string;
  address?: string;
  isActive: boolean;
  businessLine?: string;
}

export interface PurchaseSearchFilters {
  query?: string;
  supplierId?: string;
  status?: PurchaseInvoiceStatus;
  from?: string;
  to?: string;
  sort?: 'date' | 'amount';
  offset?: number;
  limit?: number;
}

export interface Paged<T> {
  items: T[];
  total: number;
}

export interface PurchaseSearchResult extends Paged<PurchaseInvoice> {
  /** Suma de `total` y cantidad de proveedores distintos sobre todos los resultados, no solo la página. */
  totalAmount: number;
  supplierCount: number;
}

export type PurchaseInvoiceStatus = "DRAFT" | "SII_SENT" | "SII_ACCEPTED" | "SII_REJECTED";

export interface PurchaseInvoice {
  id: string;
  branchId: string;
  supplierId: string;
  invoiceNumber: string;

  // ✅ NUEVO
  invoiceDate: string;        // "YYYY-MM-DD"
  notes?: string;

  subtotal: number;
  tax: number;
  total: number;

  // ✅ NUEVO (para editar antes de enviar a SII)
  status: PurchaseInvoiceStatus;
  siiTrackId?: string | null;
  lastError?: string | null;
  updatedAt: string;

  createdAt: string;
  createdBy: string;

  /** Vencimiento del pago al proveedor (AAAA-MM-DD); sin fecha = contado. */
  dueDate?: string;
  paidAmount?: number;
  /** Por pagar = total − pagado. */
  pending?: number;
}



export interface PurchaseLine {
  id: string;
  purchaseInvoiceId: string;
  variantId: string;
  quantity: number;
  unitCost: number;
  subtotal: number;
}


// ============ Audit ============

export interface AuditLog {
  id: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeData?: Record<string, unknown>;
  afterData?: Record<string, unknown>;
  createdAt: string;
}

// ============ Reports ============

export interface DailySalesReport {
  date: string;
  branchId: string;
  totalSales: number;
  totalTransactions: number;
  byPaymentMethod: Record<PaymentMethod, number>;
  byDocType: Record<DocumentType, number>;
}

export interface CashSessionSummary {
  session: CashSession;
  totalSales: number;
  totalCashSales: number;
  totalCardSales: number;
  /** Cantidad de pagos con tarjeta (para comparar con los vouchers). */
  totalCardCount?: number;
  /** Abonos de fiado cobrados con tarjeta en esta caja: pasan por la máquina pero no son ventas. */
  totalCardAbonos?: number;
  cardAbonoCount?: number;
  totalTransferSales: number;
  totalOtherSales: number;
  /** Vendido fiado en la sesión (menos lo devuelto a la cuenta). */
  totalAccountSales?: number;
  movements: CashMovement[];
  expectedCash: number;
  totalTransactions?: number;
  registerName?: string;
  branchName?: string;
  /** Quién abrió la sesión. */
  userName?: string;
}

// ============ Traslados entre sucursales ============

export type StockTransferStatus = 'IN_TRANSIT' | 'RECEIVED' | 'CANCELLED';

export interface StockTransferLine {
  id: string;
  variantId: string;
  name: string;
  sku: string;
  quantity: number;
  /** Lo que llegó al destino (null mientras está en tránsito). */
  receivedQuantity: number | null;
}

export interface StockTransfer {
  id: string;
  number: number;
  status: StockTransferStatus;
  notes?: string;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  createdAt: string;
  createdBy: string;
  createdByName: string;
  closedAt?: string;
  closedByName?: string;
  lines: StockTransferLine[];
}

// ============ Toma de inventario ============

export type StockCountStatus = 'OPEN' | 'APPLIED' | 'CANCELLED';

export interface StockCountSummary {
  id: string;
  number: number;
  branchId: string;
  status: StockCountStatus;
  notes?: string;
  createdAt: string;
  createdByName: string;
  closedAt?: string;
  closedByName?: string;
  lineCount: number;
}

export interface StockCountLine {
  variantId: string;
  name: string;
  sku: string;
  barcode?: string;
  countedQuantity: number;
  /** Stock del sistema cuando se contó; la diferencia se calcula contra esto. */
  systemQuantity: number;
  currentQuantity: number;
  difference: number;
  unitCost: number | null;
  differenceValue: number | null;
  countedAt: string;
}

export interface StockCount extends StockCountSummary {
  lines: StockCountLine[];
}

// ============ Ganancia ============

export type ProfitGroupBy = 'product' | 'category' | 'branch';

export interface ProfitFigures {
  units: number;
  /** Ventas sin IVA, ya descontadas y menos notas de crédito. */
  netRevenue: number;
  /** Costo neto de lo vendido. */
  cost: number;
  profit: number;
  /** Margen sobre ventas netas con costo conocido; null si no hay costo. */
  marginPct: number | null;
  /** Ventas netas de productos sin costo registrado (no entran al margen). */
  netRevenueWithoutCost: number;
  /** Algún costo salió del último costo de compra actual (ventas antiguas). */
  costEstimated: boolean;
}

export interface ProfitRow extends ProfitFigures {
  key: string;
  label: string;
  sublabel?: string;
}

export interface ProfitReport {
  from: string;
  to: string;
  groupBy: ProfitGroupBy;
  totals: ProfitFigures;
  rows: ProfitRow[];
}

// ============ Importación de catálogo ============

/** Una fila de la planilla ya leída. Los campos vacíos no cambian nada al actualizar. */
export interface CatalogImportRow {
  /** Número de fila en el archivo (para ubicar errores). */
  row: number;
  sku?: string;
  barcode?: string;
  name?: string;
  variantName?: string;
  category?: string;
  unit?: string;
  /** Precio de venta con IVA (en la lista elegida). */
  price?: number;
  /** Costo neto (queda como último costo de compra). */
  cost?: number;
  /** Stock en el local elegido: fija el valor, no suma. */
  stock?: number;
  minStock?: number;
  /** Meses de garantía (0 = sin garantía). */
  warrantyMonths?: number;
}

export interface CatalogImportInput {
  /** true = solo revisar qué pasaría, sin guardar. */
  dryRun: boolean;
  /** Si es false, los productos que ya existen (por SKU o código de barras) no se tocan. */
  updateExisting: boolean;
  priceListId?: string;
  branchId?: string;
  /** Hasta 500 por envío. */
  rows: CatalogImportRow[];
}

export type CatalogImportAction = 'create' | 'update' | 'unchanged' | 'error';

export interface CatalogImportRowResult {
  row: number;
  sku: string;
  name: string;
  action: CatalogImportAction;
  messages: string[];
}

export interface CatalogImportResult {
  dryRun: boolean;
  created: number;
  updated: number;
  unchanged: number;
  errors: number;
  rows: CatalogImportRowResult[];
}

// ============ Pedido sugerido ============

export interface ReorderItem {
  variantId: string;
  name: string;
  sku: string;
  barcode?: string;
  unit: string;
  stock: number;
  minQuantity: number | null;
  /** Unidades que vienen en traslados en tránsito. */
  incoming: number;
  /** Vendidas en el período (menos devoluciones). */
  soldUnits: number;
  dailyRate: number;
  /** Días que alcanza el stock al ritmo actual (null si no se vende). */
  daysLeft: number | null;
  suggested: number;
  /** Costo neto de la última compra. */
  unitCost: number | null;
}

export interface ReorderGroup {
  supplierId: string | null;
  supplierName: string;
  supplierPhone?: string;
  items: ReorderItem[];
  /** Costo neto estimado de lo sugerido. */
  estimatedCost: number;
}

export interface ReorderReport {
  branchId: string;
  days: number;
  coverDays: number;
  generatedAt: string;
  groups: ReorderGroup[];
}

// ============ IVA del mes ============

export interface VatTotals { count: number; net: number; tax: number; total: number }
export interface VatReport {
  /** AAAA-MM */
  month: string;
  branches: { id: string; name: string }[];
  sales: { boletas: VatTotals; facturas: VatTotals; creditNotes: VatTotals };
  /** Facturas de compra ingresadas (por su fecha). */
  purchases: VatTotals;
  /** Devoluciones a proveedor del mes (su IVA se resta del crédito). */
  supplierReturns?: VatTotals;
  /** Ventas netas (sin IVA) − notas de crédito: base del PPM. */
  netSales: number;
  /** IVA de ventas − IVA de notas de crédito. */
  debit: number;
  /** IVA de las facturas de compra − IVA de las devoluciones a proveedor. */
  credit: number;
  /** débito − crédito (negativo = remanente a favor). */
  result: number;
  byBranch: { branchId: string; branchName: string; netSales: number; debit: number; credit: number; result: number }[];
  /** Los 6 meses hasta el pedido, del más antiguo al más nuevo. */
  history: { month: string; netSales: number; debit: number; credit: number; result: number }[];
}

// ============ Devoluciones a proveedor ============

export type SupplierReturnReason = 'DEFECTIVE' | 'EXPIRED' | 'WRONG_ITEM' | 'OVERSTOCK' | 'OTHER';
export interface SupplierReturnLine {
  id: string;
  variantId: string;
  sku: string;
  productName: string;
  quantity: number;
  /** Costo neto por unidad que acredita el proveedor. */
  unitCost: number;
  subtotal: number;
}
export interface SupplierReturn {
  id: string;
  number: number;
  branchId: string;
  branchName: string;
  supplierId: string;
  supplierName: string;
  supplierRut: string;
  purchaseInvoiceId?: string;
  invoiceNumber?: string;
  reason: SupplierReturnReason;
  creditNoteNumber?: string;
  notes?: string;
  subtotal: number;
  tax: number;
  total: number;
  /** Descontado de la factura de origen. */
  appliedAmount: number;
  /** Usado para pagar otras facturas del mismo proveedor. */
  creditUsed: number;
  /** total − descontado − usado: queda a favor con el proveedor (0 si se anuló). */
  creditBalance: number;
  /** Pagos de otras facturas hechos con este saldo a favor (anular la devolución los deshace). */
  creditUses: { paymentId: string; purchaseInvoiceId: string; invoiceNumber: string; amount: number; paidAt: string }[];
  createdAt: string;
  createdByName: string;
  voidedAt?: string;
  voidedByName?: string;
  lines: SupplierReturnLine[];
  /** Solo en el detalle: para imprimir la guía. */
  company?: { name: string; rut: string };
  branchAddress?: string;
}
export interface SupplierReturnList {
  from: string;
  to: string;
  /** Sin las anuladas. */
  totals: { count: number; subtotal: number; tax: number; total: number; applied: number; creditUsed: number; creditBalance: number };
  /** Hasta 500, las más nuevas primero (incluye anuladas). */
  items: SupplierReturn[];
}
/** Lo que se puede devolver de una factura: lo comprado menos lo ya devuelto. */
export interface SupplierReturnable {
  purchaseInvoiceId: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  branchId: string;
  /** Saldo por pagar de la factura (de ahí se descuenta la devolución). */
  pending: number;
  lines: { variantId: string; sku: string; productName: string; bought: number; returned: number; returnable: number; unitCost: number }[];
}
/** Saldo a favor con un proveedor: devoluciones sin anular con saldo, en las sucursales del usuario. */
export interface SupplierCredit {
  supplierId: string;
  supplierName: string;
  available: number;
  /** De la más antigua a la más nueva: en ese orden se usan al pagar. */
  returns: { id: string; number: number; branchId: string; branchName: string; createdAt: string; total: number; available: number }[];
}
export interface SupplierCreditPaymentResult {
  /** Lo que se pagó con saldo a favor. */
  applied: number;
  paidAmount: number;
  pending: number;
  uses: { returnId: string; returnNumber: number; amount: number }[];
}
export interface SupplierReturnInput {
  branchId: string;
  supplierId: string;
  purchaseInvoiceId?: string;
  reason: SupplierReturnReason;
  creditNoteNumber?: string;
  notes?: string;
  lines: { variantId: string; quantity: number; unitCost: number }[];
}

// ============ Historial de stock (kardex) ============

export interface StockHistoryEntry {
  /** Línea del movimiento. */
  id: string;
  movementId: string;
  createdAt: string;
  type: InventoryMovementType;
  /** Qué fue, en palabras: "Boleta N° 123", "Compra · factura 4567 de …", "Traslado N° 5 enviado a …". */
  label: string;
  /** Motivo o nota del movimiento, si tiene. */
  detail?: string;
  /** Ruta interna donde ver el documento (comprobante, conteo, traslados…). */
  link?: string;
  /** Positivo entra, negativo sale. */
  quantity: number;
  previousStock: number;
  newStock: number;
  userName: string;
  /** El stock antes de este movimiento no calza con el saldo del anterior: cambió sin quedar registrado. */
  gap?: number;
}
export interface StockHistory {
  branchId: string;
  branchName: string;
  variantId: string;
  productName: string;
  sku: string;
  currentStock: number;
  from: string;
  to: string;
  /** Stock al empezar el período. */
  opening: number;
  /** Stock después del último movimiento del período. */
  closing: number;
  /** De todo el período (aunque `entries` venga cortado). */
  totals: { in: number; out: number; count: number; gaps: number };
  byType: { type: InventoryMovementType; in: number; out: number; count: number }[];
  /** Los más nuevos primero; como máximo 1000 (`truncated`). */
  entries: StockHistoryEntry[];
  truncated: boolean;
  /** El stock actual no calza con el saldo del último movimiento (solo si el período llega hasta hoy). */
  currentGap?: number;
}

// ============ Mermas ============

export type StockLossReason = 'EXPIRED' | 'DAMAGED' | 'THEFT' | 'INTERNAL_USE' | 'OTHER';
export interface StockLossTotals {
  count: number;
  units: number;
  /** A costo (último costo de compra al momento de la baja). */
  value: number;
  /** Bajas de productos sin costo conocido (no suman al valor). */
  withoutCost: number;
}
export interface StockLossItem {
  id: string;
  branchId: string;
  branchName: string;
  variantId: string;
  sku: string;
  productName: string;
  quantity: number;
  reason: StockLossReason;
  unitCost: number | null;
  value: number | null;
  notes?: string;
  /** Viene de dar de baja un lote en Vencimientos (se corrige allá). */
  fromLot: boolean;
  createdAt: string;
  createdByName: string;
  voidedAt?: string;
  voidedByName?: string;
}
export interface StockLossReport {
  from: string;
  to: string;
  /** Sin contar las anuladas. */
  totals: StockLossTotals;
  byReason: (StockLossTotals & { reason: StockLossReason })[];
  /** Los 15 productos que más se pierden (a costo). */
  byProduct: { variantId: string; productName: string; sku: string; units: number; value: number }[];
  /** Hasta 500, las más nuevas primero (incluye anuladas). */
  items: StockLossItem[];
}

// ============ Resumen del día ============

export interface DaySummary {
  branchId: string;
  branchName: string;
  /** AAAA-MM-DD (horario de Chile). */
  date: string;
  generatedAt: string;
  sales: {
    /** Boletas y facturas emitidas. */
    tickets: number;
    gross: number;
    /** Notas de crédito del día. */
    refunds: number;
    net: number;
    average: number;
    netWithoutTax: number;
    tax: number;
    discounts: number;
    promoDiscounts: number;
    manualDiscounts: number;
    voidedCount: number;
    voidedTotal: number;
    byDocType: { BOLETA: number; FACTURA: number; CREDIT_NOTE: number };
  };
  /** Ganancia bruta estimada (mismo cálculo que el reporte de ganancia). */
  profit: { units: number; netRevenue: number; cost: number; profit: number; marginPct: number | null; netRevenueWithoutCost: number; costEstimated: boolean };
  /** Cobrado por medio de pago, neto de devoluciones. */
  payments: Record<PaymentMethod, number>;
  categories: { label: string; units: number; netRevenue: number; profit: number; marginPct: number | null }[];
  products: { label: string; sku?: string; units: number; netRevenue: number }[];
  cashiers: { userId: string; name: string; tickets: number; total: number }[];
  sessions: {
    id: string; registerName: string; userName: string; status: 'OPEN' | 'CLOSED'; openedAt: string; closedAt?: string;
    initialFund: number; expectedCash: number; declaredCash?: number; difference?: number;
    cardExpected?: number; cardDeclared?: number; cardDifference?: number;
  }[];
  movements: { in: number; out: number; items: { createdAt: string; registerName: string; type: 'IN' | 'OUT'; concept: string; amount: number; reason: string }[] };
  expenses: { total: number; items: { category: string; description: string; amount: number; method: string }[] };
  /** Fiado: cargado (ventas fiadas) y abonado. */
  account: { charged: number; paid: number };
  purchases: { count: number; total: number };
  /** Mermas del día no anuladas, a costo; `items` son las 10 de más valor. */
  losses?: { count: number; value: number; withoutCost: number; items: { productName: string; quantity: number; reason: StockLossReason; value: number | null }[] };
  /** Ventas hechas sin conexión ese día y las que tienen algo para revisar (precio distinto, stock…). */
  offline?: { count: number; total: number; toReview: { id: string; folio?: string; total: number; issues: string[] }[] };
}

// ============ Garantías ============

/** Algo vendido que se encontró por folio, RUT o nombre del cliente (para ver la garantía o abrir un reclamo). */
export interface WarrantySaleLine {
  salesLineId: string;
  salesDocumentId: string;
  folio?: string;
  docType: DocumentType;
  documentStatus: string;
  branchId: string;
  branchName: string;
  soldAt: string;
  customerName?: string;
  customerRut?: string;
  customerPhone?: string;
  variantId: string;
  productName: string;
  sku: string;
  quantity: number;
  warrantyMonths?: number;
  warrantyUntil?: string;
  inWarranty: boolean;
  daysLeft?: number;
  /** Unidades devueltas con nota de crédito. */
  returnedQuantity: number;
  claims: { id: string; number: number; status: WarrantyClaimStatus }[];
}

export type WarrantyClaimStatus = 'RECEIVED' | 'IN_REPAIR' | 'READY' | 'DELIVERED' | 'CANCELLED';
export type WarrantyResolution = 'REPAIRED' | 'REPLACED' | 'REFUNDED' | 'NO_FAULT' | 'REJECTED';

export interface WarrantyClaim {
  id: string;
  number: number;
  branchId: string;
  branchName: string;
  branchAddress?: string;
  /** Para encabezar la orden impresa. */
  companyName: string;
  companyRut: string;
  salesLineId?: string;
  salesDocumentId?: string;
  folio?: string;
  docType?: DocumentType;
  variantId?: string;
  productName: string;
  serialNumber?: string;
  customerName: string;
  customerPhone?: string;
  customerRut?: string;
  /** AAAA-MM-DD */
  purchaseDate?: string;
  warrantyUntil?: string;
  /** Si estaba en garantía el día que se recibió. */
  inWarranty: boolean;
  problem: string;
  accessories?: string;
  status: WarrantyClaimStatus;
  resolution?: WarrantyResolution;
  resolutionNotes?: string;
  createdAt: string;
  createdByName: string;
  updatedAt: string;
  closedAt?: string;
  events?: { id: string; status: WarrantyClaimStatus; note?: string; createdAt: string; createdByName: string }[];
}

export interface WarrantyClaimInput {
  branchId: string;
  salesLineId?: string | null;
  variantId?: string | null;
  productName?: string;
  serialNumber?: string;
  customerName?: string;
  customerPhone?: string;
  customerRut?: string;
  purchaseDate?: string;
  problem: string;
  accessories?: string;
}

// ============ Productos sin movimiento ============

export interface DeadStockItem {
  variantId: string;
  name: string;
  sku: string;
  barcode?: string;
  unit: string;
  categoryId: string | null;
  categoryName: string | null;
  /** false si el producto o la variante están desactivados (no se pueden vender). */
  isActive: boolean;
  stock: number;
  /** Último costo neto (null si nunca se registró). */
  unitCost: number | null;
  /** Precio con IVA en la lista del local (null si no tiene). */
  price: number | null;
  /** stock × costo neto. */
  costValue: number | null;
  /** stock × precio. */
  priceValue: number | null;
  /** Última venta en este local (null = nunca). */
  lastSale: string | null;
  daysWithoutSale: number | null;
  /** Primera y última entrada registrada al local (compra, traslado, ajuste, importación). */
  firstEntry: string | null;
  lastEntry: string | null;
  supplierName: string | null;
  /** Otros locales del usuario donde sí se vendió en el período (unidades netas). */
  soldElsewhere: { branchId: string; branchName: string; units: number }[];
}

export interface DeadStockReport {
  branchId: string;
  days: number;
  generatedAt: string;
  totals: { items: number; units: number; costValue: number; priceValue: number; withoutCost: number };
  items: DeadStockItem[];
}

// ============ Ventas por hora y cajero ============

export interface SalesPatternCashier {
  userId: string;
  name: string;
  role: UserRole;
  tickets: number;
  sales: number;
  average: number;
  /** Descuentos manuales (sin promociones). */
  discounts: number;
  promoDiscounts: number;
  refunds: number;
  refundsTotal: number;
  /** Ventas que hizo y después se anularon. */
  voided: number;
  /** Cierres de caja de sesiones que abrió, con la suma de diferencias y de faltantes. */
  closings: number;
  cashDifference: number;
  cashMissing: number;
}

export interface SalesPatterns {
  from: string;
  to: string;
  totals: { tickets: number; sales: number; average: number };
  /** dow ISO (1 = lunes … 7 = domingo) × hora 0–23, horario de Chile. */
  heatmap: { dow: number; hour: number; tickets: number; sales: number }[];
  byHour: { hour: number; tickets: number; sales: number }[];
  byWeekday: { dow: number; tickets: number; sales: number }[];
  cashiers: SalesPatternCashier[];
}

// ============ Respaldo (Excel) ============

/** Cómo dejar la columna en Excel: fechas llegan como "AAAA-MM-DD[ HH:MM]" en horario de Chile. */
export type BackupColumnKind = 'text' | 'number' | 'money' | 'date' | 'datetime';
export type BackupCell = string | number | null;
export interface BackupSheet {
  name: string;
  columns: { header: string; kind: BackupColumnKind }[];
  rows: BackupCell[][];
}
export interface BackupData {
  company: string;
  from: string;
  to: string;
  generatedAt: string;
  /** Locales incluidos (los del usuario). */
  branches: string[];
  sheets: BackupSheet[];
}

// ============ Promociones ============

export type PromotionType = 'BUY_X_PAY_Y' | 'X_FOR_PRICE' | 'PERCENT_OFF';

/** Promoción vigente en un local, como la usa la caja (mismo formato que el motor compartido). */
export interface ActivePromotion {
  id: string;
  name: string;
  type: PromotionType;
  buyQty?: number | null;
  payQty?: number | null;
  bundlePrice?: number | null;
  percent?: number | null;
  categoryId?: string | null;
  variantIds: string[];
  /** "Lleve 2, pague 1", "3 por $1.000"… */
  description: string;
}

export interface Promotion extends ActivePromotion {
  categoryName?: string;
  /** AAAA-MM-DD, ambos incluidos. */
  startsOn: string;
  endsOn: string;
  isActive: boolean;
  status: 'ACTIVE' | 'SCHEDULED' | 'ENDED' | 'PAUSED';
  /** Vacío = todos los locales. */
  branchIds: string[];
  branchNames: string[];
  items: { variantId: string; name: string; sku: string }[];
  /** Ventas emitidas con la promoción (sin notas de crédito). */
  usage: { lines: number; units: number; discount: number };
  createdAt: string;
}

export interface PromotionInput {
  name: string;
  type: PromotionType;
  buyQty?: number;
  payQty?: number;
  bundlePrice?: number;
  percent?: number;
  categoryId?: string | null;
  variantIds: string[];
  branchIds: string[];
  startsOn: string;
  endsOn: string;
  isActive: boolean;
}

// ============ Cotizaciones ============

export type QuoteStatus = 'OPEN' | 'SOLD' | 'CANCELLED';
/** open: vigentes · expired: vigentes con la fecha pasada · sold · cancelled · all */
export type QuoteListStatus = 'open' | 'expired' | 'sold' | 'cancelled' | 'all';

export interface QuoteSummary {
  id: string;
  /** Correlativo para el cliente. */
  number: number;
  branchId: string;
  branchName: string;
  customerId?: string;
  /** Cliente registrado o el nombre escrito a mano. */
  customerName: string;
  customerRut?: string;
  customerContact?: string;
  /** AAAA-MM-DD */
  validUntil: string;
  status: QuoteStatus;
  /** Vigente pero con la fecha de validez pasada. */
  expired: boolean;
  total: number;
  discountTotal: number;
  linesCount: number;
  notes?: string;
  createdAt: string;
  createdByName: string;
  salesDocumentId?: string;
  soldAt?: string;
}

export interface QuoteLine {
  id: string;
  variantId: string;
  variantGroupId: string;
  description: string;
  sku: string;
  barcode?: string;
  quantity: number;
  /** Con IVA, calculado por el servidor al cotizar. */
  unitPrice: number;
  priceSource: 'NORMAL' | 'WHOLESALE';
  discountAmount: number;
  subtotal: number;
  /** Precio de lista de hoy en el local (para avisar si cambió). */
  currentPrice?: number;
  stock: number;
  /** Se puede vender hoy en el local (activo y con precio). */
  available: boolean;
}

export interface Quote extends QuoteSummary {
  customerEmail?: string;
  customerPhone?: string;
  branchAddress?: string;
  company?: { name: string; rut: string; address: string };
  lines: QuoteLine[];
}

export interface QuoteInput {
  branchId: string;
  customerId?: string | null;
  customerName?: string;
  customerContact?: string;
  validUntil: string;
  notes?: string;
  /** El precio lo pone el servidor; el cliente manda cantidades y descuentos. */
  lines: { variantId: string; quantity: number; discountAmount: number }[];
}

// ============ Vencimientos ============

/** review: vencidos y por vencer en N días · expired: vencidos · open: todos con stock estimado · all: también los que se dan por vendidos. */
export type StockLotStatus = 'review' | 'expired' | 'open' | 'all';

/** Lote con fecha de vencimiento (de una factura de compra o anotado a mano). */
export interface StockLot {
  id: string;
  branchId: string;
  branchName: string;
  variantId: string;
  name: string;
  sku: string;
  barcode?: string;
  /** AAAA-MM-DD */
  expiryDate: string;
  /** Días que faltan (negativo: vencido hace N días). */
  daysLeft: number;
  receivedQuantity: number;
  /** Recibidas menos bajas y ajustes: lo más que puede quedar. */
  quantity: number;
  /** Lo que probablemente queda: el stock del local repartido desde el lote más nuevo. */
  estimatedRemaining: number;
  /** Stock actual del producto en el local. */
  stock: number;
  unitCost?: number;
  /** Lo estimado que queda, a costo. */
  valueAtRisk?: number;
  source: 'PURCHASE' | 'MANUAL';
  invoiceNumber?: string;
  supplierName?: string;
  notes?: string;
  createdAt: string;
}

// ============ Gastos y resultado del mes ============

export type ExpenseCategory = 'RENT' | 'UTILITIES' | 'TELECOM' | 'SALARIES' | 'TAXES' | 'SERVICES' | 'MAINTENANCE' | 'SUPPLIES' | 'MARKETING' | 'TRANSPORT' | 'BANK' | 'OTHER';
export type ExpenseMethod = Exclude<PaymentMethod, 'ACCOUNT'>;

/** Gasto del local pagado por fuera de la caja (arriendo, luz, sueldos…). */
export interface Expense {
  id: string;
  branchId: string;
  branchName: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  /** Día del gasto (AAAA-MM-DD). */
  date: string;
  method: ExpenseMethod;
  notes?: string;
  createdAt: string;
  createdByName: string;
}

export type ExpenseInput = Pick<Expense, 'branchId' | 'category' | 'description' | 'amount' | 'date' | 'method' | 'notes'>;

/** Un mes del resultado: ganancia bruta (sin IVA, como el reporte de ganancia) − gastos. */
export interface MonthResult {
  /** AAAA-MM */
  month: string;
  netRevenue: number;
  cost: number;
  grossProfit: number;
  /** Venta neta de productos sin costo registrado (no entra en la ganancia). */
  netRevenueWithoutCost: number;
  /** Gastos registrados en /admin/gastos. */
  expenses: number;
  /** Gastos pagados con plata de la caja (caja chica y bonos). */
  cashExpenses: number;
  /** Mermas del mes a su costo (vencidos, dañados, robos…). */
  losses: number;
  result: number;
}

export interface MonthlyResults extends MonthResult {
  /** Hoy en Chile (AAAA-MM-DD), para saber si el mes va en curso. */
  today: string;
  byCategory: { category: ExpenseCategory; amount: number }[];
  /** El mes pedido y los 5 anteriores, del más antiguo al más nuevo. */
  months: MonthResult[];
}

// ============ Cuentas por pagar ============

export type SupplierPaymentMethod = Exclude<PaymentMethod, 'ACCOUNT'>;

/** Factura de compra con saldo (o todas, según el filtro). */
export interface Payable {
  id: string;
  branchId: string;
  branchName: string;
  supplierId: string;
  supplierName: string;
  supplierPhone?: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate?: string;
  total: number;
  paidAmount: number;
  pending: number;
  /** Días desde que venció (0 si no está vencida). */
  daysOverdue: number;
  /** Días que faltan para el vencimiento (null si no tiene o ya venció). */
  daysToDue: number | null;
}

export interface SupplierPayment {
  id: string;
  purchaseInvoiceId: string;
  amount: number;
  method: SupplierPaymentMethod;
  paidAt: string;
  notes?: string;
  /** Salió de la caja (efectivo). */
  fromCash: boolean;
  /** Pagado con el saldo a favor de esta devolución. */
  creditReturnNumber?: number;
  createdAt: string;
  createdByName: string;
}

