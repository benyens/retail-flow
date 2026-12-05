import RegisterGate from "@/modules/pos/components/RegisterGate";
import { lazy, Suspense, useEffect, useRef } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from "react-router-dom";
import { AppProvider, useApp } from "@/state/AppContext";
import LoginPage from "@/pages/LoginPage";
import MainLayout from "@/components/layout/MainLayout";
import POSPage from "@/modules/pos/pages/POSPage";
import NotFound from "./pages/NotFound";
// Las páginas secundarias se cargan al abrirlas: el POS y el login abren más rápido
// (sobre todo en celular), y librerías pesadas como la de Excel no van en la carga inicial.
const AuditPage = lazy(() => import("@/modules/admin/pages/AuditPage"));
const SalesHistoryPage = lazy(() => import("./modules/pos/pages/SalesHistoryPage"));
const CashMovementsPage = lazy(() => import("@/modules/pos/pages/CashMovementsPage"));
const CashClosePage = lazy(() => import("@/modules/pos/pages/CashClosePage"));
const WholesalePage = lazy(() => import("@/modules/admin/pages/WholesalePage"));
const PriceManagementPage = lazy(() => import("@/modules/admin/pages/PriceManagmentPage"));
const ProductCatalogPage = lazy(() => import("@/modules/admin/pages/ProductCatalogPage"));
const PurchaseEntryPage = lazy(() => import("@/modules/purchases/pages/PurchaseEntryPage"));
const PurchaseListPage = lazy(() => import("@/modules/purchases/pages/PurchaseListPage"));
const ReportsPage = lazy(() => import("@/modules/admin/pages/ReportsPage"));
const StockPage = lazy(() => import("@/modules/admin/pages/StockPage"));
const StockHistoryPage = lazy(() => import("@/modules/admin/pages/StockHistoryPage"));
const EmployeesPage = lazy(() => import("@/modules/admin/pages/EmployeesPage"));
const ReceiptPage = lazy(() => import("@/pages/ReceiptPage"));
const OfflineReceiptPage = lazy(() => import("@/pages/OfflineReceiptPage"));
const CashClosePrintPage = lazy(() => import("@/pages/CashClosePrintPage"));
const QuotePrintPage = lazy(() => import("@/pages/QuotePrintPage"));
const SupplierReturnPrintPage = lazy(() => import("@/pages/SupplierReturnPrintPage"));
const PayrollPrintPage = lazy(() => import("@/pages/PayrollPrintPage"));
const AdvanceReceiptPrintPage = lazy(() => import("@/pages/AdvanceReceiptPrintPage"));
const SupplierReturnsPage = lazy(() => import("@/modules/purchases/pages/SupplierReturnsPage"));
const WarrantyPrintPage = lazy(() => import("@/pages/WarrantyPrintPage"));
const DaySummaryPrintPage = lazy(() => import("@/pages/DaySummaryPrintPage"));
const DaySummaryPage = lazy(() => import("@/modules/admin/pages/DaySummaryPage"));
const WarrantyPage = lazy(() => import("@/modules/pos/pages/WarrantyPage"));
const QuotesPage = lazy(() => import("@/modules/pos/pages/QuotesPage"));
const QuoteEditorPage = lazy(() => import("@/modules/pos/pages/QuoteEditorPage"));
const CashClosingsPage = lazy(() => import("@/modules/admin/pages/CashClosingsPage"));
const DashboardPage = lazy(() => import("@/modules/admin/pages/DashboardPage"));
const OrganizationPage = lazy(() => import("@/modules/admin/pages/OrganizationPage"));
const UsersPage = lazy(() => import("@/modules/admin/pages/UsersPage"));
const TransfersPage = lazy(() => import("@/modules/admin/pages/TransfersPage"));
const StockCountPage = lazy(() => import("@/modules/admin/pages/StockCountPage"));
const ProfitPage = lazy(() => import("@/modules/admin/pages/ProfitPage"));
const ImportCatalogPage = lazy(() => import("@/modules/admin/pages/ImportCatalogPage"));
const LabelsPage = lazy(() => import("@/modules/admin/pages/LabelsPage"));
const CustomersPage = lazy(() => import("@/modules/admin/pages/CustomersPage"));
const ReorderPage = lazy(() => import("@/modules/admin/pages/ReorderPage"));
const PayablesPage = lazy(() => import("@/modules/admin/pages/PayablesPage"));
const ExpensesPage = lazy(() => import("@/modules/admin/pages/ExpensesPage"));
const ExpiryPage = lazy(() => import("@/modules/admin/pages/ExpiryPage"));
const BulkPricePage = lazy(() => import("@/modules/admin/pages/BulkPricePage"));
const PromotionsPage = lazy(() => import("@/modules/admin/pages/PromotionsPage"));
const SalesPatternsPage = lazy(() => import("@/modules/admin/pages/SalesPatternsPage"));
const DeadStockPage = lazy(() => import("@/modules/admin/pages/DeadStockPage"));
const StockLossesPage = lazy(() => import("@/modules/admin/pages/StockLossesPage"));
const BackupPage = lazy(() => import("@/modules/admin/pages/BackupPage"));
const VatPage = lazy(() => import("@/modules/admin/pages/VatPage"));
const LabelsPrintPage = lazy(() => import("@/pages/LabelsPrintPage"));

