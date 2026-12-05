import type {
  LoginCredentials, LoginResponse, Branch, CashRegister, CashSession, CashMovement, CashMovementType,
  CashMovementConcept, Product, Variant, VariantGroup, VariantWithProduct, VariantPrice, WholesaleTier,
  Stock, InventoryMovement, InventoryLine, SalesDocument, SalesLine, Payment, DTERequest, Customer,
  Supplier, PurchaseInvoice, PurchaseLine, Employee, EmployeeAdvance, User, AuditLog, DailySalesReport,
  CashSessionSummary, DocumentType, PaymentMethod, RefType, ProductCategory, QuickProductPayload,
  EmployeeAbsence, EmployeeAbsenceInput, EmployeeAdvanceInput, EmployeeAdvanceReceipt, PayrollItem, PayrollMonth,
} from "@/types";
import type { ApiClient } from "./client";

const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
// Acepta la URL con o sin barra final y con o sin /api/v1.
export const API_ORIGIN = (RAW_API_BASE || "http://localhost:3000").replace(/\/+$/, "").replace(/\/api\/v1$/, "");
const API_BASE = `${API_ORIGIN}/api/v1`;
import { needsRefresh } from "@/utils/session";
import { markReachable } from "@/offline/connectivity";

const TOKEN_STORAGE_KEY = "auth_token";

class HttpError extends Error {
  constructor(message: string, public status: number, public payload?: unknown) { super(message); }
}

/** Respuestas del proxy de Render cuando la API no está (reinicio, deploy): como sin conexión. */
const GATEWAY_STATUSES = new Set([502, 503, 504]);

/**
 * El pedido no llegó o no se supo si llegó (sin internet, servidor caído o sin respuesta a
 * tiempo). Una venta en esa situación se guarda en el equipo y se reintenta con la misma clave.
 */
export function isOfflineError(err: unknown): boolean {
  return err instanceof HttpError && (err.status === 0 || GATEWAY_STATUSES.has(err.status));
}

/** Código HTTP de un error de la API (0 = no hubo respuesta); undefined si no vino de la API. */
export function errorStatus(err: unknown): number | undefined {
  return err instanceof HttpError ? err.status : undefined;
}

/** ¿Responde la API? (GET /health, 5 s). Lo usa el modo sin conexión para saber cuándo volvió. */
export async function pingApi(): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(`${API_ORIGIN}/health`, { cache: "no-store", signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Primer mensaje legible de un error de validación (zod `flatten()`), para no mostrar "Error 422". */
function validationMessage(data: unknown): string | undefined {
  const issues = (data as { issues?: { formErrors?: string[]; fieldErrors?: Record<string, string[] | undefined> } } | undefined)?.issues;
  if (!issues) return undefined;
  if (issues.formErrors?.[0]) return issues.formErrors[0];
  const [field, errors] = Object.entries(issues.fieldErrors ?? {}).find(([, v]) => v && v.length > 0) ?? [];
  return field && errors ? `Revisa el campo «${field}»: ${errors[0]}` : "Revisa los datos ingresados";
}

// Renovación silenciosa: mientras se usa la app, si el token está por vencer se pide
// uno nuevo en segundo plano (ver utils/session.ts).
let refreshing: Promise<void> | null = null;

export function maybeRefresh(token: string) {
  if (refreshing || !needsRefresh(token)) return;
  refreshing = post<LoginResponse>("/auth/refresh")
    .then((res) => {
      // Solo si nadie cerró o cambió la sesión mientras tanto.
      if (localStorage.getItem(TOKEN_STORAGE_KEY) !== token) return;
      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
      window.dispatchEvent(new CustomEvent("auth:refreshed", { detail: res }));
    })
    .catch(() => undefined) // si falla, el token actual sigue valiendo hasta su vencimiento
    .finally(() => { refreshing = null; });
}

async function request<T>(path: string, options: RequestInit = {}, timeoutMs?: number): Promise<T> {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  const headers: Record<string, string> = {
    ...(options.body != null ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };
  if (!RAW_API_BASE && import.meta.env.PROD) {
    throw new HttpError("Falta VITE_API_BASE_URL en el build. En Vercel: Settings > Environment Variables, agrégala y vuelve a desplegar.", 0);
  }
  let res: Response;
  // Un pedido sin respuesta en `timeoutMs` se corta y cuenta como sin conexión.
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...options, headers, ...(controller ? { signal: controller.signal } : {}) });
  } catch {
    markReachable(false);
    throw new HttpError("No se pudo conectar con el servidor. Si es la primera vez en un rato, está despertando (hasta ~1 min): reintenta. Si persiste, revisa CORS_ORIGINS en Render.", 0);
  } finally {
    window.clearTimeout(timer);
  }
  markReachable(!GATEWAY_STATUSES.has(res.status));
  // Sesión vencida, revocada o invalidada por cambio de contraseña: avisar a la app
  // para que vuelva al login en vez de quedar con una UI "logueada" que no funciona.
  // El login fallido también es 401, pero ahí no hay sesión que cerrar.
  if (res.status === 401 && token && !path.startsWith("/auth/login") && !path.startsWith("/auth/logout")) {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent("auth:expired"));
  }
  if (res.ok && token && !path.startsWith("/auth/")) maybeRefresh(token);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw new HttpError(data?.message ?? validationMessage(data) ?? `Error ${res.status}`, res.status, data);
  return data as T;
}

