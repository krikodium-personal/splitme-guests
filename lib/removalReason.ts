const LABELS: Record<string, string> = {
  sin_stock: 'Sin stock',
  falta_ingrediente: 'Falta un ingrediente',
  error_pedido: 'Error en el pedido',
  cocina_no_puede: 'La cocina no puede prepararlo ahora',
};

/** Justificación corta de una cancelación, para mostrarla junto al producto tachado (sin repetir el nombre). */
export function cancelReasonText(rm?: { reason_code?: string | null; reason_text?: string | null } | null): string {
  if (!rm) return 'Cancelado por el local';
  if (rm.reason_code === 'otro') return (rm.reason_text || '').trim() || 'Cancelado por el local';
  return (rm.reason_code && LABELS[rm.reason_code]) || 'Cancelado por el local';
}

/** Quita la disculpa de los mensajes ya guardados, para que el aviso sea más corto. */
export function trimApology(msg?: string | null): string {
  return (msg || '').replace(/\s*Disculpa las molestias;?\s*/gi, ' ').replace(/\s+/g, ' ').replace(/\s+\./g, '.').trim();
}
