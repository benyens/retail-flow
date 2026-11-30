/**
 * Format number as Chilean peso currency
 */
const clp = new Intl.NumberFormat('es-CL', {
  style: 'currency',
  currency: 'CLP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const zero = clp.format(0);

/**
 * Pesos chilenos. Los negativos se muestran "−$9.000" (es-CL de Intl da "$-9.000") y nunca
 * "−$0". El formateador se crea una sola vez: se llama miles de veces en tablas y en el POS.
 */
export function formatCurrency(amount: number): string {
  const text = clp.format(Math.abs(amount));
  return amount < 0 && text !== zero ? `−${text}` : text;
}

/**
 * Format Chilean RUT with dots and dash
 */
export function formatRut(rut: string): string {
  const cleaned = rut.replace(/[^0-9kK]/g, '');
  if (cleaned.length < 2) return cleaned;
  
  const body = cleaned.slice(0, -1);
  const dv = cleaned.slice(-1).toUpperCase();
  
  const formatted = body.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${formatted}-${dv}`;
}

/**
 * Validate Chilean RUT
 */
export function validateRut(rut: string): boolean {
  const cleaned = rut.replace(/[^0-9kK]/g, '');
  if (cleaned.length < 2) return false;
  
  const body = cleaned.slice(0, -1);
  const dv = cleaned.slice(-1).toUpperCase();
  
  let sum = 0;
  let multiplier = 2;
  
  for (let i = body.length - 1; i >= 0; i--) {
    sum += parseInt(body[i]) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }
  
  const expectedDv = 11 - (sum % 11);
  const expectedDvChar = expectedDv === 11 ? '0' : expectedDv === 10 ? 'K' : expectedDv.toString();
  
  return dv === expectedDvChar;
}

/**
 * Format date for display
 */
export function formatDate(date: string | Date): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('es-CL', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

/**
 * Format datetime for display
 */
export function formatDateTime(date: string | Date): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  // Horario de Chile explícito: el local tiene que ver la hora de la tienda
  // aunque el navegador esté configurado en otra zona.
  return new Intl.DateTimeFormat('es-CL', {
    timeZone: 'America/Santiago',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

/**
 * Format time for display
 */
export function formatTime(date: string | Date): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

/**
 * Generate a simple ID
 */
export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Get document type label
 */
export function getDocTypeLabel(docType: string): string {
  const labels: Record<string, string> = {
    BOLETA: 'Boleta',
    FACTURA: 'Factura',
    CREDIT_NOTE: 'Nota de Crédito',
  };
  return labels[docType] || docType;
}

/**
 * Get document status label and color
 */
export function getDocStatusInfo(status: string): { label: string; color: string } {
  const info: Record<string, { label: string; color: string }> = {
    PENDING_ISSUE: { label: 'Pendiente', color: 'warning' },
    ISSUED: { label: 'Emitida', color: 'success' },
    REJECTED: { label: 'Rechazada', color: 'destructive' },
    VOID_INTERNAL: { label: 'Anulada', color: 'muted' },
  };
  return info[status] || { label: status, color: 'muted' };
}

/**
 * Get payment method label
 */
export function getPaymentMethodLabel(method: string): string {
  const labels: Record<string, string> = {
    CASH: 'Efectivo',
    CARD: 'Tarjeta',
    TRANSFER: 'Transferencia',
    CHECK: 'Cheque',
    OTHER: 'Otro',
    ACCOUNT: 'Fiado',
  };
  return labels[method] || method;
}

/**
 * Get cash movement concept label
 */
export function getCashMovementConceptLabel(concept: string): string {
  const labels: Record<string, string> = {
    WITHDRAW_TO_SAFE: 'Retiro a Bóveda',
    PETTY_CASH_EXPENSE: 'Gasto Menor',
    ADVANCE_EMPLOYEE: 'Adelanto Trabajador',
    BONUS_AGUINALDO: 'Aguinaldo',
    REFUND_CUSTOMER: 'Reembolso Cliente',
    OTHER: 'Otro',
    ACCOUNT_PAYMENT: 'Abono de fiado',
    SUPPLIER_PAYMENT: 'Pago a proveedor',
  };
  return labels[concept] || concept;
}

/**
 * Generate a SKU-like id from a base name.
 * Ej: "Desodorante Fresh" -> "DESODORANTE-FRESH-ABC"
 */
export function generateIdLikeSku(base: string): string {
  if (!base) {
    return `SKU-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  }

  // Normalizar (quitar tildes, etc.)
  const normalized = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  // Dejar solo letras/números y guiones
  const slug = normalized
    .replace(/[^A-Z0-9]+/g, '-')  // espacios y rarezas -> '-'
    .replace(/^-+|-+$/g, '')      // quitar guiones al inicio/fin
    .slice(0, 16);                // limitar largo

  // Sufijo corto para evitar colisión
  const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();

  return `${slug || 'SKU'}-${suffix}`;
}