const get = <T>(path: string) => request<T>(path);
const post = <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body: body !== undefined ? JSON.stringify(body) : undefined });
const patch = <T>(path: string, body: unknown) => request<T>(path, { method: "PATCH", body: JSON.stringify(body) });
const put = <T>(path: string, body: unknown) => request<T>(path, { method: "PUT", body: JSON.stringify(body) });
const del = <T>(path: string) => request<T>(path, { method: "DELETE" });

function stringify(params: object): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v === undefined || v === "" ? undefined : String(v)]));
}

function qs(params: Record<string, string | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][];
  if (entries.length === 0) return "";
  return `?${new URLSearchParams(entries).toString()}`;
}

export class HttpApiClient implements ApiClient {
  getPriceLists(): Promise<import('@/types').PriceList[]> { return get('/price-lists'); }
  importCatalog(input: import('@/types').CatalogImportInput): Promise<import('@/types').CatalogImportResult> { return post("/catalog/import", input); }
  getSalesReport(branchId: string, filters: import('@/types').SalesReportFilters): Promise<import('@/types').SalesReport> {
    return get(`/reports/sales${qs({ branchId, ...stringify(filters) })}`);
  }
  getDashboard(branchId: string): Promise<import('@/types').Dashboard> { return get(`/reports/dashboard${qs({ branchId })}`); }
  getOverview(): Promise<import('@/types').Overview> { return get("/reports/overview"); }
getReorderSuggestions(branchId: string, days: number, coverDays: number): Promise<import('@/types').ReorderReport> {
    return get(`/reports/reorder${qs({ branchId, days: String(days), coverDays: String(coverDays) })}`);
  }
    getProfitReport(filters: { branchId?: string; from: string; to: string; groupBy: import('@/types').ProfitGroupBy }): Promise<import('@/types').ProfitReport> {
    return get(`/reports/profit${qs(stringify(filters))}`);
  }
  getTransferDestinations(): Promise<{ id: string; name: string }[]> { return get("/stock-transfers/destinations"); }
  getStockTransfers(branchId: string, status?: import('@/types').StockTransferStatus): Promise<import('@/types').StockTransfer[]> { return get(`/stock-transfers${qs({ branchId, status })}`); }
  createStockTransfer(input: { fromBranchId: string; toBranchId: string; notes?: string; lines: { variantId: string; quantity: number }[] }): Promise<import('@/types').StockTransfer> { return post("/stock-transfers", input); }
  receiveStockTransfer(id: string, lines?: { lineId: string; receivedQuantity: number }[]): Promise<import('@/types').StockTransfer> { return post(`/stock-transfers/${id}/receive`, lines ? { lines } : {}); }
  cancelStockTransfer(id: string): Promise<import('@/types').StockTransfer> { return post(`/stock-transfers/${id}/cancel`, {}); }
  getStockCounts(branchId: string): Promise<import('@/types').StockCountSummary[]> { return get(`/stock-counts${qs({ branchId })}`); }
  createStockCount(branchId: string, notes?: string): Promise<import('@/types').StockCount> { return post("/stock-counts", { branchId, notes }); }
  getStockCount(id: string): Promise<import('@/types').StockCount> { return get(`/stock-counts/${id}`); }
  setStockCountLine(id: string, variantId: string, quantity: number, mode: 'add' | 'set'): Promise<import('@/types').StockCount> { return put(`/stock-counts/${id}/lines`, { variantId, quantity, mode }); }
  removeStockCountLine(id: string, variantId: string): Promise<import('@/types').StockCount> { return del(`/stock-counts/${id}/lines/${variantId}`); }
  applyStockCount(id: string): Promise<import('@/types').StockCount> { return post(`/stock-counts/${id}/apply`, {}); }
  cancelStockCount(id: string): Promise<import('@/types').StockCount> { return post(`/stock-counts/${id}/cancel`, {}); }
  searchPurchases(branchId: string, filters: import('@/types').PurchaseSearchFilters): Promise<import('@/types').PurchaseSearchResult> {
    return get(`/purchases/search${qs({ branchId, ...stringify(filters) })}`);
  }
  async login(credentials: LoginCredentials): Promise<LoginResponse> { return post<LoginResponse>("/auth/login", credentials); }
  async logout(): Promise<void> { await post<void>("/auth/logout"); }
  refreshToken(): Promise<LoginResponse> { return post<LoginResponse>("/auth/refresh"); }
  changePassword(currentPassword: string, newPassword: string): Promise<{ token: string }> {
    return post<{ token: string }>("/auth/change-password", { currentPassword, newPassword });
  }

