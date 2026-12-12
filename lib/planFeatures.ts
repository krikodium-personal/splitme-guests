// Qué incluye el plan del restaurante (pagos en la mesa, promociones, encuesta).
// La fuente de verdad es la base (branch_plan_features); la base además bloquea lo que el plan no incluye.
// Sin plan asignado, todo está habilitado.
import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export type PlanFeatures = { payments: boolean; promotions: boolean; surveys: boolean };

const TODO: PlanFeatures = { payments: true, promotions: true, surveys: true };
const cache = new Map<string, Promise<PlanFeatures>>();

export const loadPlanFeatures = (branchId: string): Promise<PlanFeatures> => {
  if (!cache.has(branchId)) {
    cache.set(branchId, (async () => {
      const { data, error } = await (supabase as any).rpc('branch_plan_features', { p_branch: branchId });
      if (error || !data) {
        cache.delete(branchId); // reintenta la próxima vez
        return TODO;
      }
      return { payments: data.payments !== false, promotions: data.promotions !== false, surveys: data.surveys !== false };
    })());
  }
  return cache.get(branchId)!;
};

export const usePlanFeatures = (branchId?: string | null): PlanFeatures => {
  const [f, setF] = useState<PlanFeatures>(TODO);
  useEffect(() => {
    if (!branchId) { setF(TODO); return; }
    let vivo = true;
    loadPlanFeatures(branchId).then(v => { if (vivo) setF(v); });
    return () => { vivo = false; };
  }, [branchId]);
  return f;
};

/** Avisa al mesero que la mesa pide la cuenta (para planes sin pago en la mesa). */
export const pedirCuentaAlMesero = async (waiterId?: string | null, orderId?: string | null, tableNumber?: number | null): Promise<boolean> => {
  if (!waiterId || !orderId || !tableNumber) return false;
  const { error } = await supabase.from('waiter_notifications').insert({
    waiter_id: waiterId,
    order_id: orderId,
    table_number: tableNumber,
    message: 'Pedir la cuenta',
    status: 'pending',
    created_at: new Date().toISOString(),
  });
  return !error;
};