const queryClient = new QueryClient();

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { auth } = useApp();
  const location = useLocation();
  if (!auth.isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}

function AdminRoute({ onlyAdmin = false }: { onlyAdmin?: boolean }) {
  const { auth } = useApp();
  const allowed = onlyAdmin ? auth.user?.role === 'ADMIN' : ['ADMIN', 'MANAGER'].includes(auth.user?.role ?? '');
  return allowed ? <Outlet /> : <div className="p-8" role="alert"><h1 className="text-xl font-bold">Acceso restringido</h1><p>No tienes permisos para esta sección.</p></div>;
}

function AppRoutes() {
  const { auth } = useApp();
  const location = useLocation();
  // Tras iniciar sesión vuelve a la página que se intentaba abrir (solo rutas internas).
  const from = (location.state as { from?: string } | null)?.from;
  const redirectAfterLogin = from && from.startsWith('/') && !from.startsWith('//') && from !== '/login' ? from : '/';
  const previousUser = useRef(auth.user?.id);
  useEffect(() => { if (previousUser.current !== auth.user?.id) { queryClient.clear(); previousUser.current = auth.user?.id; } }, [auth.user?.id]);

  return (
    <Routes>
      <Route path="/login" element={
        auth.isAuthenticated ? <Navigate to={redirectAfterLogin} replace /> : <LoginPage />
      } />
      
      {/* Fuera del menú lateral para que la impresión salga limpia. */}
      <Route path="/comprobante/sin-conexion/:clientId" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <OfflineReceiptPage />
          </Suspense>
        </ProtectedRoute>
      } />
      <Route path="/comprobante/:id" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <ReceiptPage />
          </Suspense>
        </ProtectedRoute>
      } />

      <Route path="/devolucion-proveedor/:id/imprimir" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <SupplierReturnPrintPage />
          </Suspense>
        </ProtectedRoute>
      } />
      <Route path="/liquidacion/imprimir" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <PayrollPrintPage />
          </Suspense>
        </ProtectedRoute>
      } />
      <Route path="/anticipo/:id/imprimir" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <AdvanceReceiptPrintPage />
          </Suspense>
        </ProtectedRoute>
      } />
      <Route path="/cotizacion/:id/imprimir" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <QuotePrintPage />
          </Suspense>
        </ProtectedRoute>
      } />

      <Route path="/resumen-dia/imprimir" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <DaySummaryPrintPage />
          </Suspense>
        </ProtectedRoute>
      } />

      <Route path="/garantia/:id/imprimir" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <WarrantyPrintPage />
          </Suspense>
        </ProtectedRoute>
      } />

      <Route path="/cierre/:id" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <CashClosePrintPage />
          </Suspense>
        </ProtectedRoute>
      } />

      <Route path="/etiquetas/imprimir" element={
        <ProtectedRoute>
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Cargando…</p>}>
            <LabelsPrintPage />
          </Suspense>
        </ProtectedRoute>
      } />

      <Route path="/" element={
        <ProtectedRoute>
          <MainLayout />
        </ProtectedRoute>
      }>
        {/* Administración entra al resumen; cajeros, directo a vender. */}
        <Route index element={<Navigate to={auth.user?.role === 'CASHIER' ? '/pos' : '/inicio'} replace />} />
        <Route path="pos" element={<RegisterGate><POSPage /></RegisterGate>} />

        {/* aquí usamos la página de historial de ventas */}
        <Route path="pos/ventas" element={<SalesHistoryPage mode="sales" />} />

        <Route path="pos/devoluciones" element={<SalesHistoryPage mode="returns" />} />
        <Route path="pos/movimientos" element={<RegisterGate><CashMovementsPage /></RegisterGate>} />
        <Route path="pos/cerrar" element={<RegisterGate><CashClosePage /></RegisterGate>} />
        <Route path="cotizaciones" element={<QuotesPage />} />
        <Route path="cotizaciones/nueva" element={<QuoteEditorPage key="nueva" />} />
        <Route path="cotizaciones/:id" element={<QuoteEditorPage key="editar" />} />
        <Route path="garantias" element={<WarrantyPage />} />
    
        <Route element={<AdminRoute />}>
        <Route path="inicio" element={<DashboardPage />} />
        <Route path="admin/catalogo" element={<ProductCatalogPage />} />
        <Route path="admin/importar" element={<ImportCatalogPage />} />
        <Route path="admin/etiquetas" element={<LabelsPage />} />
        <Route path="admin/clientes" element={<CustomersPage />} />
        <Route path="admin/pedido" element={<ReorderPage />} />
        <Route path="admin/por-pagar" element={<PayablesPage />} />
        <Route path="admin/precios" element={<PriceManagementPage />} />
        <Route path="admin/precios/actualizar" element={<BulkPricePage />} />
        <Route path="admin/promociones" element={<PromotionsPage />} />
        <Route path="admin/mayorista" element={<WholesalePage />} />
        <Route path="admin/ingresar-factura" element={<PurchaseEntryPage />} />
        <Route path="admin/stock" element={<StockPage />} />
        <Route path="admin/stock/historial" element={<StockHistoryPage />} />
        <Route path="admin/vencimientos" element={<ExpiryPage />} />
        <Route path="admin/mermas" element={<StockLossesPage />} />
        <Route path="admin/traslados" element={<TransfersPage />} />
        <Route path="admin/inventario" element={<StockCountPage />} />
        <Route path="admin/inventario/:id" element={<StockCountPage />} />
        <Route path="admin/facturas" element={<PurchaseListPage />} />
        <Route path="admin/devoluciones-proveedor" element={<SupplierReturnsPage />} />
        <Route path="admin/purchases" element={<Navigate to="/admin/facturas" replace />} />
        <Route path="admin/employees" element={<EmployeesPage />} />
        <Route path="admin/reports" element={<ReportsPage />} />
        <Route path="admin/ganancia" element={<ProfitPage />} />
        <Route path="admin/gastos" element={<ExpensesPage />} />
        <Route path="admin/cierres" element={<CashClosingsPage />} />
        <Route path="admin/horarios" element={<SalesPatternsPage />} />
        <Route path="admin/resumen-dia" element={<DaySummaryPage />} />
        <Route path="admin/sin-movimiento" element={<DeadStockPage />} />
        </Route>
        <Route element={<AdminRoute onlyAdmin />}>
          <Route path="admin/audit" element={<AuditPage />} />
          <Route path="admin/users" element={<UsersPage />} />
          <Route path="admin/sucursales" element={<OrganizationPage />} />
          <Route path="admin/respaldo" element={<BackupPage />} />
          <Route path="admin/iva" element={<VatPage />} />
        </Route>
      </Route>
      
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