  getBranches(): Promise<Branch[]> { return get<Branch[]>("/branches"); }
  getCashRegisters(branchId: string): Promise<CashRegister[]> { return get<CashRegister[]>(`/cash-registers${qs({ branchId })}`); }
  getCompany(): Promise<import('@/types').Company> { return get("/company"); }
  updateCompany(p: Partial<Omit<import('@/types').Company, 'id'>>): Promise<import('@/types').Company> { return patch("/company", p); }
  listAllBranches(): Promise<import('@/types').BranchWithRegisters[]> { return get("/organization/branches"); }
  createBranch(input: { name: string; address: string; comuna?: string | null; city?: string | null; siiCode?: string | null }): Promise<import('@/types').BranchWithRegisters> { return post("/organization/branches", input); }
  updateBranch(id: string, p: Partial<{ name: string; address: string; comuna: string | null; city: string | null; siiCode: string | null; isActive: boolean; priceListId: string | null }>): Promise<import('@/types').BranchWithRegisters> { return patch(`/organization/branches/${id}`, p); }
  createCashRegister(branchId: string, input: { name: string; code: string }): Promise<CashRegister> { return post(`/organization/branches/${branchId}/registers`, input); }
  updateCashRegister(id: string, p: Partial<{ name: string; code: string; isActive: boolean }>): Promise<CashRegister> { return patch(`/organization/registers/${id}`, p); }

  openCashSession(cashRegisterId: string, initialFund: number, count?: import("@/types").CashCount): Promise<CashSession> {
    return post<CashSession>("/cash-sessions", { cashRegisterId, initialFund, ...(count ? { count } : {}) });
  }
  getClosedCashSessions(filters: { branchId?: string; from: string; to: string }): Promise<import("@/types").OpenCashSession[]> {
    return get(`/cash-sessions${qs({ branchId: filters.branchId, from: filters.from, to: filters.to })}`);
  }
  getOpenSessions(branchId: string): Promise<import('@/types').OpenCashSession[]> { return get(`/cash-sessions/open${qs({ branchId })}`); }
  getCurrentSession(cashRegisterId: string): Promise<CashSession | null> { return get<CashSession | null>(`/cash-sessions/current${qs({ cashRegisterId })}`); }
  closeCashSession(sessionId: string, declaredCash: number, notes?: string, count?: import("@/types").CashCount, cardDeclared?: number): Promise<CashSession> {
    return post<CashSession>(`/cash-sessions/${sessionId}/close`, { declaredCash, notes, ...(count ? { count } : {}), ...(cardDeclared != null ? { cardDeclared } : {}) });
  }
  getSessionSummary(sessionId: string): Promise<CashSessionSummary> { return get<CashSessionSummary>(`/cash-sessions/${sessionId}/summary`); }

  createCashMovement(sessionId: string, type: CashMovementType, concept: CashMovementConcept, amount: number, reason: string, employeeId?: string): Promise<CashMovement> {
    return post<CashMovement>(`/cash-sessions/${sessionId}/movements`, { type, concept, amount, reason, employeeId });
  }
  getSessionMovements(sessionId: string): Promise<CashMovement[]> { return get<CashMovement[]>(`/cash-sessions/${sessionId}/movements`); }

  getProducts(): Promise<Product[]> { return get<Product[]>("/products"); }
  createProduct(product: Omit<Product, "id">): Promise<Product> { return post<Product>("/products", product); }
  updateProduct(id: string, product: Partial<Product>): Promise<Product> { return patch<Product>(`/products/${id}`, product); }
  deleteProduct(id: string): Promise<void> { return del<void>(`/products/${id}`); }
  createQuickProduct(payload: QuickProductPayload): Promise<VariantWithProduct> { return post<VariantWithProduct>("/products/quick", payload); }

