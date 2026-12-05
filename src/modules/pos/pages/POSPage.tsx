// src/modules/pos/pages/POSPage.tsx
import { branchPriceListId } from "@/utils/prices";
import {
  useEffect,
  useMemo,
  useState,
  useRef,
  KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useApp } from "@/state/AppContext";
import { apiClient, isOfflineError } from "@/api";
import { useOnline } from "@/offline/connectivity";
import { newClientId, queueSale, type PendingSale } from "@/offline/outbox";
import { loadPosSnapshot, savePosSnapshot, type PosSnapshot } from "@/offline/posSnapshot";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import {
  DollarSign,
  Clock,
  AlertCircle,
  Plus,
  Minus,
  Pencil,
  Boxes,
  Tag,
} from "lucide-react";
import { formatCurrency, formatDateTime } from "@/utils/format";
import { isGenericGroupName } from "@/utils/variantGroups";
import CashCounter from "@/components/CashCounter";
import { takePendingQuote } from "@/utils/quotes";
import { cartPromotions, promotionsFor } from "@/utils/promotions";
import type { ActivePromotion, PosSettings } from "@/types";
import { type CountDraft, countTotal, draftToCount } from "@/utils/cash";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

import type {
  Cart,
  CartLine,
  VariantWithProduct,
  WholesaleTier,
  VariantPrice,
  Stock,
  Customer,
  DocumentType,
  Employee,
} from "@/types";
import { recalculateCart } from "@/utils/wholesale";
import {
  PaymentDialog,
  PaymentDraft,
} from "@/modules/pos/components/PaymentDialog";
import { CustomerDialog } from "@/modules/pos/components/CustomerDialog";
import BarcodeScanButton from "@/components/BarcodeScanButton";
import { PriceEditDialog } from "@/modules/pos/components/PriceEditDialog";
import DiscountDialog from "@/modules/pos/components/DiscountDialog";
import ApprovalDialog from "@/modules/pos/components/ApprovalDialog";
import AccountPaymentDialog from "@/modules/pos/components/AccountPaymentDialog";
import { codeCandidates } from "@/utils/barcode";
import { applyDiscounts, cashierExcess, exceedsCashierCap, type DiscountRule } from "@/utils/discounts";
import type { DiscountApproval } from "@/types";
import { CashCloseDialog } from "@/modules/cash/components/CashCloseDialog";
import { CustomerEditDialog } from "@/modules/pos/components/CustomerEditDialog";
import { CashMovementDialog } from "@/modules/cash/components/CashMovementDialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

const emptyCart: Cart = {
  lines: [],
  groupSummaries: [],
  subtotal: 0,
  tax: 0,
  total: 0,
};

// por ahora lo dejamos siempre true; luego lo amarramos a roles (ADMIN / MANAGER)
const canEditPrice = true;

