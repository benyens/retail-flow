import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { Receipt } from "@/types";
import { getPendingSale, pendingSaleReceipt, syncedSaleId } from "@/offline/outbox";
import { ReceiptLayout } from "./ReceiptPage";

/**
 * Comprobante de una venta hecha sin conexión, armado con lo guardado en el equipo. Si la
 * venta ya llegó al sistema, abre el comprobante definitivo (con folio).
 */
export default function OfflineReceiptPage() {
  const { clientId } = useParams<{ clientId: string }>();
  const navigate = useNavigate();
  const [state, setState] = useState<{ receipt?: Receipt; error?: string }>({});

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    (async () => {
      const sale = await getPendingSale(clientId);
      if (cancelled) return;
      if (sale) {
        setState({ receipt: pendingSaleReceipt(sale) });
        return;
      }
      const saleId = await syncedSaleId(clientId);
      if (cancelled) return;
      if (saleId) navigate(`/comprobante/${saleId}`, { replace: true });
      else setState({ error: "Esta venta no está guardada en este equipo." });
    })();
    return () => { cancelled = true; };
  }, [clientId, navigate]);

  return (
    <ReceiptLayout
      receipt={state.receipt}
      loading={!state.receipt && !state.error}
      error={state.error ?? null}
      back={{ to: "/pos", label: "Caja" }}
      notice="Venta sin conexión · comprobante provisorio"
    />
  );
}