  getVariantGroups(): Promise<VariantGroup[]> { return get<VariantGroup[]>("/variant-groups"); }
  createVariantGroup(group: Omit<VariantGroup, "id">): Promise<VariantGroup> { return post<VariantGroup>("/variant-groups", group); }
  updateVariantGroup(id: string, group: Partial<VariantGroup>): Promise<VariantGroup> { return patch<VariantGroup>(`/variant-groups/${id}`, group); }
  deleteVariantGroup(id: string): Promise<void> { return del<void>(`/variant-groups/${id}`); }

  getVariants(branchId?: string, options?: { assortment?: boolean }): Promise<VariantWithProduct[]> { return get<VariantWithProduct[]>(`/variants${qs({ branchId, assortment: options?.assortment ? "1" : undefined })}`); }
  createVariant(variant: Omit<Variant, "id">): Promise<Variant> { return post<Variant>("/variants", variant); }
  updateVariant(id: string, variant: Partial<Variant>): Promise<Variant> { return patch<Variant>(`/variants/${id}`, variant); }
  deleteVariant(id: string): Promise<void> { return del<void>(`/variants/${id}`); }
  searchVariants(query: string): Promise<VariantWithProduct[]> { return get<VariantWithProduct[]>(`/variants/search${qs({ q: query })}`); }

  getProductCategories(): Promise<ProductCategory[]> { return get<ProductCategory[]>("/product-categories"); }
  createProductCategory(category: Omit<ProductCategory, "id">): Promise<ProductCategory> { return post<ProductCategory>("/product-categories", category); }
  updateProductCategory(id: string, category: Partial<ProductCategory>): Promise<ProductCategory> { return patch<ProductCategory>(`/product-categories/${id}`, category); }
  deleteProductCategory(id: string): Promise<void> { return del<void>(`/product-categories/${id}`); }

  getVariantPrices(): Promise<VariantPrice[]> { return get<VariantPrice[]>("/variant-prices"); }
  bulkSetVariantPrices(priceListId: string, changes: { variantId: string; from: number; price: number }[]): Promise<{ updated: number; skipped: string[] }> {
    return post("/variant-prices/bulk", { priceListId, changes });
  }
  getLastSuppliers(): Promise<{ variantId: string; supplierId: string; supplierName: string }[]> { return get("/purchases/last-suppliers"); }
  removeVariantPrice(variantId: string, priceListId: string): Promise<void> { return del<void>(`/variant-prices${qs({ variantId, priceListId })}`); }
  createPriceList(input: { name: string; copyFromId?: string }): Promise<import('@/types').PriceList> { return post("/price-lists", input); }
  renamePriceList(id: string, name: string): Promise<import('@/types').PriceList> { return patch(`/price-lists/${id}`, { name }); }
  setVariantPrice(variantId: string, priceListId: string, price: number): Promise<VariantPrice> { return put<VariantPrice>("/variant-prices", { variantId, priceListId, price }); }

  getWholesaleTiers(): Promise<WholesaleTier[]> { return get<WholesaleTier[]>("/wholesale-tiers"); }
  createWholesaleTier(tier: Omit<WholesaleTier, "id">): Promise<WholesaleTier> { return post<WholesaleTier>("/wholesale-tiers", tier); }
  updateWholesaleTier(id: string, tier: Partial<WholesaleTier>): Promise<WholesaleTier> { return patch<WholesaleTier>(`/wholesale-tiers/${id}`, tier); }
  deleteWholesaleTier(id: string): Promise<void> { return del<void>(`/wholesale-tiers/${id}`); }

  getStock(branchId: string): Promise<Stock[]> { return get<Stock[]>(`/stock${qs({ branchId })}`); }
  setMinStock(branchId: string, variantId: string, minQuantity: number | null): Promise<Stock> { return put<Stock>("/stock/minimum", { branchId, variantId, minQuantity }); }
  getInventoryMovements(branchId: string): Promise<InventoryMovement[]> { return get<InventoryMovement[]>(`/inventory-movements${qs({ branchId })}`); }
  getInventoryLines(movementId: string): Promise<InventoryLine[]> { return get<InventoryLine[]>(`/inventory-lines/${movementId}`); }
  createAdjustment(branchId: string, variantId: string, quantity: number, notes: string): Promise<InventoryMovement> { return post<InventoryMovement>("/stock/adjustments", { branchId, variantId, quantity, notes }); }
  getStockByVariant(variantId: string): Promise<{ branchId: string; branchName: string; quantity: number }[]> { return get(`/stock/by-variant/${variantId}`); }

