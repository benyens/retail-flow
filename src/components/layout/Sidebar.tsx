import { useId, useState } from 'react';
import { NavLink } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import {
  DatabaseBackup,
  Landmark,
  CalendarCheck,
  ShieldCheck,
  PackageX,
  ShoppingCart,
  Receipt,
  RotateCcw,
  ArrowLeftRight,
  Clock,
  Package,
  Tags,
  Boxes,
  Truck,
  Users,
  BarChart3,
  Shield,
  Settings,
  LogOut,
  ChevronDown,
  DollarSign,
  KeyRound,
  LayoutDashboard,
  Building,
  ClipboardCheck,
  TrendingUp,
  Wallet,
  Hourglass,
  Undo2,
  PackageMinus,
  Calculator,
  FileText,
  BadgePercent,
  Activity,
  Tag,
  HandCoins,
  ClipboardList,
  CalendarClock,
} from 'lucide-react';
import { useApp } from '@/state/AppContext';
import { cn } from '@/lib/utils';
import type { UserRole } from '@/types';
import ChangePasswordDialog from './ChangePasswordDialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

type NavItem = { to: string; icon: LucideIcon; label: string; end?: boolean; adminOnly?: boolean };
/** `managers`: solo ADMIN y MANAGER. `adminOnly` en un ítem: solo ADMIN. */
type NavGroup = { label: string; managers?: boolean; items: NavItem[] };

/**
 * Destinos agrupados por tarea (DESIGN.md): con ~35 destinos, un grupo con nombre se
 * encuentra antes que un ítem en una lista plana.
 */
const NAV: NavGroup[] = [
  {
    label: 'Hoy',
    managers: true,
    items: [
      { to: '/inicio', icon: LayoutDashboard, label: 'Inicio' },
      { to: '/admin/resumen-dia', icon: CalendarCheck, label: 'Resumen del día' },
    ],
  },
  {
    label: 'Caja',
    items: [
      { to: '/pos', icon: ShoppingCart, label: 'Venta', end: true },
      { to: '/pos/ventas', icon: Receipt, label: 'Ventas del día' },
      { to: '/pos/devoluciones', icon: RotateCcw, label: 'Devoluciones' },
      { to: '/pos/movimientos', icon: ArrowLeftRight, label: 'Movimientos' },
      { to: '/pos/cerrar', icon: Clock, label: 'Cierre de caja' },
      { to: '/cotizaciones', icon: FileText, label: 'Cotizaciones' },
      { to: '/garantias', icon: ShieldCheck, label: 'Garantías' },
    ],
  },
  {
    label: 'Productos y precios',
    managers: true,
    items: [
      { to: '/admin/catalogo', icon: Package, label: 'Catálogo' },
      { to: '/admin/precios', icon: DollarSign, label: 'Precios' },
      { to: '/admin/promociones', icon: BadgePercent, label: 'Promociones' },
      { to: '/admin/etiquetas', icon: Tag, label: 'Etiquetas' },
      { to: '/admin/mayorista', icon: Tags, label: 'Mayorista' },
    ],
  },
  {
    label: 'Inventario',
    managers: true,
    items: [
      { to: '/admin/stock', icon: Boxes, label: 'Stock' },
      { to: '/admin/vencimientos', icon: Hourglass, label: 'Vencimientos' },
      { to: '/admin/mermas', icon: PackageMinus, label: 'Mermas' },
      { to: '/admin/traslados', icon: Truck, label: 'Traslados' },
      { to: '/admin/inventario', icon: ClipboardCheck, label: 'Toma de inventario' },
      { to: '/admin/pedido', icon: ClipboardList, label: 'Pedido sugerido' },
      { to: '/admin/sin-movimiento', icon: PackageX, label: 'Sin movimiento' },
    ],
  },
  {
    label: 'Compras',
    managers: true,
    items: [
      { to: '/admin/facturas', icon: Receipt, label: 'Facturas' },
      { to: '/admin/por-pagar', icon: CalendarClock, label: 'Por pagar' },
      { to: '/admin/devoluciones-proveedor', icon: Undo2, label: 'Devoluciones a proveedor' },
    ],
  },
  {
    label: 'Clientes y personal',
    managers: true,
    items: [
      { to: '/admin/clientes', icon: HandCoins, label: 'Clientes y fiado' },
      { to: '/admin/employees', icon: Users, label: 'Personal y sueldos' },
    ],
  },
  {
    label: 'Números',
    managers: true,
    items: [
      { to: '/admin/reports', icon: BarChart3, label: 'Reportes' },
      { to: '/admin/ganancia', icon: TrendingUp, label: 'Ganancia' },
      { to: '/admin/gastos', icon: Wallet, label: 'Gastos y resultado' },
      { to: '/admin/horarios', icon: Activity, label: 'Ventas por hora y cajero' },
      { to: '/admin/cierres', icon: Calculator, label: 'Cierres de caja' },
      { to: '/admin/iva', icon: Landmark, label: 'IVA del mes', adminOnly: true },
    ],
  },
  {
    label: 'Configuración',
    managers: true,
    items: [
      { to: '/admin/users', icon: Settings, label: 'Usuarios', adminOnly: true },
      { to: '/admin/sucursales', icon: Building, label: 'Empresa y locales', adminOnly: true },
      { to: '/admin/audit', icon: Shield, label: 'Auditoría', adminOnly: true },
      { to: '/admin/respaldo', icon: DatabaseBackup, label: 'Respaldo en Excel', adminOnly: true },
    ],
  },
];

const ROLE_LABEL: Record<UserRole, string> = { ADMIN: 'Administrador', MANAGER: 'Encargado', CASHIER: 'Cajero/a' };