// ID seguro (fallback si randomUUID no está)
const newId = (prefix = "cart") => {
  const base =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2)}`;
  return `${prefix}-${base}`;
};

type BranchStockRow = {
  branchId: string;
  branchName: string;
  quantity: number;
};

type QuickCommand = { qty: number; text: string } | null;

const OFFLINE_APPROVAL = "Sin conexión no se puede pedir la autorización del encargado: quita o baja el descuento.";

export default function POSPage() {
  const { currentSession, selectedCashRegister, setCurrentSession, setSelectedCashRegister, auth, branches } = useApp();
  const foreignSession = !!currentSession && currentSession.userId !== auth.user?.id;
  const openSessions = useQuery({
    queryKey: ["open-sessions", selectedCashRegister?.branchId],
    queryFn: () => apiClient.getOpenSessions(selectedCashRegister!.branchId),
    enabled: foreignSession,
  });
  const ownerName = openSessions.data?.find((s) => s.id === currentSession?.id)?.userName;
  const navigate = useNavigate();
  // Sin conexión la caja sigue vendiendo con lo guardado en el equipo (ver offline/).
  const online = useOnline();
  const [company, setCompany] = useState<PosSettings["company"] | null>(null);
  const [dataVersion, setDataVersion] = useState(0);

  const [initialFund, setInitialFund] = useState("50000");
  // Fondo inicial contado por billetes (opcional): se guarda el detalle con la sesión.
  const [countingFund, setCountingFund] = useState(false);
  const [fundDraft, setFundDraft] = useState<CountDraft>({});
  const [isOpening, setIsOpening] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const customerSearchRef = useRef<HTMLInputElement | null>(null);

  // POS data
  const [query, setQuery] = useState("");
  const [variants, setVariants] = useState<VariantWithProduct[]>([]);
  const [tiers, setTiers] = useState<WholesaleTier[]>([]);
  const [priceMap, setPriceMap] = useState<Map<string, number>>(new Map());
  const [stockMap, setStockMap] = useState<Map<string, number>>(new Map());
  // `baseCart` tiene precios normales/mayoristas/manuales; `cart` es el mismo carrito con
  // los descuentos aplicados (lo que se muestra y se cobra).
  const [baseCart, setCart] = useState<Cart>(emptyCart);
  const [lineDiscounts, setLineDiscounts] = useState<Record<string, DiscountRule>>({});
  const [cartDiscount, setCartDiscount] = useState<DiscountRule | null>(null);
  const [discountReason, setDiscountReason] = useState("");
  const [discountTarget, setDiscountTarget] = useState<{ kind: "line"; variantId: string } | { kind: "cart" } | null>(null);
  const [cashierCapPct, setCashierCapPct] = useState<number>(0);
  // Autorización de encargado para esta venta (cajero que supera su tope de descuento).
  const [approval, setApproval] = useState<DiscountApproval | null>(null);
  const [approvalRequest, setApprovalRequest] = useState<{ summary: string; excess: number; reason: string; apply?: () => void; thenPay?: boolean } | null>(null);
  // Promociones vigentes del local: se aplican solas (mismo motor que el servidor).
  const [promos, setPromos] = useState<ActivePromotion[]>([]);
  const promoMap = useMemo(() => cartPromotions(baseCart.lines, promos), [baseCart.lines, promos]);
  const cart = useMemo(() => applyDiscounts(baseCart, lineDiscounts, cartDiscount, promoMap), [baseCart, lineDiscounts, cartDiscount, promoMap]);
  // Cotización que se está vendiendo (al cobrar queda vendida).
  const [quoteRef, setQuoteRef] = useState<{ id: string; number: number } | null>(null);
  const clearCart = () => {
    setCart(emptyCart);
    setLineDiscounts({});
    setCartDiscount(null);
    setDiscountReason("");
    setApproval(null);
    setQuoteRef(null);
  };
  // Tope de descuento: solo el cajero tiene; encargado y admin no (null = sin tope).
  const discountCap = auth.user?.role === "CASHIER" ? cashierCapPct : null;
  /** ¿La autorización vigente cubre este exceso? Con medio minuto de margen antes de que venza. */
  const approvalCovers = (excess: number) =>
    excess === 0 || (!!approval && approval.maxExcess >= excess && Date.parse(approval.expiresAt) - Date.now() > 30_000);
  type DiscountTarget = { kind: "line"; variantId: string } | { kind: "cart" };
  const priceWith = (target: DiscountTarget, rule: DiscountRule) => applyDiscounts(
    baseCart,
    target.kind === "line" ? { ...lineDiscounts, [target.variantId]: rule } : lineDiscounts,
    target.kind === "cart" ? rule : cartDiscount,
    promoMap,
  );
  /** Error si la regla deja al cajero sobre su tope sin una autorización que lo cubra. */
  const validateDiscount = (target: DiscountTarget, rule: DiscountRule) => {
    if (discountCap == null) return null;
    const priced = priceWith(target, rule);
    if (approvalCovers(cashierExcess(priced, discountCap))) return null;
    const bad = exceedsCashierCap(priced, discountCap);
    return `Supera tu tope de ${discountCap}%${bad ? ` en ${bad.variant.product?.name ?? bad.variant.name}` : ""}.`;
  };
  const applyDiscountRule = (target: DiscountTarget, rule: DiscountRule, why: string) => {
    if (target.kind === "cart") setCartDiscount(rule);
    else setLineDiscounts((prev) => ({ ...prev, [target.variantId]: rule }));
    setDiscountReason(why);
  };
  /** Cierra el diálogo de descuento y pide al encargado que autorice esa regla. */
  const requestApprovalFor = (target: DiscountTarget, rule: DiscountRule, why: string) => {
    if (discountCap == null) return;
    if (!online) { toast.error(OFFLINE_APPROVAL); return; }
    const priced = priceWith(target, rule);
    const name = target.kind === "cart" ? "" : (() => {
      const l = cart.lines.find((x) => x.variantId === target.variantId);
      return l?.variant.product?.name ?? l?.variant.name ?? "el producto";
    })();
    const amount = rule.type === "percent" ? `${rule.value}%` : formatCurrency(rule.value);
    setDiscountTarget(null);
    setApprovalRequest({
      summary: `Descuento de ${amount} ${target.kind === "cart" ? "al total" : `en ${name}`} (la venta queda con −${formatCurrency(priced.discountTotal)} en descuentos)`,
      excess: cashierExcess(priced, discountCap), reason: why, apply: () => applyDiscountRule(target, rule, why),
    });
  };
  /** Pagar: si los descuentos superan el tope sin autorización vigente, primero se pide. */
  const startPayment = () => {
    if (cart.lines.length === 0) return;
    const excess = discountCap == null ? 0 : cashierExcess(cart, discountCap);
    if (!approvalCovers(excess)) {
      if (!online) { toast.error(OFFLINE_APPROVAL); return; }
      setApprovalRequest({ summary: `Los descuentos de esta venta suman −${formatCurrency(cart.discountTotal)}`, excess, reason: discountReason, thenPay: true });
      return;
    }
    setPaymentOpen(true);
  };
  const startPaymentRef = useRef(startPayment);
  startPaymentRef.current = startPayment;
  const discountBase = !discountTarget ? 0
    : discountTarget.kind === "line" ? cart.lines.find((l) => l.variantId === discountTarget.variantId)?.gross ?? 0
    : applyDiscounts(baseCart, lineDiscounts, null, promoMap).total;
  const discountTitle = !discountTarget ? "" : discountTarget.kind === "cart" ? "Descuento al total" : (() => {
    const l = cart.lines.find((x) => x.variantId === discountTarget.variantId);
    return `Descuento a ${l?.variant.product?.name ?? l?.variant.name ?? "producto"}`;
  })();
  // En celular se muestra un panel a la vez (productos o carrito); en escritorio ambos.
  const [mobilePanel, setMobilePanel] = useState<'products' | 'cart'>('products');

  // selección en la lista de productos
  const [searchSelectionIndex, setSearchSelectionIndex] =
    useState<number>(-1);

  // selección en el carrito
  const [selectedCartIndex, setSelectedCartIndex] =
    useState<number>(-1);

  // Cliente y tipo de documento
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerSearch, setCustomerSearch] = useState("");
  const [selectedCustomer, setSelectedCustomer] =
    useState<Customer | null>(null);
  const [docType, setDocType] = useState<DocumentType>("BOLETA");

  // Pago / cliente dialogs / cierre / precio
  const [isPaymentOpen, setPaymentOpen] = useState(false);
  const [isCustomerDialogOpen, setCustomerDialogOpen] = useState(false);
  // Abono de fiado del cliente elegido (dialogo abierto si no es null).
  const [abonoCustomer, setAbonoCustomer] = useState<Customer | null>(null);
  const [isCustomerEditDialogOpen, setCustomerEditDialogOpen] =
    useState(false);
  const [isCloseDialogOpen, setCloseDialogOpen] = useState(false);
  const [priceEditLineId, setPriceEditLineId] = useState<string | null>(
    null
  );
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [isCashMovementOpen, setCashMovementOpen] = useState(false);

  // Stock por sucursal (modal)
  const [stockVariantId, setStockVariantId] = useState<string | null>(
    null
  );
  const [stockVariantName, setStockVariantName] = useState<string>("");

  // ------- Helper para comandos rápidos (12*desodorante, -1*desodorante) -------
  const parseQuickCommand = (raw: string): QuickCommand => {
    const cmd = raw.trim();
    const match = cmd.match(/^([+-]?\d+)\s*[*xX]\s*(.+)$/);
    if (!match) return null;
    const qty = Number(match[1]);
    const text = match[2].trim();
    if (!text || !Number.isFinite(qty) || qty === 0) return null;
    return { qty, text };
  };

  const handleOpenSession = async () => {
    if (!selectedCashRegister) return;
    setIsOpening(true);
    try {
      const fundCount = draftToCount(fundDraft);
      const session = countingFund
        ? await apiClient.openCashSession(selectedCashRegister.id, countTotal(fundCount), fundCount)
        : await apiClient.openCashSession(selectedCashRegister.id, parseInt(initialFund) || 0);
      setCurrentSession(session);
      toast.success("Caja abierta exitosamente");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Error al abrir caja"
      );
    } finally {
      setIsOpening(false);
    }
  };

  // Cargar datos base al abrir sesión. Con conexión se guarda una copia en el equipo; sin
  // conexión la caja vende con esa copia (productos, precios, stock, clientes, promociones).
  useEffect(() => {
    if (!currentSession || !selectedCashRegister) return;
    const branchId = selectedCashRegister.branchId;
    let cancelled = false;

    const apply = (data: PosSnapshot) => {
      setPromos(data.promotions);
      setTiers(data.tiers);
      setCashierCapPct(data.settings?.maxCashierDiscountPct ?? 0);
      setCompany(data.settings?.company ?? null);
      const pMap = new Map<string, number>();
      data.prices.forEach((x) => pMap.set(x.variantId, x.price));
      setPriceMap(pMap);
      // En el POS solo lo que se puede vender aquí (con precio en la lista del local).
      setVariants(data.variants.filter((x) => pMap.has(x.id)));
      const sMap = new Map<string, number>();
      data.stock.forEach((x) => sMap.set(x.variantId, x.quantity));
      setStockMap(sMap);
      setCustomers([...data.customers]);
      setEmployees(data.employees);
      const general =
        data.customers.find((c) => c.rut === "66666666-6") ??
        data.customers.find((c) => c.name.toLowerCase().includes("general")) ??
        data.customers[0] ??
        null;
      // Al recargar (volvió internet) se mantiene el cliente elegido.
      setSelectedCustomer((prev) => (prev && data.customers.find((c) => c.id === prev.id)) || general);
      setCart((prev) => recalculateCart(prev.lines, data.tiers));
    };

    (async () => {
      let data: PosSnapshot | undefined;
      try {
        const [v, t, vp, st, cs, emps, lists, pr, settings] = await Promise.all([
          apiClient.getVariants(branchId, { assortment: true }),
          apiClient.getWholesaleTiers(),
          apiClient.getVariantPrices(),
          apiClient.getStock(branchId),
          apiClient.getCustomers(),
          apiClient.getEmployees(branchId),
          apiClient.getPriceLists(),
          // Sin promociones (o si fallan) la caja sigue vendiendo normal.
          apiClient.getActivePromotions(branchId).catch(() => [] as ActivePromotion[]),
          apiClient.getPosSettings().catch(() => null),
        ]);
        // Precios de la lista de este local (Tecnología, Minimarket…). Solo se venden
        // productos con precio en esa lista; el servidor valida lo mismo.
        const listId = branchPriceListId(branches.find((b) => b.id === branchId), lists);
        data = {
          savedAt: new Date().toISOString(), variants: v, tiers: t, prices: (vp as VariantPrice[]).filter((x) => x.priceListId === listId),
          stock: st as Stock[], customers: cs, employees: emps, priceLists: lists, promotions: pr, settings,
        };
        void savePosSnapshot(branchId, data);
      } catch (e) {
        if (!isOfflineError(e)) {
          console.error(e);
          toast.error("No se pudieron cargar datos de POS");
          return;
        }
        data = await loadPosSnapshot(branchId);
        if (cancelled) return;
        if (!data) {
          toast.error("Sin conexión y sin datos guardados en este equipo: la caja necesita internet la primera vez.");
          return;
        }
        toast.warning(`Sin conexión: la caja usa los productos, precios y stock guardados el ${formatDateTime(data.savedAt)}`, { duration: 8000 });
      }
      if (!cancelled) apply(data);
    })();
    return () => { cancelled = true; };
  }, [currentSession, selectedCashRegister, dataVersion]);

  // Al volver internet se recargan productos, precios y stock (tras unos segundos, para que
  // primero se envíen las ventas hechas sin conexión).
  const wasOnline = useRef(online);
  useEffect(() => {
    const came = online && !wasOnline.current;
    wasOnline.current = online;
    if (!came) return;
    const t = window.setTimeout(() => setDataVersion((n) => n + 1), 5000);
    return () => window.clearTimeout(t);
  }, [online]);

  // Cotización mandada desde /cotizaciones: se carga una vez, con los precios y el stock de hoy.
  useEffect(() => {
    if (!variants.length) return;
    const pending = takePendingQuote();
    if (!pending) return;
    const skipped: string[] = [];
    const short: string[] = [];
    const lines: CartLine[] = [];
    for (const l of pending.lines) {
      const v = variants.find((x) => x.id === l.variantId);
      const available = stockMap.get(l.variantId) ?? Infinity;
      if (!v || available <= 0) { skipped.push(l.description); continue; }
      const quantity = Math.min(l.quantity, available);
      if (quantity < l.quantity) short.push(l.description);
      const basePrice = priceMap.get(v.id) ?? 0;
      lines.push({ id: newId(), variantId: v.id, variantGroupId: v.variantGroupId, variant: v, quantity, basePrice, unitPrice: basePrice, priceSource: "NORMAL", subtotal: basePrice * quantity });
    }
    setCart(recalculateCart(lines, tiers));
    setLineDiscounts(Object.fromEntries(pending.lines
      .filter((l) => l.discountAmount > 0 && lines.some((x) => x.variantId === l.variantId && x.quantity === l.quantity))
      .map((l) => [l.variantId, { type: "amount", value: l.discountAmount } as DiscountRule])));
    setCartDiscount(null);
    setDiscountReason(pending.lines.some((l) => l.discountAmount > 0) ? `Cotización N° ${pending.number}` : "");
    setQuoteRef({ id: pending.quoteId, number: pending.number });
    if (pending.customerId) {
      const c = customers.find((x) => x.id === pending.customerId);
      if (c) setSelectedCustomer(c);
    }
    setMobilePanel("cart");
    toast.success(`Cotización N° ${pending.number} cargada en el carrito`);
    if (skipped.length) toast.warning(`Sin stock o sin precio aquí: ${skipped.join(", ")}`);
    if (short.length) toast.warning(`No alcanza el stock de: ${short.join(", ")} (se cargó lo que hay)`);
  }, [variants, priceMap, stockMap, tiers, customers]);

  // --- mapa de tramos mayoristas por grupo (para mostrar en la lista) ---
  const groupTiersMap = useMemo(() => {
    const map = new Map<string, WholesaleTier[]>();
    tiers.forEach((t) => {
      const arr = map.get(t.variantGroupId);
      if (arr) arr.push(t);
      else map.set(t.variantGroupId, [t]);
    });
    for (const arr of map.values()) {
      arr.sort((a, b) => a.minQty - b.minQty);
    }
    return map;
  }, [tiers]);

  // Búsqueda de productos
  const filteredProducts = useMemo(() => {
    const quick = parseQuickCommand(query);
    const baseText = quick ? quick.text : query; // si es 12*desodorante, usamos solo "desodorante"
    const q = baseText.trim().toLowerCase();
    if (!q) return variants;

    return variants.filter((v) => {
      const sku = v.sku?.toLowerCase() ?? "";
      const name = v.name?.toLowerCase() ?? "";
      const prodName = v.product.name.toLowerCase();
      const barcode = v.barcode?.toLowerCase() ?? "";
      return (
        sku.includes(q) ||
        name.includes(q) ||
        prodName.includes(q) ||
        barcode.includes(q)
      );
    });
  }, [query, variants]); // parseQuickCommand es determinista según query

  // mantener índice de selección de búsqueda coherente
  useEffect(() => {
    if (filteredProducts.length === 0) {
      setSearchSelectionIndex(-1);
    } else if (
      searchSelectionIndex < 0 ||
      searchSelectionIndex >= filteredProducts.length
    ) {
      setSearchSelectionIndex(0);
    }
  }, [filteredProducts.length, searchSelectionIndex]);

  // Búsqueda de clientes
  const visibleCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => {
      const name = c.name.toLowerCase();
      const rut = c.rut.toLowerCase();
      return name.includes(q) || rut.includes(q);
    });
  }, [customers, customerSearch]);

  // ¿Cliente válido para FACTURA?
  const canIssueInvoice =
    selectedCustomer != null &&
    selectedCustomer.rut !== "66666666-6";

  // Código leído con la cámara: si coincide exacto con un código de barras o SKU se
  // agrega al carrito; si no, queda en el buscador para elegir a mano.
  const handleScanned = (code: string) => {
    const c = code.toLowerCase();
    const codes = codeCandidates(code);
    const match = variants.find((v) => codes.includes((v.barcode ?? "").toLowerCase())) ?? variants.find((v) => v.sku.toLowerCase() === c);
    if (match) {
      addVariantToCart(match); // avisa si no hay stock
      setQuery("");
    } else {
      setQuery(code);
      toast.info(`No hay un producto con el código ${code}`);
    }
  };

  // Agregar al carrito con control de stock
  const addVariantToCart = (
    variant: VariantWithProduct,
    qty: number = 1
  ) => {
    if (qty <= 0) return;
    try {
      setCart((prev) => {
        const existing = prev.lines.find(
          (l) => l.variantId === variant.id
        );
        const basePrice = priceMap.get(variant.id) ?? 0;
        const stock = stockMap.get(variant.id) ?? Infinity;
        const currentQty = existing?.quantity ?? 0;

        if (currentQty + qty > stock) {
          toast.error("Stock insuficiente para este producto");
          return prev;
        }

        let newLines: CartLine[];
        if (existing) {
          newLines = prev.lines.map((l) =>
            l.variantId === variant.id
              ? { ...l, quantity: l.quantity + qty }
              : l
          );
        } else {
          const line: CartLine = {
            id: newId(),
            variantId: variant.id,
            variantGroupId: variant.variantGroupId,
            variant,
            quantity: qty,
            basePrice,
            unitPrice: basePrice,
            priceSource: "NORMAL",
            subtotal: basePrice * qty,
          };
          newLines = [...prev.lines, line];
        }

        return recalculateCart(newLines, tiers);
      });
    } catch (e) {
      console.error(e);
      toast.error(
        e instanceof Error ? e.message : "Error al agregar producto"
      );
    }
  };

  // Cambiar cantidad respetando stock (botones +/-)
  const changeQty = (lineId: string, delta: number) => {
    setCart((prev) => {
      const target = prev.lines.find((l) => l.id === lineId);
      if (!target) return prev;

      const stock = stockMap.get(target.variantId) ?? Infinity;
      const newQty = target.quantity + delta;

      if (newQty < 0) return prev;
      if (newQty === 0) {
        const remaining = prev.lines.filter((l) => l.id !== lineId);
        return recalculateCart(remaining, tiers);
      }

      if (newQty > stock) {
        toast.error("Stock insuficiente para este producto");
        return prev;
      }

      const updated = prev.lines.map((l) =>
        l.id === lineId ? { ...l, quantity: newQty } : l
      );
      return recalculateCart(updated, tiers);
    });
  };

  // mantener índice de selección del carrito coherente
  useEffect(() => {
    if (cart.lines.length === 0) {
      setSelectedCartIndex(-1);
    } else if (
      selectedCartIndex < 0 ||
      selectedCartIndex >= cart.lines.length
    ) {
      setSelectedCartIndex(0);
    }
  }, [cart.lines.length, selectedCartIndex]);

  // Atajos globales de teclado:
  // F1 / F3 / F2 / F4 / F6 / F8 / F10 + flechas para carrito
  // IMPORTANTE: si el diálogo de pago está abierto, NO manipulamos el carrito ni atajos de POS.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTypingElement =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      // --- Si estoy en la pantalla de pago, no dejo que estas teclas toquen el carrito ---
      if (e.repeat || e.isComposing || document.querySelector('[role="dialog"], [role="listbox"]')) return;
      if (!currentSession) return;

      // F1: foco buscador de productos
      if (e.key === "F1") {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      // F3: foco buscador de clientes
      if (e.key === "F3") {
        e.preventDefault();
        customerSearchRef.current?.focus();
        return;
      }

      // F2: alternar BOLETA/FACTURA
      if (e.key === "F2") {
        e.preventDefault();
        setDocType((prev) => {
          if (prev === "BOLETA") {
            if (!canIssueInvoice) {
              toast.error(
                "Para emitir factura debe seleccionar un cliente válido (no Cliente General)."
              );
              return prev;
            }
            return "FACTURA";
          }
          return "BOLETA";
        });
        return;
      }

      // F4: pagar
      if (e.key === "F4") {
        e.preventDefault();
        startPaymentRef.current();
        return;
      }

      // F6: nuevo cliente
      if (e.key === "F6") {
        e.preventDefault();
        setCustomerDialogOpen(true);
        return;
      }

      // F8: vaciar carrito
      if (e.key === "F8") {
        e.preventDefault();
        if (
          cart.lines.length > 0 &&
          window.confirm("¿Vaciar el carrito?")
        ) {
          clearCart();
          setSelectedCartIndex(-1);
        }
        return;
      }

      // Flechas para el carrito (solo si no está escribiendo en un input)
      if (isTypingElement) return;

      if (e.key === "ArrowDown") {
        if (cart.lines.length === 0) return;
        e.preventDefault();
        setSelectedCartIndex((prev) =>
          prev < 0
            ? 0
            : prev >= cart.lines.length - 1
            ? 0
            : prev + 1
        );
        return;
      }

      if (e.key === "ArrowUp") {
        if (cart.lines.length === 0) return;
        e.preventDefault();
        setSelectedCartIndex((prev) =>
          prev <= 0 ? cart.lines.length - 1 : prev - 1
        );
        return;
      }

      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        if (selectedCartIndex < 0) return;
        e.preventDefault();
        const delta = e.key === "ArrowRight" ? 1 : -1;

        setCart((prev) => {
          if (
            selectedCartIndex < 0 ||
            selectedCartIndex >= prev.lines.length
          ) {
            return prev;
          }

          const line = prev.lines[selectedCartIndex];
          const stock = stockMap.get(line.variantId) ?? Infinity;
          const newQty = line.quantity + delta;

          if (newQty > stock) {
            toast.error("Stock insuficiente para este producto");
            return prev;
          }

          let newLines: CartLine[];
          if (newQty <= 0) {
            newLines = prev.lines.filter(
              (_, i) => i !== selectedCartIndex
            );
          } else {
            newLines = prev.lines.map((l, i) =>
              i === selectedCartIndex
                ? { ...l, quantity: newQty }
                : l
            );
          }

          return recalculateCart(newLines, tiers);
        });
        return;
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    cart.lines.length,
    canIssueInvoice,
    navigate,
    selectedCartIndex,
    stockMap,
    tiers,
    isPaymentOpen,
    currentSession,
    cart.lines.length,
  ]);

  // Enter y flechas en buscador de productos
  const handleSearchKeyDown = (
    e: ReactKeyboardEvent<HTMLInputElement>
  ) => {
    const { key } = e;

    // Flechas para navegar la lista de productos
    if (key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      if (filteredProducts.length === 0) return;
      setSearchSelectionIndex((prev) =>
        prev < 0
          ? 0
          : prev >= filteredProducts.length - 1
          ? 0
          : prev + 1
      );
      return;
    }

    if (key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      if (filteredProducts.length === 0) return;
      setSearchSelectionIndex((prev) =>
        prev <= 0 ? filteredProducts.length - 1 : prev - 1
      );
      return;
    }

    if (key !== "Enter") return;
    e.preventDefault();

    const raw = query.trim();
    if (!raw) return;

    // 1) Comando rápido tipo 12*desodorante o -1*desodorante
    const quick = parseQuickCommand(raw);
    if (quick) {
      const { qty, text } = quick;
      const qLower = text.toLowerCase();

      const matches = variants.filter((v) => {
        const sku = v.sku?.toLowerCase() ?? "";
        const name = v.name?.toLowerCase() ?? "";
        const prodName = v.product.name.toLowerCase();
        const barcode = v.barcode?.toLowerCase() ?? "";
        return (
          sku.includes(qLower) ||
          name.includes(qLower) ||
          prodName.includes(qLower) ||
          barcode.includes(qLower)
        );
      });

      if (matches.length === 0) {
        toast.error("No se encontró ningún producto que coincida");
        return;
      }

      const variant = matches[0];

      if (qty > 0) {
        // agregar n unidades
        addVariantToCart(variant, qty);
      } else {
        // qty < 0 => restar unidades
        const removeQty = Math.abs(qty);
        setCart((prev) => {
          const line = prev.lines.find(
            (l) => l.variantId === variant.id
          );
          if (!line) {
            toast.error("Ese producto no está en el carrito");
            return prev;
          }
          const newQty = line.quantity - removeQty;
          if (newQty <= 0) {
            const remaining = prev.lines.filter(
              (l) => l.id !== line.id
            );
            return recalculateCart(remaining, tiers);
          }
          const updated = prev.lines.map((l) =>
            l.id === line.id ? { ...l, quantity: newQty } : l
          );
          return recalculateCart(updated, tiers);
        });
      }

      setQuery("");
      return;
    }

    // 2) Caso lector de código de barras o SKU exacto
    const qLower = raw.toLowerCase();

    const codes = codeCandidates(raw);
    const exact =
      variants.find(
        (v) => codes.includes((v.barcode ?? "").toLowerCase())
      ) ??
      variants.find(
        (v) => (v.sku ?? "").toLowerCase() === qLower
      );

    if (exact) {
      addVariantToCart(exact);
      setQuery("");
      return;
    }

    // 3) Si hay selección con flechas, usar esa
    if (
      searchSelectionIndex >= 0 &&
      searchSelectionIndex < filteredProducts.length
    ) {
      const v = filteredProducts[searchSelectionIndex];
      addVariantToCart(v);
      setQuery("");
      return;
    }

    // 4) Si solo hay un resultado, usar ese
    if (filteredProducts.length === 1) {
      addVariantToCart(filteredProducts[0]);
      setQuery("");
    }
  };

  // Confirmar pago desde el diálogo
  // antes: draft: { method, amount, reference }
  /** Deuda de fiado actualizada en la lista y en el cliente elegido, sin recargar todo. */
  const updateCustomerBalance = (customerId: string, balance: number) => {
    setCustomers((prev) => prev.map((c) => (c.id === customerId ? { ...c, balance } : c)));
    setSelectedCustomer((prev) => (prev && prev.id === customerId ? { ...prev, balance } : prev));
  };
  const fiado = selectedCustomer && selectedCustomer.creditLimit != null
    ? { name: selectedCustomer.name, available: Math.max(0, selectedCustomer.creditLimit - (selectedCustomer.balance ?? 0)) }
    : null;

  const handleConfirmPayment = async (draft: PaymentDraft) => {
    setPaymentOpen(false);

    if (!currentSession || !selectedCashRegister) return;
    if (cart.lines.length === 0) {
      toast.error("Carrito vacío");
      return;
    }

    // Validación extra para FACTURA
    if (docType === "FACTURA" && !canIssueInvoice) {
      toast.error(
        "Para emitir factura debe seleccionar un cliente válido (no Cliente General)."
      );
      return;
    }

    if (!draft.payments || draft.payments.length === 0) {
      toast.error("Debe registrar al menos un método de pago");
      return;
    }

    const totalPaid = draft.payments.reduce(
      (sum, p) => sum + (p.amount || 0),
      0
    );

    // Un cambio de cantidad después del descuento puede dejarlo sobre el tope (o vencer la
    // autorización): se vuelve a pedir antes de registrar la venta.
    const excess = discountCap == null ? 0 : cashierExcess(cart, discountCap);
    if (!approvalCovers(excess)) {
      if (!online) { toast.error(OFFLINE_APPROVAL); return; }
      setApprovalRequest({ summary: `Los descuentos de esta venta suman −${formatCurrency(cart.discountTotal)}`, excess, reason: discountReason, thenPay: true });
      return;
    }
    if (totalPaid + 0.0001 < cart.total) {
      // En teoría no debería pasar porque el diálogo no confirma hasta cubrir total,
      // pero por seguridad dejamos esta validación.
      toast.error("Los pagos no cubren el total de la venta");
      return;
    }

    // Clave de la venta: si la respuesta no llega, se reintenta con la misma y no se duplica.
    const clientId = newClientId();
    const soldAt = new Date().toISOString();
    const soldLines = cart.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity }));
    // Lo vendido se descuenta del stock que muestra la caja (con o sin conexión).
    const takeFromStock = () => setStockMap((prev) => {
      const next = new Map(prev);
      for (const l of soldLines) if (next.has(l.variantId)) next.set(l.variantId, (next.get(l.variantId) ?? 0) - l.quantity);
      return next;
    });

    try {
      const lines = cart.lines.map((l) => ({
        variantId: l.variantId,
        variantGroupId: l.variantGroupId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        priceSource: l.priceSource,
        wholesaleMinQtyApplied: l.wholesaleMinQtyApplied,
        wholesaleUnitPriceApplied: l.wholesaleUnitPriceApplied,
        discountAmount: l.discountAmount,
        subtotal: l.subtotal,
      }));

      const payments = draft.payments.map((p) => ({
        method: p.method,
        amount: p.amount,
        reference: p.note,
      }));

      const customerId = selectedCustomer ? selectedCustomer.id : null;
      const reason = cart.discountTotal > 0 ? discountReason : undefined;
      const approvalId = excess > 0 ? approval?.id : undefined;

      // Sin conexión (o sin respuesta): la venta queda en el equipo y se envía sola después.
      const saveOffline = async () => {
        const branch = branches.find((b) => b.id === selectedCashRegister.branchId);
        const pending: PendingSale = {
          clientId, userId: auth.user!.id, userName: auth.user!.name, branchId: selectedCashRegister.branchId,
          sessionId: currentSession.id, registerName: selectedCashRegister.name,
          customerId, customer: selectedCustomer ? { name: selectedCustomer.name, rut: selectedCustomer.rut } : null,
          docType, lines, payments, discountReason: reason, discountApprovalId: approvalId, quoteId: quoteRef?.id,
          soldAt, total: cart.total, discountTotal: cart.discountTotal,
          receipt: {
            company: company ?? null,
            branch: { name: branch?.name ?? "", address: branch?.address ?? "" },
            lines: cart.lines.map((l) => ({
              name: l.variant.name && l.variant.name !== "Única" && l.variant.product ? `${l.variant.product.name} · ${l.variant.name}` : l.variant.product?.name ?? l.variant.name,
              sku: l.variant.sku, quantity: l.quantity, unitPrice: l.unitPrice, subtotal: l.subtotal, priceSource: l.priceSource,
              discountAmount: l.discountAmount, promotionName: l.promoName, warrantyMonths: l.variant.product?.warrantyMonths ?? undefined,
            })),
          },
          status: "pending", attempts: 0,
        };
        try {
          await queueSale(pending);
        } catch {
          toast.error("Sin conexión y no se pudo guardar la venta en este equipo. Anótala a mano y vuelve a intentar.");
          return;
        }
        takeFromStock();
        toast.warning("Venta guardada sin conexión: se registrará sola cuando vuelva internet.", {
          action: { label: "Comprobante", onClick: () => navigate(`/comprobante/sin-conexion/${clientId}`) },
          duration: 10000,
        });
        clearCart();
        setMobilePanel("products");
      };
      if (!online) {
        await saveOffline();
        return;
      }

      let sale;
      try {
        ({ document: sale } = await apiClient.createSale(
          selectedCashRegister.branchId, currentSession.id, customerId, docType, lines, payments,
          reason, approvalId, quoteRef?.id, { clientId },
        ));
      } catch (e) {
        if (isOfflineError(e)) {
          await saveOffline();
          return;
        }
        throw e;
      }
      takeFromStock();

      toast.success("Venta registrada correctamente", {
        action: { label: "Comprobante", onClick: () => navigate(`/comprobante/${sale.id}`) },
        duration: 8000,
      });
      const onAccount = payments.filter((p) => p.method === "ACCOUNT").reduce((s, p) => s + p.amount, 0);
      if (onAccount > 0 && selectedCustomer) updateCustomerBalance(selectedCustomer.id, (selectedCustomer.balance ?? 0) + onAccount);
      clearCart();
      setMobilePanel("products");
    } catch (e) {
      console.error(e);
      // Autorización vencida o usada: la próxima vez que cobre se pide de nuevo.
      if (e instanceof Error && /autorizaci/i.test(e.message)) setApproval(null);
      toast.error(e instanceof Error ? `No se pudo registrar la venta: ${e.message}` : "No se pudo registrar la venta");
    }
  };



  // Lógica de edición de precio
  const priceEditLine = priceEditLineId
    ? cart.lines.find((l) => l.id === priceEditLineId) ?? null
    : null;

  const handleSaveNewPrice = (newPrice: number) => {
    if (!priceEditLine) return;

    setCart((prev) => {
      const newLines = prev.lines.map((l) =>
        l.id === priceEditLine.id
          ? {
              ...l,
              unitPrice: newPrice,
              priceSource: "MANUAL" as const,
              wholesaleMinQtyApplied: undefined,
              wholesaleUnitPriceApplied: undefined,
              subtotal: Math.round(newPrice * l.quantity),
            }
          : l
      );
      return recalculateCart(newLines, tiers);
    });

    setPriceEditLineId(null);
  };

  // --- Render ---

  if (!currentSession) {
    return (
      <div className="min-h-full flex items-center justify-center p-4">
        <Card className={cn("w-full", countingFund ? "max-w-2xl" : "max-w-md")}>
          <CardHeader className="text-center">
            <div className="mx-auto w-16 h-16 bg-warning/10 rounded-full flex items-center justify-center mb-4">
              <AlertCircle className="w-8 h-8 text-warning" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-semibold leading-none">Caja cerrada</h1>
            <CardDescription>
              Abre la caja con el fondo inicial para empezar a vender.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center gap-2">
                <DollarSign className="w-4 h-4" aria-hidden="true" />
                Fondo inicial
              </label>
              {countingFund ? (
                <CashCounter value={fundDraft} onChange={setFundDraft} />
              ) : (
                <>
                  <Input
                    type="number"
                    inputMode="numeric"
                    aria-label="Fondo inicial"
                    value={initialFund}
                    onChange={(e) => setInitialFund(e.target.value)}
                    className="h-12 text-lg font-mono"
                    placeholder="0"
                  />
                  <p className="text-sm text-muted-foreground">
                    {formatCurrency(parseInt(initialFund) || 0)}
                  </p>
                </>
              )}
              <Button type="button" variant="link" className="h-auto p-0 text-sm" onClick={() => setCountingFund((c) => !c)}>
                {countingFund ? "Escribir el total" : "Contar billetes y monedas"}
              </Button>
            </div>
            <Button
              onClick={handleOpenSession}
              disabled={isOpening}
              className="w-full h-12 text-lg"
            >
              {isOpening ? "Abriendo…" : "Abrir Caja"}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Caja abierta por otra persona (solo admin/encargado llegan aquí): se puede revisar
  // y cerrar, pero no vender; el servidor también lo rechaza.
  if (currentSession.userId !== auth.user?.id) {
    return (
      <div className="min-h-full flex items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <h1 className="text-2xl font-semibold leading-none">{selectedCashRegister?.name} está en uso</h1>
            <CardDescription>
              Abierta por {ownerName ?? "otra persona"} desde el {formatDateTime(currentSession.openedAt)}.
              Para vender, usa otra caja. Como supervisor puedes revisar sus movimientos o cerrarla.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            <Button onClick={() => setSelectedCashRegister(null)}>Elegir otra caja</Button>
            <Button variant="outline" onClick={() => navigate("/pos/movimientos")}>Ver movimientos</Button>
            <Button variant="outline" onClick={() => navigate("/pos/cerrar")}>Cerrar esta caja</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      <header className="min-h-14 bg-card border-b px-3 md:px-4 py-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex flex-col gap-0.5 min-w-0">
          <div className="flex items-center gap-2 md:gap-4">
            <h1 className="text-base md:text-lg font-semibold truncate">Punto de Venta</h1>
            <div className="badge-success flex items-center gap-1 whitespace-nowrap">
              <Clock className="w-3 h-3" aria-hidden="true" />
              Caja abierta
            </div>
          </div>
          <div className="hidden md:block text-xs text-muted-foreground">
            Atajos: F1 productos · F3 clientes · F2 boleta/factura ·
            F4 pagar · F8 vaciar · Alt+N ingreso facturas
          </div>
        </div>
        <div className="flex items-center gap-2 md:gap-3 shrink-0">
          <div className="hidden lg:block text-sm text-muted-foreground tabular-nums">
            Fondo: {formatCurrency(currentSession.initialFund)}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCashMovementOpen(true)}
          >
            <span className="sm:hidden">Mov.</span>
            <span className="hidden sm:inline">Mov. caja</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCloseDialogOpen(true)}
          >
            <span className="sm:hidden">Cerrar</span>
            <span className="hidden sm:inline">Cerrar caja</span>
          </Button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Lista de productos */}
        <div className={cn("flex-1 min-w-0 p-3 md:p-4 overflow-auto overscroll-contain bg-pos-panel", mobilePanel === "cart" && "hidden md:block")}>
          <div className="mb-2 flex gap-2">
            <Input
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Buscar producto por SKU, nombre o código de barras… (F1)"
              aria-label="Buscar producto"
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              className="h-12 text-base md:text-lg flex-1"
            />
            <BarcodeScanButton className="h-12" onDetected={handleScanned} />
          </div>
          <div className="mb-2 hidden sm:block text-xs text-muted-foreground">
            También puedes usar: 12*desodorante, -1*shampoo, etc.
          </div>

          <div className="space-y-2">
            {filteredProducts.map((v, idx) => {
              const p = priceMap.get(v.id) ?? 0;
              const stock = stockMap.get(v.id) ?? 0;
              const groupTiers =
                groupTiersMap.get(v.variantGroupId) ?? [];

              return (
                // Toda la fila agrega el producto, pero la acción es el botón «Agregar»
                // (su ::after se estira sobre la fila): sin div con clic (antislop R-39).
                <div
                  key={v.id}
                  className={cn(
                    "relative flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2 transition-colors",
                    stock > 0 && "hover:border-primary",
                    idx === searchSelectionIndex &&
                      "border-primary bg-primary/5"
                  )}
                  onMouseEnter={() =>
                    setSearchSelectionIndex(idx)
                  }
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {v.product?.name ?? v.name}
                      {v.name && v.name !== "Única" && v.name !== v.product?.name && (
                        <span className="text-muted-foreground font-normal"> · {v.name}</span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground font-mono truncate">
                      {v.sku}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 ml-auto">
                    <div className="text-right">
                      {/* Voz del precio: tinta, negrita y cifras tabulares (DESIGN.md). */}
                      <div className="text-xl font-bold leading-tight tabular-nums">
                        {formatCurrency(p)}
                      </div>

                      {/* todos los precios mayoristas para este grupo */}
                      {groupTiers.length > 0 && (
                        <div className="text-xs text-muted-foreground mt-0.5">
                          Mayorista:{" "}
                          {groupTiers.map((t, idx2) => (
                            <span key={t.id}>
                              {t.minQty}+{" "}
                              {formatCurrency(t.unitPrice)}
                              {idx2 <
                                groupTiers.length - 1 && " · "}
                            </span>
                          ))}
                        </div>
                      )}

                      {promotionsFor(v, promos).slice(0, 1).map((pr) => (
                        <div key={pr.id} className="tag-promo mt-0.5" title={pr.name}>
                          Promo: {pr.description}
                        </div>
                      ))}
                      <div className="text-xs text-muted-foreground">
                        IVA incl. · Stock sucursal:{" "}
                        <span
                          className={
                            stock <= 0 ? "text-destructive font-semibold" : ""
                          }
                        >
                          {stock}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      {/* Botón stock por sucursal */}
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="relative z-10 h-10 w-10 md:h-9 md:w-9"
                        aria-label={`Ver stock por sucursal de ${v.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setStockVariantId(v.id);
                          setStockVariantName(
                            v.name || v.product.name
                          );
                        }}
                      >
                        <Boxes className="w-4 h-4" aria-hidden="true" />
                      </Button>

                      <Button
                        variant={stock > 0 ? "default" : "secondary"}
                        className="h-10 md:h-9 min-w-[5.5rem] after:absolute after:inset-0 after:rounded-lg after:content-['']"
                        aria-label={stock > 0 ? `Agregar ${v.product?.name ?? v.name}` : `${v.product?.name ?? v.name}: sin stock`}
                        onClick={() => addVariantToCart(v)}
                        disabled={stock <= 0}
                      >
                        {stock > 0 ? "Agregar" : "Sin stock"}
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Carrito */}
        <div className={cn("w-full md:w-96 shrink-0 bg-card md:border-l flex flex-col min-h-0 overflow-y-auto overscroll-contain md:overflow-hidden", mobilePanel === "products" && "hidden md:flex")}>
          <div className="p-4 border-b space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Carrito</h2>
              <span className="text-xs text-muted-foreground">
                F8 vacía carrito
              </span>
            </div>
            {quoteRef && (
              <div className="flex items-center justify-between gap-2 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground">
                <span>Vendiendo la cotización N° {quoteRef.number}</span>
                <button type="button" className="min-h-8 px-1 underline underline-offset-2" onClick={() => setQuoteRef(null)}>Quitar</button>
              </div>
            )}

            {/* Cliente + Tipo Doc + búsqueda */}
            <div className="flex flex-col gap-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Cliente</span>
                <div className="flex items-center gap-2 min-w-0">
                  <select
                    aria-label="Cliente"
                    className="border border-input rounded-md bg-card px-2 text-sm md:text-xs h-10 md:h-8 max-w-[150px] truncate"
                    value={selectedCustomer?.id ?? ""}
                    onChange={(e) => {
                      const c =
                        customers.find(
                          (x) => x.id === e.target.value
                        ) ?? null;
                      setSelectedCustomer(c);
                    }}
                  >
                    {visibleCustomers.length === 0 && (
                      <option value="" disabled>
                        Sin resultados
                      </option>
                    )}
                    {visibleCustomers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.rut})
                      </option>
                    ))}
                  </select>

                  <Button
                    variant="outline"
                    size="sm"
                    className="h-10 md:h-8 px-2 text-sm md:text-xs whitespace-nowrap"
                    onClick={() => setCustomerDialogOpen(true)}
                  >
                    Nuevo
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    className="h-10 md:h-8 px-2 text-sm md:text-xs whitespace-nowrap"
                    onClick={() =>
                      selectedCustomer &&
                      setCustomerEditDialogOpen(true)
                    }
                    disabled={!selectedCustomer}
                  >
                    Editar
                  </Button>
                </div>
              </div>

              <Input
                ref={customerSearchRef}
                value={customerSearch}
                onChange={(e) =>
                  setCustomerSearch(e.target.value)
                }
                placeholder="Buscar cliente por nombre o RUT… (F3)"
                aria-label="Buscar cliente"
                className="h-10 md:h-8 text-sm md:text-xs"
              />

              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>F6 nuevo cliente</span>
                <span>F3 buscar cliente</span>
              </div>

              {selectedCustomer && (selectedCustomer.creditLimit != null || (selectedCustomer.balance ?? 0) !== 0) && (
                <div className="flex items-center justify-between gap-2 rounded border bg-muted/40 px-2 py-1">
                  <span className="tabular-nums">
                    Fiado: debe <strong className={(selectedCustomer.balance ?? 0) > 0 ? "text-destructive" : ""}>{formatCurrency(selectedCustomer.balance ?? 0)}</strong>
                    {fiado && <> · disponible {formatCurrency(fiado.available)}</>}
                  </span>
                  <Button variant="outline" size="sm" className="h-10 md:h-7 px-2 text-sm md:text-xs" disabled={(selectedCustomer.balance ?? 0) <= 0}
                    onClick={() => setAbonoCustomer(selectedCustomer)}>
                    Abonar
                  </Button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground flex items-center gap-1">
                  Documento
                  <span className="text-xs text-muted-foreground">
                    (F2 alterna)
                  </span>
                </span>
                <div className="inline-flex rounded-md border border-input overflow-hidden" role="group" aria-label="Tipo de documento">
                  <button
                    type="button"
                    aria-pressed={docType === "BOLETA"}
                    className={`px-3 min-h-10 md:min-h-8 text-sm md:text-xs ${
                      docType === "BOLETA"
                        ? "bg-primary text-primary-foreground font-semibold"
                        : "bg-card hover:bg-accent"
                    }`}
                    onClick={() => setDocType("BOLETA")}
                  >
                    Boleta
                  </button>
                  <button
                    type="button"
                    aria-pressed={docType === "FACTURA"}
                    className={`px-3 min-h-10 md:min-h-8 text-sm md:text-xs ${
                      docType === "FACTURA"
                        ? "bg-primary text-primary-foreground font-semibold"
                        : "bg-card hover:bg-accent"
                    }`}
                    onClick={() => {
                      if (!canIssueInvoice) {
                        toast.error(
                          "Para emitir factura debe seleccionar un cliente válido (no Cliente General)."
                        );
                        return;
                      }
                      setDocType("FACTURA");
                    }}
                  >
                    Factura
                  </button>
                </div>
              </div>
            </div>

            {cart.groupSummaries.length > 0 && (
              <div className="mt-2 space-y-1 text-xs">
                {cart.groupSummaries.map((g) => (
                  <div
                    key={g.variantGroupId}
                    className="flex justify-between"
                  >
                    <span className="truncate">
                      {g.variantGroupName} (x{g.totalQty})
                    </span>
                    <span
                      className={
                        g.isWholesale
                          ? "text-primary font-semibold"
                          : "text-muted-foreground"
                      }
                    >
                      {g.isWholesale
                        ? `Mayorista ${formatCurrency(
                            g.appliedUnitPrice
                          )}`
                        : "Normal"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="md:flex-1 md:min-h-0 p-4 md:overflow-auto md:overscroll-contain">
            {cart.lines.length === 0 ? (
              <p className="text-center text-muted-foreground py-8 px-4">
                El carrito está vacío. Busca o escanea un producto (F1) para empezar la venta.
              </p>
            ) : (
              <div className="space-y-3">
                {cart.lines.map((l, index) => (
                  <div
                    key={l.id}
                    aria-current={index === selectedCartIndex ? "true" : undefined}
                    className={cn(
                      "border rounded-lg p-3 cursor-pointer",
                      index === selectedCartIndex &&
                        "border-primary bg-primary/5"
                    )}
                    onClick={() =>
                      setSelectedCartIndex(index)
                    }
                  >
                    <div className="flex justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium truncate">
                          {l.variant.product?.name ?? l.variant.name}
                          {l.variant.name && l.variant.name !== "Única" && l.variant.name !== l.variant.product?.name && ` · ${l.variant.name}`}
                        </div>
                        <div className="text-xs text-muted-foreground font-mono truncate">
                          {l.variant.sku}
                        </div>
                        {/* Solo los grupos mayoristas compartidos: "Única" es el de un producto solo. */}
                        {l.variant.variantGroup?.name && !isGenericGroupName(l.variant.variantGroup.name) && (
                          <div className="text-xs text-muted-foreground truncate">
                            Grupo: {l.variant.variantGroup.name}
                          </div>
                        )}
                        <div className="text-xs flex items-center gap-1">
                          {l.priceSource === "WHOLESALE" ? (
                            <span className="text-primary font-semibold">
                              Mayorista (≥
                              {l.wholesaleMinQtyApplied}){" "}
                              {formatCurrency(l.unitPrice)}
                            </span>
                          ) : l.priceSource === "MANUAL" ? (
                            <span className="text-warning font-semibold">
                              Precio manual{" "}
                              {formatCurrency(l.unitPrice)}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">
                              Normal{" "}
                              {formatCurrency(l.unitPrice)}
                            </span>
                          )}
                          {canEditPrice && (
                            <button
                              type="button"
                              className="ml-1 inline-flex min-h-8 items-center text-xs text-muted-foreground hover:text-primary"
                              onClick={() =>
                                setPriceEditLineId(l.id)
                              }
                            >
                              <Pencil className="w-3 h-3 mr-0.5" aria-hidden="true" />
                              Editar
                            </button>
                          )}
                          <button
                            type="button"
                            className="ml-1 inline-flex min-h-8 items-center text-xs text-muted-foreground hover:text-primary"
                            aria-label={`Descuento a ${l.variant.product?.name ?? l.variant.name}`}
                            onClick={(e) => { e.stopPropagation(); setDiscountTarget({ kind: "line", variantId: l.variantId }); }}
                          >
                            <Tag className="w-3 h-3 mr-0.5" aria-hidden="true" />
                            Desc.
                          </button>
                        </div>
                        {l.promoDiscount > 0 && (
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs tabular-nums">
                            <span className="tag-promo">Promo {l.promoName}</span>
                            <span className="font-medium text-success">−{formatCurrency(l.promoDiscount)}</span>
                          </div>
                        )}
                        {l.discountAmount - l.promoDiscount > 0 && (
                          <div className="text-xs text-success tabular-nums">
                            Descuento −{formatCurrency(l.discountAmount - l.promoDiscount)} ({Math.round(((l.discountAmount - l.promoDiscount) / l.gross) * 1000) / 10}%)
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-2">
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="icon"
                            aria-label={`Quitar una unidad de ${l.variant.name}`}
                            onClick={() =>
                              changeQty(l.id, -1)
                            }
                          >
                            <Minus className="w-4 h-4" aria-hidden="true" />
                          </Button>
                          <div className="w-8 text-center font-mono tabular-nums" aria-label="Cantidad">
                            {l.quantity}
                          </div>
                          <Button
                            variant="outline"
                            size="icon"
                            aria-label={`Agregar una unidad de ${l.variant.name}`}
                            onClick={() =>
                              changeQty(l.id, +1)
                            }
                          >
                            <Plus className="w-4 h-4" aria-hidden="true" />
                          </Button>
                        </div>
                        <div className="text-right tabular-nums">
                          {l.discountAmount > 0 && (
                            <div className="text-xs text-muted-foreground line-through">{formatCurrency(l.gross)}</div>
                          )}
                          <div className="font-semibold">{formatCurrency(l.subtotal)}</div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Totales y pago: en celular quedan fijos abajo mientras se recorre el carrito. */}
          <div className="sticky bottom-0 mt-auto bg-card md:static">
          {/* Corte de boleta (DESIGN.md): lo que se cobra va bajo la línea punteada. */}
          <div className="p-3 md:p-4 receipt-cut space-y-1.5 md:space-y-2 tabular-nums">
            {cart.discountTotal > 0 && (
              <div className="flex justify-between text-sm text-success">
                <span className="truncate">Descuentos{discountReason ? ` · ${discountReason}` : cart.lines.some((l) => l.promoDiscount > 0) ? " · Promociones" : ""}{approval && discountCap != null && cashierExcess(cart, discountCap) > 0 ? ` · autorizó ${approval.approverName}` : ""}</span>
                <span>−{formatCurrency(cart.discountTotal)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm">
              <span>Neto</span>
              <span>{formatCurrency(cart.subtotal)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span>IVA (incluido)</span>
              <span>{formatCurrency(cart.tax)}</span>
            </div>
            <div className="flex justify-between items-baseline text-2xl font-bold">
              <span className="text-xl">Total</span>
              <span>{formatCurrency(cart.total)}</span>
            </div>
            {/* En celular este botón va junto a Pagar para no quitarle alto al carrito. */}
            <div className="hidden md:flex items-center justify-between gap-2">
              <Button type="button" variant="ghost" size="sm" className="h-8 px-2 -ml-2 text-muted-foreground"
                disabled={cart.lines.length === 0} onClick={() => setDiscountTarget({ kind: "cart" })}>
                <Tag className="w-4 h-4 mr-1" aria-hidden="true" />
                {cartDiscount ? "Editar descuento al total" : "Descuento al total"}
              </Button>
              <span className="hidden md:block text-xs text-muted-foreground text-right">
                Alt+N: Ingresar factura (administración)
              </span>
            </div>
          </div>

          <div className="p-3 md:p-4 border-t flex gap-2">
            <Button type="button" variant="outline" className="md:hidden h-14 w-14 shrink-0 flex-col gap-0.5 px-0"
              aria-label={cartDiscount ? "Editar descuento al total" : "Descuento al total"}
              disabled={cart.lines.length === 0} onClick={() => setDiscountTarget({ kind: "cart" })}>
              <Tag className="w-5 h-5" aria-hidden="true" />
              <span className="text-xs font-normal" aria-hidden="true">Desc.</span>
            </Button>
            <Button
              className="flex-1 h-14 text-lg pos-button-success"
              onClick={startPayment}
              disabled={cart.lines.length === 0}
            >
              Pagar
              <span className="hidden md:inline ml-2 text-xs font-mono bg-white/15 rounded-sm px-1">
                F4
              </span>
            </Button>
          </div>
          </div>
        </div>
      </div>

      {/* Selector de panel en celular: productos o carrito, con el total siempre visible. */}
      <nav aria-label="Vista del punto de venta" className="md:hidden shrink-0 grid grid-cols-2 border-t bg-card pb-[env(safe-area-inset-bottom)]">
        <button
          type="button"
          aria-pressed={mobilePanel === "products"}
          onClick={() => setMobilePanel("products")}
          className={cn("h-14 text-sm font-medium touch-manipulation", mobilePanel === "products" ? "text-primary border-t-2 border-primary" : "text-muted-foreground")}
        >
          Productos
        </button>
        <button
          type="button"
          aria-pressed={mobilePanel === "cart"}
          onClick={() => setMobilePanel("cart")}
          className={cn("h-14 text-sm font-medium touch-manipulation tabular-nums", mobilePanel === "cart" ? "text-primary border-t-2 border-primary" : "text-muted-foreground")}
        >
          Carrito ({cart.lines.reduce((n, l) => n + l.quantity, 0)}) · {formatCurrency(cart.total)}
        </button>
      </nav>

      {/* Diálogo de pago */}
      <DiscountDialog
        open={discountTarget !== null}
        onOpenChange={(o) => { if (!o) setDiscountTarget(null); }}
        title={discountTitle}
        base={discountBase}
        current={!discountTarget ? null : discountTarget.kind === "cart" ? cartDiscount : lineDiscounts[discountTarget.variantId] ?? null}
        reason={discountReason}
        capPct={discountCap}
        validate={(rule) => (discountTarget ? validateDiscount(discountTarget, rule) : null)}
        onRequestApproval={discountCap == null ? undefined : (rule, why) => { if (discountTarget) requestApprovalFor(discountTarget, rule, why); }}
        onApply={(rule, why) => {
          if (!discountTarget) return;
          applyDiscountRule(discountTarget, rule, why);
          setDiscountTarget(null);
        }}
        onRemove={() => {
          if (!discountTarget) return;
          if (discountTarget.kind === "cart") setCartDiscount(null);
          else setLineDiscounts((prev) => { const next = { ...prev }; delete next[discountTarget.variantId]; return next; });
          setDiscountTarget(null);
        }}
      />

      {selectedCashRegister && discountCap != null && (
        <ApprovalDialog
          open={approvalRequest !== null}
          onOpenChange={(o) => { if (!o) setApprovalRequest(null); }}
          branchId={selectedCashRegister.branchId}
          summary={approvalRequest?.summary ?? ""}
          excess={approvalRequest?.excess ?? 0}
          capPct={discountCap}
          reason={approvalRequest?.reason ?? ""}
          onApproved={(a) => {
            const req = approvalRequest;
            setApproval(a);
            setApprovalRequest(null);
            req?.apply?.();
            toast.success(`Descuento autorizado por ${a.approverName}`);
            if (req?.thenPay) setPaymentOpen(true);
          }}
        />
      )}

      <PaymentDialog
        open={isPaymentOpen}
        total={cart.total}
        onCancel={() => setPaymentOpen(false)}
        onConfirm={handleConfirmPayment}
        account={online ? fiado : null}
      />

      {selectedCashRegister && (
        <AccountPaymentDialog
          customer={abonoCustomer}
          branchId={selectedCashRegister.branchId}
          sessionId={currentSession?.id}
          onOpenChange={(o) => { if (!o) setAbonoCustomer(null); }}
          onDone={(balance) => { if (abonoCustomer) updateCustomerBalance(abonoCustomer.id, balance); setAbonoCustomer(null); }}
        />
      )}

      {/* Diálogo nuevo cliente */}
      <CustomerDialog
        open={isCustomerDialogOpen}
        onCancel={() => setCustomerDialogOpen(false)}
        onCreated={(customer) => {
          setCustomerDialogOpen(false);
          setCustomers((prev) => [...prev, customer]);
          setSelectedCustomer(customer);
        }}
      />

      {/* Diálogo editar cliente */}
      {selectedCustomer && (
        <CustomerEditDialog
          open={isCustomerEditDialogOpen}
          customer={selectedCustomer}
          onCancel={() => setCustomerEditDialogOpen(false)}
          onUpdated={(updated) => {
            setCustomerEditDialogOpen(false);
            setCustomers((prev) =>
              prev.map((c) =>
                c.id === updated.id ? updated : c
              )
            );
            setSelectedCustomer(updated);
          }}
        />
      )}

      {/* Diálogo de edición de precio */}
      <PriceEditDialog
        open={!!priceEditLine}
        lineName={priceEditLine?.variant.name ?? ""}
        currentPrice={priceEditLine?.unitPrice ?? 0}
        onCancel={() => setPriceEditLineId(null)}
        onSave={handleSaveNewPrice}
      />

      {/* Diálogo de cierre de caja */}
      <CashCloseDialog
        open={isCloseDialogOpen}
        sessionId={currentSession.id}
        onCancel={() => setCloseDialogOpen(false)}
        onClosed={() => {
          setCloseDialogOpen(false);
          setCurrentSession(null);
          toast.success("Caja cerrada");
        }}
      />

      {/* Diálogo de movimiento de caja */}
      <CashMovementDialog
        open={isCashMovementOpen}
        sessionId={currentSession.id}
        branchId={selectedCashRegister!.branchId}
        employees={employees}
        onCancel={() => setCashMovementOpen(false)}
        onCreated={() => {
          setCashMovementOpen(false);
          toast.success("Movimiento registrado");
        }}
      />

      {/* Diálogo de stock por sucursal */}
      <StockByBranchDialog
        open={!!stockVariantId}
        variantId={stockVariantId}
        variantName={stockVariantName}
        onClose={() => setStockVariantId(null)}
      />
    </div>
  );
}

// ---- Dialog de stock por sucursal ----
// Necesitas implementar apiClient.getStockByVariant(variantId)
// que devuelva: { branchId, branchName, quantity }[]

function StockByBranchDialog(props: {
  open: boolean;
  variantId: string | null;
  variantName: string;
  onClose: () => void;
}) {
  const { open, variantId, variantName, onClose } = props;
  const [rows, setRows] = useState<BranchStockRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !variantId) return;
    setLoading(true);
    (async () => {
      try {
        const data = await apiClient.getStockByVariant(
          variantId
        );
        setRows(data as BranchStockRow[]);
      } catch (e) {
        console.error(e);
        toast.error(
          "No se pudo cargar el stock por sucursal"
        );
      } finally {
        setLoading(false);
      }
    })();
  }, [open, variantId]);

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Stock por sucursal</DialogTitle>
          <DialogDescription>
            {variantName}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="text-sm text-muted-foreground">
            Cargando stock...
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay información de stock para esta variante.
          </p>
        ) : (
          <div className="border rounded-md max-h-60 overflow-auto text-sm">
            <table className="w-full">
              <thead className="bg-muted/60">
                <tr>
                  <th className="px-3 py-1 text-left">
                    Sucursal
                  </th>
                  <th className="px-3 py-1 text-right">
                    Stock
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.branchId}
                    className="border-t last:border-b-0"
                  >
                    <td className="px-3 py-1">
                      {r.branchName}
                    </td>
                    <td className="px-3 py-1 text-right">
                      {r.quantity}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