  getCustomers(): Promise<Customer[]> { return get<Customer[]>("/customers"); }
  createCustomer(customer: Omit<Customer, "id">): Promise<Customer> { return post<Customer>("/customers", customer); }
  updateCustomer(id: string, customer: Partial<Customer>): Promise<Customer> { return patch<Customer>(`/customers/${id}`, customer); }
  searchCustomers(query: string): Promise<Customer[]> { return get<Customer[]>(`/customers/search${qs({ q: query })}`); }
  getCustomerAccount(customerId: string): Promise<import('@/types').CustomerAccount> { return get(`/customers/${encodeURIComponent(customerId)}/account`); }
  setCustomerCredit(customerId: string, creditLimit: number | null): Promise<Customer> { return put(`/customers/${encodeURIComponent(customerId)}/credit`, { creditLimit }); }
  registerAccountPayment(customerId: string, input: { branchId: string; amount: number; method: Exclude<import('@/types').PaymentMethod, 'ACCOUNT'>; sessionId?: string; notes?: string }): Promise<{ id: string; balanceAfter: number }> {
    return post(`/customers/${encodeURIComponent(customerId)}/account/payments`, input);
  }
  adjustCustomerAccount(customerId: string, input: { branchId: string; amount: number; notes: string }): Promise<{ id: string; balanceAfter: number }> {
    return post(`/customers/${encodeURIComponent(customerId)}/account/adjustments`, input);
  }

  createSale(
    branchId: string, sessionId: string, customerId: string | null, docType: DocumentType,
    lines: Omit<SalesLine, "id" | "salesDocumentId">[], payments: Omit<Payment, "id" | "salesDocumentId" | "cashSessionId" | "createdAt">[],
    discountReason?: string, discountApprovalId?: string, quoteId?: string, options?: import('@/types').SaleOptions,
  ): Promise<{ document: SalesDocument; dteRequest: DTERequest }> {
    // Con 20 s sin respuesta la caja deja de esperar y guarda la venta para reintentarla
    // con la misma clave (si sí llegó, el servidor devuelve la misma venta).
    return request("/sales", {
      method: "POST",
      body: JSON.stringify({ branchId, sessionId, customerId, docType, lines, payments, discountReason, discountApprovalId, quoteId, clientId: options?.clientId, offlineAt: options?.offlineAt }),
    }, 20_000);
  }
  getPosSettings(): Promise<import('@/types').PosSettings> { return get("/settings/pos"); }
  getDiscountApprovers(branchId: string): Promise<import('@/types').DiscountApprover[]> { return get(`/discount-approvers${qs({ branchId })}`); }
  requestDiscountApproval(input: { branchId: string; approverId: string; password: string; maxExcess: number; reason: string }): Promise<import('@/types').DiscountApproval> {
    return post("/discount-approvals", input);
  }
  getSales(branchId: string, sessionId?: string): Promise<SalesDocument[]> { return get<SalesDocument[]>(`/sales${qs({ branchId, sessionId })}`); }
  getReceipt(saleId: string): Promise<import('@/types').Receipt> { return get(`/sales/${saleId}/receipt`); }
  getSaleDetail(saleId: string): Promise<{ document: SalesDocument; lines: SalesLine[]; payments: Payment[]; dte: DTERequest | null }> { return get(`/sales/${saleId}`); }
  voidSaleInternal(saleId: string, reason: string): Promise<SalesDocument> { return post<SalesDocument>(`/sales/${saleId}/void`, { reason }); }

  createCreditNote(
    originalSaleId: string, refType: RefType, lines: { variantId: string; quantity: number }[], refundMethod: PaymentMethod,
  ): Promise<{ document: SalesDocument; dteRequest: DTERequest }> {
    return post("/sales/credit-notes", { originalSaleId, refType, lines, refundMethod });
  }
  retryDTE(dteRequestId: string): Promise<DTERequest> { return post<DTERequest>(`/dte-requests/${dteRequestId}/retry`); }

  getSuppliers(): Promise<Supplier[]> { return get<Supplier[]>("/suppliers"); }
  createSupplier(supplier: Omit<Supplier, "id">): Promise<Supplier> { return post<Supplier>("/suppliers", supplier); }
  updateSupplier(id: string, supplier: Partial<Supplier>): Promise<Supplier> { return patch<Supplier>(`/suppliers/${id}`, supplier); }