/** Grupos y destinos que ve cada rol (un grupo sin destinos no se muestra). */
function navFor(role: UserRole | undefined): NavGroup[] {
  const manager = role === 'ADMIN' || role === 'MANAGER';
  return NAV
    .filter((g) => !g.managers || manager)
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.adminOnly || role === 'ADMIN') }))
    .filter((g) => g.items.length > 0);
}

// Fila del menú: 44 px en celular (dedo), 36 px con mouse. El ítem actual se marca con
// fondo, negrita y una barra verde (color + forma + peso, se entiende sin ver el color).
const rowBase =
  'relative flex items-center gap-3 rounded-md px-3 min-h-11 md:min-h-9 text-base md:text-sm transition-colors ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar';
const rowIdle = 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground';
const rowCurrent =
  'bg-sidebar-accent text-sidebar-accent-foreground font-semibold ' +
  'before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r-sm before:bg-sidebar-primary';

/**
 * Navegación principal. En escritorio va fija a la izquierda; en celular se
 * muestra dentro de un panel deslizable (ver MainLayout) y `onNavigate` lo cierra
 * al elegir una opción.
 */
export default function Sidebar({ className, onNavigate }: { className?: string; onNavigate?: () => void }) {
  const { auth, logout, selectedBranch, branches, setSelectedBranch, currentSession, selectedCashRegister, setSelectedCashRegister } = useApp();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const role = auth.user?.role;
  const groups = navFor(role);
  const registerOpen = !!currentSession;
  // El menú se dibuja dos veces (fijo en escritorio y en el panel del celular): ids únicos.
  const idBase = useId();

  return (
    <aside className={cn('w-64 bg-sidebar text-sidebar-foreground flex flex-col h-dvh', className)}>
      {/* Nombre del sistema como texto (no hay logo) y quién está conectado. */}
      <div className="px-4 pt-4 pb-3">
        <p className="text-base font-bold tracking-tight text-sidebar-accent-foreground">Retail Flow</p>
        <p className="text-xs text-sidebar-muted truncate">
          {auth.user?.name}
          {role && ROLE_LABEL[role] !== auth.user?.name ? ` · ${ROLE_LABEL[role]}` : ''}
        </p>
      </div>

      {/* Dónde se está trabajando: sucursal y caja. */}
      <div className="px-3 pb-3 border-b border-sidebar-border space-y-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="w-full h-auto min-h-11 justify-between px-3 py-1.5 text-left text-sidebar-accent-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-sidebar-ring focus-visible:ring-offset-sidebar"
            >
              <span className="min-w-0">
                <span className="block text-xs font-normal text-sidebar-muted">Sucursal</span>
                <span className="block truncate font-semibold">{selectedBranch?.name || 'Elegir sucursal'}</span>
              </span>
              <ChevronDown className="w-4 h-4 ml-2 shrink-0" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {branches.map(branch => (
              <DropdownMenuItem key={branch.id} onClick={() => { setSelectedBranch(branch); onNavigate?.(); }}>
                {branch.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {selectedCashRegister && (
          <div className="px-3 py-2 rounded-md bg-sidebar-accent flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm text-sidebar-accent-foreground truncate">{selectedCashRegister.name}</p>
              <p className={cn('text-xs flex items-center gap-1.5', registerOpen ? 'text-sidebar-primary' : 'text-sidebar-muted')}>
                {/* El punto marca el estado real de la caja; no parpadea. */}
                <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
                {!currentSession ? 'Cerrada' : currentSession.userId === auth.user?.id ? 'Abierta' : 'Abierta por otra persona'}
              </p>
            </div>
            {/* Admin y encargado pueden soltar la caja y volver a la vista general. */}
            {role !== 'CASHIER' && (
              <Button variant="ghost" size="sm" className="h-8 px-2 text-xs text-sidebar-foreground hover:text-sidebar-accent-foreground hover:bg-sidebar-border focus-visible:ring-sidebar-ring focus-visible:ring-offset-sidebar"
                onClick={() => { setSelectedCashRegister(null); onNavigate?.(); }}>
                Soltar
              </Button>
            )}
          </div>
        )}
      </div>

      <nav aria-label="Principal" className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 space-y-4 scrollbar-thin">
        {groups.map((group, gi) => (
          <div key={group.label}>
            <p id={`${idBase}-g${gi}`} className="px-3 mb-1 text-xs font-medium text-sidebar-muted">
              {group.label}
            </p>
            <ul aria-labelledby={`${idBase}-g${gi}`} className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    onClick={onNavigate}
                    className={({ isActive }) => cn(rowBase, isActive ? rowCurrent : rowIdle)}
                  >
                    <item.icon className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-sidebar-border space-y-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button
          variant="ghost"
          className="w-full justify-start min-h-11 md:min-h-9 text-sidebar-foreground hover:text-sidebar-accent-foreground hover:bg-sidebar-accent focus-visible:ring-sidebar-ring focus-visible:ring-offset-sidebar"
          onClick={() => setPasswordOpen(true)}
        >
          <KeyRound className="w-[18px] h-[18px] mr-1" aria-hidden="true" />
          Cambiar contraseña
        </Button>
        <Button
          variant="ghost"
          className="w-full justify-start min-h-11 md:min-h-9 text-sidebar-foreground hover:text-sidebar-accent-foreground hover:bg-sidebar-accent focus-visible:ring-sidebar-ring focus-visible:ring-offset-sidebar"
          onClick={logout}
        >
          <LogOut className="w-[18px] h-[18px] mr-1" aria-hidden="true" />
          Cerrar sesión
        </Button>
      </div>
      <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
    </aside>
  );
}