  getPurchases(branchId: string): Promise<PurchaseInvoice[]> { return get<PurchaseInvoice[]>(`/purchases${qs({ branchId })}`); }
  createPurchase(
    branchId: string, supplierId: string, invoiceNumber: string, invoiceDate: string, notes: string,
    lines: { variantId: string; quantity: number; unitCost: number; expiryDate?: string }[],
    payment?: { paid?: boolean; dueDate?: string | null; method?: import('@/types').SupplierPaymentMethod },
  ): Promise<PurchaseInvoice> {
    return post<PurchaseInvoice>("/purchases", { branchId, supplierId, invoiceNumber, invoiceDate, notes, lines, payment });
  }
  getPayables(filters: { branchId?: string; status?: 'pending' | 'overdue' | 'all'; supplierId?: string }): Promise<import('@/types').Payable[]> {
    return get(`/payables${qs({ branchId: filters.branchId, status: filters.status, supplierId: filters.supplierId })}`);
  }
  getSupplierPayments(purchaseInvoiceId: string): Promise<import('@/types').SupplierPayment[]> { return get(`/purchases/${encodeURIComponent(purchaseInvoiceId)}/payments`); }
  paySupplier(purchaseInvoiceId: string, input: { amount: number; method: import('@/types').SupplierPaymentMethod; paidAt?: string; notes?: string; sessionId?: string }): Promise<{ id: string; paidAmount: number; pending: number }> {
    return post(`/purchases/${encodeURIComponent(purchaseInvoiceId)}/payments`, input);
  }
  setPurchaseDueDate(purchaseInvoiceId: string, dueDate: string | null): Promise<{ id: string; dueDate?: string }> {
    return put(`/purchases/${encodeURIComponent(purchaseInvoiceId)}/due-date`, { dueDate });
  }
  getSupplierCredits(filters: { branchId?: string; supplierId?: string } = {}): Promise<import('@/types').SupplierCredit[]> {
    return get(`/supplier-credits${qs({ branchId: filters.branchId, supplierId: filters.supplierId })}`);
  }
  paySupplierWithCredit(purchaseInvoiceId: string, amount?: number): Promise<import('@/types').SupplierCreditPaymentResult> {
    return post(`/purchases/${encodeURIComponent(purchaseInvoiceId)}/credit-payments`, amount === undefined ? {} : { amount });
  }
  getSalesPatterns(filters: { branchId?: string; from: string; to: string }): Promise<import('@/types').SalesPatterns> {
    return get(`/reports/sales-patterns${qs({ branchId: filters.branchId, from: filters.from, to: filters.to })}`);
  }
  getVatReport(month: string): Promise<import('@/types').VatReport> {
    return get(`/reports/vat${qs({ month })}`);
  }
  getDaySummary(branchId: string, date: string): Promise<import('@/types').DaySummary> {
    return get(`/reports/day-summary${qs({ branchId, date })}`);
  }
  searchWarranties(q: string): Promise<import('@/types').WarrantySaleLine[]> {
    return get(`/warranties/search${qs({ q })}`);
  }
  getWarrantyClaims(filters: { branchId?: string; status?: 'open' | 'closed' | 'all'; search?: string }): Promise<import('@/types').WarrantyClaim[]> {
    return get(`/warranty-claims${qs({ branchId: filters.branchId, status: filters.status, search: filters.search || undefined })}`);
  }
  getWarrantyClaim(id: string): Promise<import('@/types').WarrantyClaim> {
    return get(`/warranty-claims/${encodeURIComponent(id)}`);
  }
  createWarrantyClaim(input: import('@/types').WarrantyClaimInput): Promise<import('@/types').WarrantyClaim> {
    return post(`/warranty-claims`, input);
  }
  updateWarrantyClaimStatus(id: string, input: { status: import('@/types').WarrantyClaimStatus; note?: string; resolution?: import('@/types').WarrantyResolution; resolutionNotes?: string }): Promise<import('@/types').WarrantyClaim> {
    return post(`/warranty-claims/${encodeURIComponent(id)}/status`, input);
  }
  getDeadStock(branchId: string, days: number): Promise<import('@/types').DeadStockReport> {
    return get(`/reports/dead-stock${qs({ branchId, days: String(days) })}`);
  }
  getBackup(range: { from: string; to: string }): Promise<import('@/types').BackupData> {
    return get(`/backup${qs({ from: range.from, to: range.to })}`);
  }
  getActivePromotions(branchId: string): Promise<import('@/types').ActivePromotion[]> { return get(`/promotions/active${qs({ branchId })}`); }
  getPromotions(): Promise<import('@/types').Promotion[]> { return get("/promotions"); }
  createPromotion(input: import('@/types').PromotionInput): Promise<{ id: string }> { return post("/promotions", input); }
  updatePromotion(id: string, input: import('@/types').PromotionInput): Promise<{ id: string }> { return put(`/promotions/${encodeURIComponent(id)}`, input); }
  setPromotionActive(id: string, isActive: boolean): Promise<{ id: string; isActive: boolean }> { return post(`/promotions/${encodeURIComponent(id)}/active`, { isActive }); }
  deletePromotion(id: string): Promise<{ id: string }> { return del(`/promotions/${encodeURIComponent(id)}`); }
  getQuotes(filters: { branchId?: string; status?: import('@/types').QuoteListStatus; search?: string }): Promise<import('@/types').QuoteSummary[]> {
    return get(`/quotes${qs({ branchId: filters.branchId, status: filters.status, search: filters.search || undefined })}`);
  }
  getQuote(id: string): Promise<import('@/types').Quote> { return get(`/quotes/${encodeURIComponent(id)}`); }
  createQuote(input: import('@/types').QuoteInput): Promise<{ id: string; number: number; total: number }> { return post("/quotes", input); }
  updateQuote(id: string, input: import('@/types').QuoteInput): Promise<{ id: string; number: number; total: number }> { return put(`/quotes/${encodeURIComponent(id)}`, input); }
  cancelQuote(id: string): Promise<{ id: string }> { return post(`/quotes/${encodeURIComponent(id)}/cancel`, {}); }
  getStockLots(filters: { branchId?: string; status?: import('@/types').StockLotStatus; days?: number }): Promise<import('@/types').StockLot[]> {
    return get(`/stock-lots${qs({ branchId: filters.branchId, status: filters.status, days: filters.days === undefined ? undefined : String(filters.days) })}`);
  }
  createStockLot(input: { branchId: string; variantId: string; expiryDate: string; quantity: number; notes?: string }): Promise<{ id: string }> { return post("/stock-lots", input); }
  writeOffStockLot(id: string, input: { quantity: number; notes?: string }): Promise<{ id: string; quantity: number; stock: number; closed: boolean }> {
    return post(`/stock-lots/${encodeURIComponent(id)}/write-off`, input);
  }
  updateStockLot(id: string, patch: { quantity?: number; expiryDate?: string; notes?: string | null }): Promise<{ id: string; quantity: number; expiryDate: string; closed: boolean }> {
    return put(`/stock-lots/${encodeURIComponent(id)}`, patch);
  }
  closeStockLot(id: string): Promise<{ id: string }> { return post(`/stock-lots/${encodeURIComponent(id)}/close`, {}); }
  getSupplierReturns(filters: { branchId?: string; supplierId?: string; from: string; to: string }): Promise<import('@/types').SupplierReturnList> {
    return get(`/supplier-returns${qs({ branchId: filters.branchId, supplierId: filters.supplierId, from: filters.from, to: filters.to })}`);
  }
  getSupplierReturn(id: string): Promise<import('@/types').SupplierReturn> { return get(`/supplier-returns/${encodeURIComponent(id)}`); }
  getSupplierReturnable(purchaseInvoiceId: string): Promise<import('@/types').SupplierReturnable> {
    return get(`/supplier-returns/returnable${qs({ purchaseInvoiceId })}`);
  }
  createSupplierReturn(input: import('@/types').SupplierReturnInput): Promise<import('@/types').SupplierReturn> { return post('/supplier-returns', input); }
  voidSupplierReturn(id: string): Promise<import('@/types').SupplierReturn> { return post(`/supplier-returns/${encodeURIComponent(id)}/void`, {}); }
  getStockHistory(filters: { branchId: string; variantId: string; from: string; to: string }): Promise<import('@/types').StockHistory> {
    return get(`/stock/history${qs({ branchId: filters.branchId, variantId: filters.variantId, from: filters.from, to: filters.to })}`);
  }
  getStockLosses(filters: { branchId?: string; from: string; to: string; reason?: import('@/types').StockLossReason }): Promise<import('@/types').StockLossReport> {
    return get(`/stock-losses${qs({ branchId: filters.branchId, from: filters.from, to: filters.to, reason: filters.reason })}`);
  }
  registerStockLoss(input: { branchId: string; reason: import('@/types').StockLossReason; notes?: string; lines: { variantId: string; quantity: number }[] }): Promise<{ movementId: string; count: number }> {
    return post('/stock-losses', input);
  }
  voidStockLoss(id: string): Promise<{ id: string; stock: number }> { return post(`/stock-losses/${encodeURIComponent(id)}/void`, {}); }
  getExpenses(filters: { branchId?: string; from: string; to: string }): Promise<import('@/types').Expense[]> {
    return get(`/expenses${qs({ branchId: filters.branchId, from: filters.from, to: filters.to })}`);
  }
  createExpense(input: import('@/types').ExpenseInput): Promise<{ id: string }> { return post("/expenses", input); }
  deleteExpense(id: string): Promise<{ id: string }> { return del(`/expenses/${encodeURIComponent(id)}`); }
  getMonthlyResults(filters: { branchId?: string; month: string }): Promise<import('@/types').MonthlyResults> {
    return get(`/reports/results${qs({ branchId: filters.branchId, month: filters.month })}`);
  }
  updatePurchaseInvoice(id: string, patchBody: Partial<PurchaseInvoice>): Promise<PurchaseInvoice> { return patch<PurchaseInvoice>(`/purchases/${id}`, patchBody); }
  sendPurchaseInvoiceToSII(id: string): Promise<PurchaseInvoice> { return post<PurchaseInvoice>(`/purchases/${id}/send-sii`); }
  getPurchaseLines(purchaseInvoiceId: string): Promise<PurchaseLine[]> { return get<PurchaseLine[]>(`/purchases/${purchaseInvoiceId}/lines`); }

  getEmployees(branchId: string): Promise<Employee[]> { return get<Employee[]>(`/employees${qs({ branchId })}`); }
  createEmployee(employee: Omit<Employee, "id">): Promise<Employee> { return post<Employee>("/employees", employee); }
  updateEmployee(id: string, employee: Partial<Employee>): Promise<Employee> { return patch<Employee>(`/employees/${id}`, employee); }
  getEmployeeAdvances(employeeId: string): Promise<EmployeeAdvance[]> { return get<EmployeeAdvance[]>(`/employees/${employeeId}/advances`); }
  getEmployeeAbsences(filters: { branchId: string; from: string; to: string; employeeId?: string }): Promise<EmployeeAbsence[]> {
    return get<EmployeeAbsence[]>(`/employee-absences${qs(filters)}`);
  }
  createEmployeeAbsence(employeeId: string, input: EmployeeAbsenceInput): Promise<EmployeeAbsence> {
    return post<EmployeeAbsence>(`/employees/${encodeURIComponent(employeeId)}/absences`, input);
  }
  updateEmployeeAbsence(id: string, input: Partial<EmployeeAbsenceInput>): Promise<EmployeeAbsence> {
    return patch<EmployeeAbsence>(`/employee-absences/${encodeURIComponent(id)}`, input);
  }
  async deleteEmployeeAbsence(id: string): Promise<void> { await del(`/employee-absences/${encodeURIComponent(id)}`); }
  listEmployeeAdvances(filters: { branchId: string; month: string }): Promise<EmployeeAdvance[]> {
    return get<EmployeeAdvance[]>(`/employee-advances${qs(filters)}`);
  }
  createEmployeeAdvance(employeeId: string, input: EmployeeAdvanceInput): Promise<EmployeeAdvance> {
    return post<EmployeeAdvance>(`/employees/${encodeURIComponent(employeeId)}/advances`, input);
  }
  getEmployeeAdvanceReceipt(id: string): Promise<EmployeeAdvanceReceipt> { return get<EmployeeAdvanceReceipt>(`/employee-advances/${encodeURIComponent(id)}`); }
  voidEmployeeAdvance(id: string, input: { sessionId?: string }): Promise<EmployeeAdvance> {
    return post<EmployeeAdvance>(`/employee-advances/${encodeURIComponent(id)}/void`, input);
  }
  getPayroll(filters: { branchId: string; month: string }): Promise<PayrollMonth> { return get<PayrollMonth>(`/payroll${qs(filters)}`); }
  createPayrollItem(employeeId: string, input: Omit<PayrollItem, "id" | "employeeId" | "createdAt">): Promise<PayrollItem> {
    return post<PayrollItem>(`/employees/${encodeURIComponent(employeeId)}/payroll-items`, input);
  }
  async deletePayrollItem(id: string): Promise<void> { await del(`/payroll-items/${encodeURIComponent(id)}`); }

  getUsers(): Promise<User[]> { return get<User[]>("/users"); }
  createUser(user: Omit<User, "id"> & { password: string }): Promise<User> { return post<User>("/users", user); }
  updateUser(id: string, user: Partial<User>): Promise<User> { return patch<User>(`/users/${id}`, user); }
  async resetUserPassword(userId: string, newPassword: string): Promise<void> { await post<void>(`/users/${userId}/password`, { newPassword }); }

  getDailySalesReport(branchId: string, date: string): Promise<DailySalesReport> { return get<DailySalesReport>(`/reports/daily-sales${qs({ branchId, date })}`); }

  getAuditLogs(entityType?: string, entityId?: string, filters: import('@/types').AuditFilters = {}): Promise<AuditLog[]> {
    return get(`/audit-logs${qs({ entityType, entityId, ...filters, offset: filters.offset?.toString() })}`);
  }
}
