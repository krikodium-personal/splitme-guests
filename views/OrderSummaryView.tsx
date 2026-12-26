import React, { useMemo, useState, useEffect } from 'react';
import { cancelReasonText } from '../lib/removalReason';
import { Guest, OrderItem, MenuItem, OrderBatch, PaymentScope } from '../types';
import { formatPrice } from './MenuView';
import { getInitials, getGuestColor } from './GuestInfoView';
import WaiterRequestModal from './WaiterRequestModal';
import WaiterTabButton from '../components/WaiterTabButton';
import { getGroupKeyForCategoryId, ORDER_GROUP_LABELS, type OrderGroupKey } from '../lib/orderGroups';
import { getReplaceVariantInfo, getAddVariantLabels } from '../lib/variantDisplay';
import { formatBillPercent, getBillTierNudge, getDiscountedListUnitPrice, getGroupPromoNudge, promoBadgeLabel, usePromotionsByIds, type GroupPromoNudge, type OrderBillDiscount, type Promotion } from '../lib/promotions';
import { PromoBadge } from '../components/PromoBadge';

// Función helper para calcular tiempo transcurrido desde created_at
const getTimeAgo = (createdAt: string | undefined): string => {
  if (!createdAt) return 'Pedido hace un momento';
  
  const now = new Date();
  const created = new Date(createdAt);
  const diffMs = now.getTime() - created.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);
  
  if (diffMins < 1) return 'Pedido hace un momento';
  if (diffMins < 60) return `Pedido hace ${diffMins} ${diffMins === 1 ? 'minuto' : 'minutos'}`;
  if (diffHours < 24) return `Pedido hace ${diffHours} ${diffHours === 1 ? 'hora' : 'horas'}`;
  return `Pedido hace ${diffDays} ${diffDays === 1 ? 'día' : 'días'}`;
};

// Función helper para calcular tiempo de servicio (entre created_at y served_at)
const getServiceTime = (createdAt: string | undefined, servedAt: string | undefined): string => {
  if (!createdAt || !servedAt) return 'Pedido servido';
  
  const created = new Date(createdAt);
  const served = new Date(servedAt);
  const diffMs = served.getTime() - created.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  
  if (diffMins < 1) return 'Pedido servido en menos de un minuto';
  if (diffMins < 60) return `Pedido servido en ${diffMins} ${diffMins === 1 ? 'minuto' : 'minutos'}`;
  if (diffHours < 24) {
    const remainingMins = diffMins % 60;
    if (remainingMins === 0) {
      return `Pedido servido en ${diffHours} ${diffHours === 1 ? 'hora' : 'horas'}`;
    }
    return `Pedido servido en ${diffHours} ${diffHours === 1 ? 'hora' : 'horas'} y ${remainingMins} ${remainingMins === 1 ? 'minuto' : 'minutos'}`;
  }
  return 'Pedido servido';
};

interface OrderSummaryViewProps {
  guests: Guest[];
  cart: OrderItem[];
  /** Productos que el local canceló: se muestran tachados, con el motivo y el descuento. */
  cancelledItems?: any[];
  batches: OrderBatch[];
  onBack: () => void;
  onNavigateToCategory: (guestId: string, category: string) => void;
  onEditItem: (cartItem: OrderItem) => void;
  onSendGroup: (groupKey: OrderGroupKey) => void;
  onPay?: (scope: PaymentScope) => void;
  /** false si el plan del restaurante no incluye pagar desde la mesa: se pide la cuenta al mesero. */
  canPay?: boolean;
  onRequestBill?: () => Promise<boolean>;
  /** Volver al menú de la misma mesa (cuando no queda nada por pagar). */
  onGoToMenu?: () => void;
  /** Terminar la visita (propina y cierre) cuando todo está servido y pagado. */
  onCloseTable?: () => void;
  sendingGroup?: OrderGroupKey | null;
  onUpdateQuantity: (id: string, delta: number) => void;
  onRemoveItemFromBatch?: (cartItemId: string) => Promise<void>;
  /** Borra los productos sin enviar indicados. Devuelve true si se borraron. */
  onDiscardUnsent?: (itemIds: string[]) => Promise<boolean>;
  /** Total ya cobrado en rondas anteriores (con descuento aplicado). */
  alreadyPaidTotal?: number;
  menuItems: MenuItem[];
  categories: any[];
  tableNumber?: number;
  waiter?: any;
  currentGuestId?: string | null;
  activeOrderId?: string | null;
  restaurant?: { logo_url?: string | null } | null;
  billDiscount?: OrderBillDiscount;
}

const OrderSummaryView: React.FC<OrderSummaryViewProps> = ({ 
  guests, cart, cancelledItems = [], batches, onBack, onSendGroup, onPay, sendingGroup = null, onUpdateQuantity, onRemoveItemFromBatch, onDiscardUnsent, onGoToMenu, onCloseTable, canPay = true, onRequestBill, alreadyPaidTotal = 0, menuItems, categories, currentGuestId, waiter, tableNumber, activeOrderId, restaurant, billDiscount
}) => {
  const getItemImageUrl = (imageUrl?: string | null) => (imageUrl || '').trim() || restaurant?.logo_url || '';
  const [isWaiterModalOpen, setIsWaiterModalOpen] = useState(false);
  const [showUnsentProductsModal, setShowUnsentProductsModal] = useState(false);
  const [discardingUnsent, setDiscardingUnsent] = useState(false);
  const [showUnservedModal, setShowUnservedModal] = useState(false);
  // El comensal ya eligió «seguir pidiendo» en el modal anterior: el siguiente modal no le ofrece cerrar la mesa
  const [keepOrderingIntent, setKeepOrderingIntent] = useState(false);
  const [pidiendoCuenta, setPidiendoCuenta] = useState(false);
  const [cuentaPedida, setCuentaPedida] = useState(false);
  const [itemToRemoveFromBatch, setItemToRemoveFromBatch] = useState<OrderItem | null>(null);

  // Debug: Log waiter data
  useEffect(() => {
    console.log('[OrderSummaryView] Waiter data:', waiter);
    console.log('[OrderSummaryView] Will show button?', !!waiter);
  }, [waiter]);
  
  const isCurrentUserHost = useMemo(() => 
    !!(currentGuestId && guests.find(g => g.id === currentGuestId)?.isHost), 
    [guests, currentGuestId]
  );
  const hostGuest = useMemo(() => guests.find(g => g.isHost === true), [guests]);
  const hostDisplayName = (hostGuest?.name || 'el anfitrión').replace(/\s*\(Tú\)\s*$/i, '').trim() || 'el anfitrión';
  const [currentTime, setCurrentTime] = useState(new Date()); // Para actualizar el tiempo cada minuto
  const [viewMode, setViewMode] = useState<'batches' | 'guests'>('batches'); // 'batches' = pedidos realizados, 'guests' = pedidos de comensales

  // Actualizar el tiempo cada minuto para refrescar los indicadores "hace X minutos"
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date());
    }, 60000); // Actualizar cada minuto

    return () => clearInterval(interval);
  }, []);
  // Items pendientes: status elegido, batch_id null o batch CREADO (retrocompat)
  const pendingItems = cart.filter(i => {
    const isElegido = i.status === 'elegido' || (!i.status && !i.isConfirmed);
    const isPending = !i.batch_id || batches.some(b => b.id === i.batch_id && b.status === 'CREADO');
    return isElegido && isPending;
  });

  // Agrupar pendientes por categoría (entradas/bebidas, principales/guarniciones, postres/cafetería)
  const pendingByGroup = useMemo(() => {
    const groups: Record<OrderGroupKey, OrderItem[]> = {
      entradas_bebidas: [],
      principales_guarniciones: [],
      postres_cafeteria: [],
    };
    pendingItems.forEach(item => {
      const menuItem = menuItems.find(m => m.id === item.itemId);
      if (!menuItem) return;
      const groupKey = getGroupKeyForCategoryId(menuItem.category_id, categories);
      groups[groupKey].push(item);
    });
    return groups;
  }, [pendingItems, menuItems, categories]);

  // Aviso "Sumá 1 más…" para promos grupales incompletas: se muestra una vez por producto, en la fila pendiente del comensal actual si tiene una
  const cartPromotions = usePromotionsByIds(cart.map(i => i.promotionId).filter((id): id is string => !!id));
  const promoNudgeByRowId = useMemo(() => {
    const groups = new Map<string, { promo: Promotion; list: number; units: number; rows: OrderItem[] }>();
    cart.forEach(item => {
      const promo = item.promotionId ? cartPromotions.get(item.promotionId) : undefined;
      if (!promo || item.listUnitPrice == null || item.quantity <= 0) return;
      const key = `${item.itemId}|${promo.id}|${item.listUnitPrice}`;
      const group = groups.get(key) ?? { promo, list: item.listUnitPrice, units: 0, rows: [] };
      group.units += item.quantity;
      group.rows.push(item);
      groups.set(key, group);
    });
    const result = new Map<string, { promo: Promotion; nudge: GroupPromoNudge; canAdd: boolean }>();
    groups.forEach(({ promo, list, units, rows }) => {
      const nudge = getGroupPromoNudge(promo, units, list);
      if (!nudge) return;
      const pendingRows = rows.filter(r => pendingItems.some(p => p.id === r.id));
      const ownRow = pendingRows.find(r => r.guestId === currentGuestId);
      const target = ownRow ?? pendingRows[0];
      if (target) result.set(target.id, { promo, nudge, canAdd: !!ownRow });
    });
    return result;
  }, [cart, cartPromotions, pendingItems, currentGuestId]);

  const confirmedItems = cart.filter(i => i.status === 'pedido' || (!i.status && i.isConfirmed));

  // Total Acumulado: solo items en batches ya enviados (excluir CREADO y sin batch)
  const grandTotal = cart.reduce((sum, item) => {
    const isInCreatedBatch = !item.batch_id || batches.some(b => b.id === item.batch_id && (b.status || '').toUpperCase() === 'CREADO');
    if (isInCreatedBatch) return sum;
    const menuItem = menuItems.find(m => m.id === item.itemId);
    const unitPrice = item.unitPrice ?? menuItem?.price ?? 0;
    return sum + unitPrice * item.quantity;
  }, 0);

  // Agrupar items por comensal para la vista de comensales
  const itemsByGuest = useMemo(() => {
    return guests.map(guest => {
      const guestItems = cart.filter(item => item.guestId === guest.id);
      const guestTotal = guestItems.reduce((sum, item) => {
        const menuItem = menuItems.find(m => m.id === item.itemId);
        const unitPrice = item.unitPrice ?? menuItem?.price ?? 0;
        return sum + unitPrice * item.quantity;
      }, 0);
      return {
        guest,
        items: guestItems,
        cancelled: cancelledItems.filter(c => c.guest_id === guest.id),
        total: guestTotal
      };
    }).filter(group => group.items.length > 0 || group.cancelled.length > 0);
  }, [guests, cart, cancelledItems, menuItems]);

  // Agrupación dinámica por Lote (Batch) usando el estado real de DB
  const confirmedByBatch = useMemo(() => {
    console.log("[OrderSummaryView] Batches recibidos:", batches.map(b => ({ id: b.id, batch_number: b.batch_number, status: b.status })));
    const result = batches
      .map(batch => ({
        ...batch,
        items: confirmedItems.filter(i => i.batch_id === batch.id),
        cancelled: cancelledItems.filter(c => c.batch_id === batch.id)
      }))
      .filter(b => {
        // Solo incluir batches que tengan items confirmados y que NO sean 'CREADO'
        const hasItems = b.items.length > 0 || b.cancelled.length > 0;
        const isNotCreated = b.status?.toUpperCase() !== 'CREADO';
        console.log("[OrderSummaryView] Batch #", b.batch_number, "status:", b.status, "hasItems:", hasItems, "isNotCreated:", isNotCreated);
        return hasItems && isNotCreated;
      })
      .reverse(); // Recientes arriba
    console.log("[OrderSummaryView] confirmedByBatch result:", result.map(b => ({ batch_number: b.batch_number, status: b.status, itemsCount: b.items.length })));
    return result;
  }, [batches, confirmedItems, cancelledItems]);

  // Enviados a cocina pero todavía no servidos (ENVIADO, PREPARANDO, LISTO...)
  const unservedItems = useMemo(
    () => confirmedByBatch
      .filter(b => (b.status || '').trim().toUpperCase() !== 'SERVIDO')
      .flatMap(b => b.items),
    [confirmedByBatch]
  );

  const servedTotal = useMemo(() => confirmedByBatch
    .filter(b => (b.status || '').trim().toUpperCase() === 'SERVIDO')
    .flatMap(b => b.items)
    .reduce((sum, item) => {
      const menuItem = menuItems.find(m => m.id === item.itemId);
      return sum + (item.unitPrice ?? menuItem?.price ?? 0) * item.quantity;
    }, 0),
    [confirmedByBatch, menuItems]
  );

  // Descuento por monto de cuenta: el % lo calcula la DB sobre lo enviado; el aviso cuenta también lo que falta enviar
  const billPercent = billDiscount?.percent ?? 0;
  const withBillDiscount = (amount: number) => Math.round(amount * (1 - billPercent / 100) * 100) / 100;
  const payableGrandTotal = withBillDiscount(grandTotal);
  // Lo que realmente falta cobrar en cada alcance, descontando lo ya pagado en rondas anteriores
  const servedRemaining = Math.max(0, withBillDiscount(servedTotal) - alreadyPaidTotal);
  const allRemaining = Math.max(0, payableGrandTotal - alreadyPaidTotal);
  // Todo servido, nada enviado en curso y lo acumulado ya está pagado: no queda nada por cobrar
  // Lo acumulado ya está pagado en su totalidad (aunque haya platos sin servir): no queda nada por cobrar ni dividir
  const allPaid = confirmedItems.length > 0 && alreadyPaidTotal > 0 && allRemaining <= 0.01;
  const allServedAndPaid = allPaid && unservedItems.length === 0;
  const pendingTotal = pendingItems.reduce((sum, item) => {
    const menuItem = menuItems.find(m => m.id === item.itemId);
    return sum + (item.unitPrice ?? menuItem?.price ?? 0) * item.quantity;
  }, 0);
  const billNudge = billDiscount && !billDiscount.locked && billDiscount.tiers.length > 0
    ? getBillTierNudge(billDiscount.tiers, grandTotal + pendingTotal)
    : null;

  const proceedToPay = () => {
    if (unservedItems.length > 0) setShowUnservedModal(true);
    else onPay?.('all');
  };

  const getStatusConfig = (status: string) => {
    // Normalizar el status: trim y uppercase
    const s = (status || '').trim().toUpperCase();
    console.log("[OrderSummaryView] getStatusConfig recibió:", status, "normalizado a:", s);
    
    switch (s) {
      case 'SERVIDO': 
        return { icon: 'check_circle', color: 'text-primary', label: 'Servido', bg: 'bg-primary/5' };
      case 'LISTO': 
        return { icon: 'notifications_active', color: 'text-blue-400', label: '¡Llegando!', bg: 'bg-blue-400/10 animate-pulse' };
      case 'EN PREPARACIÓN': 
      case 'PREPARANDO':
        return { icon: 'skillet', color: 'text-orange-400', label: 'En cocina', bg: 'bg-orange-400/5' };
      case 'ENVIADO':
        return { icon: 'send', color: 'text-blue-400', label: 'Enviado', bg: 'bg-blue-400/5' };
      case 'CREADO':
        // No debería aparecer aquí porque se filtra antes, pero por si acaso
        return { icon: 'schedule', color: 'text-white/40', label: 'En espera', bg: 'bg-white/5' };
      default: 
        console.warn("[OrderSummaryView] Status desconocido:", s, "usando default");
        return { icon: 'schedule', color: 'text-white/40', label: 'Recibido', bg: 'bg-white/5' };
    }
  };

  return (
    <div className="bg-background-dark text-white font-display h-screen flex flex-col">
      <div className="flex items-center p-4 border-b border-white/5 sticky top-0 bg-background-dark/95 backdrop-blur-md z-10">
        <button onClick={onBack} disabled={!!sendingGroup} className="size-10 flex items-center justify-center rounded-full hover:bg-white/5">
          <span className="material-symbols-outlined">arrow_back</span>
        </button>
        <h2 className="flex-1 text-center font-bold">Resumen de Mesa</h2>
        <div className="size-10"></div>
      </div>

      {/* Toggle para cambiar entre vistas */}
      <div className="px-4 pt-4 pb-2 border-b border-white/5">
        <p className="text-text-secondary text-xs font-bold mb-2 pl-1">Ver comanda organizada por:</p>
        <div className="flex gap-2 bg-surface-dark rounded-xl p-1 border border-white/5">
          <button
            onClick={() => setViewMode('batches')}
            className={`flex-1 py-2.5 px-4 rounded-lg font-black text-xs transition-all ${
              viewMode === 'batches'
                ? 'bg-primary text-black shadow-lg'
                : 'text-white/60 hover:text-white/80'
            }`}
          >
            Pedidos
          </button>
          <button
            onClick={() => setViewMode('guests')}
            className={`flex-1 py-2.5 px-4 rounded-lg font-black text-xs transition-all ${
              viewMode === 'guests'
                ? 'bg-primary text-black shadow-lg'
                : 'text-white/60 hover:text-white/80'
            }`}
          >
            Comensales
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 pb-64 no-scrollbar">
        {viewMode === 'batches' ? (
          <>
        {/* SECCIÓN: PENDIENTES - Agrupados por categoría con botón "Pedir ahora" por grupo */}
        {pendingItems.length > 0 && (
          <div className="mb-10">
            <h3 className="text-primary text-[10px] font-black uppercase tracking-[0.3em] mb-4 pl-2">Por Enviar a Cocina</h3>
            <div className="space-y-6">
              {(['entradas_bebidas', 'principales_guarniciones', 'postres_cafeteria'] as OrderGroupKey[]).map(groupKey => {
                const items = pendingByGroup[groupKey];
                if (items.length === 0) return null;
                return (
                  <div key={groupKey} className="bg-surface-dark rounded-3xl p-4 border border-primary/20 shadow-lg">
                    <div className="flex items-center justify-between mb-4">
                      <h4 className="text-xs font-black text-white/80 uppercase tracking-widest">{ORDER_GROUP_LABELS[groupKey]}</h4>
                      {isCurrentUserHost && (
                        <button
                          onClick={() => onSendGroup(groupKey)}
                          disabled={!!sendingGroup}
                          className="h-10 px-5 bg-primary text-black rounded-xl font-black text-xs flex items-center gap-2 shadow-lg active:scale-[0.98] transition-all"
                        >
                          <span className={`material-symbols-outlined text-base ${sendingGroup === groupKey ? 'animate-spin' : ''}`}>{sendingGroup === groupKey ? 'sync' : 'send'}</span>
                          {sendingGroup === groupKey ? 'Enviando...' : 'Pedir ahora'}
                        </button>
                      )}
                    </div>
                    <div className="space-y-3">
                      {items.map(item => {
                        const dish = menuItems.find(m => m.id === item.itemId);
                        const guest = guests.find(g => g.id === item.guestId);
                        const replaceInfo = getReplaceVariantInfo(dish, item);
                        const addLabels = getAddVariantLabels(dish, item);
                        const listUnitPrice = getDiscountedListUnitPrice(item);
                        const promoNudge = promoNudgeByRowId.get(item.id);
                        return (
                          <div key={item.id} className="flex flex-col gap-2">
                            <div className="flex items-center gap-4">
                              <div className={`size-5 rounded-full ${getGuestColor(item.guestId)} flex items-center justify-center shrink-0`}>
                                <span className="text-[7px] font-black text-white">{getInitials(guest?.name || '?')}</span>
                              </div>
                              <div className="size-12 rounded-xl bg-cover bg-center shrink-0 border border-white/5 bg-white/5" style={{ backgroundImage: getItemImageUrl(dish?.image_url) ? `url("${getItemImageUrl(dish?.image_url).replace(/"/g, '\\"')}")` : undefined }}></div>
                              <div className="flex-1 min-w-0">
                                <p className="text-[10px] text-white/50 truncate">{guest?.name}</p>
                                <p className="text-sm font-bold truncate">{dish?.name}</p>
                                {replaceInfo && (
                                  <p className="text-[10px] uppercase"><span className="text-white/60">{replaceInfo.groupName}: </span><span className="font-bold text-white">{replaceInfo.optionNames.join(', ')}</span></p>
                                )}
                                <p className="text-primary text-[13px] font-semibold">
                                  <span className="price-amount">${formatPrice(item.unitPrice ?? Number(dish?.price || 0))}</span>
                                  {listUnitPrice != null && (
                                    <span className="ml-2 text-white/40 text-[11px] font-medium line-through price-amount">${formatPrice(listUnitPrice)}</span>
                                  )}
                                </p>
                              </div>
                              <div className="flex items-center gap-3 bg-background-dark/50 rounded-full px-2 py-1 shrink-0 border border-white/5">
                                <button onClick={() => onUpdateQuantity(item.id, -1)} className="size-6 rounded-full hover:bg-white/10 flex items-center justify-center"><span className="material-symbols-outlined text-xs">remove</span></button>
                                <span className="text-xs font-black w-4 text-center">{item.quantity}</span>
                                <button onClick={() => onUpdateQuantity(item.id, 1)} className="size-6 rounded-full bg-white/10 flex items-center justify-center"><span className="material-symbols-outlined text-xs">add</span></button>
                              </div>
                            </div>
                            {promoNudge && (
                              <div className="ml-9 flex items-center gap-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                                <span className="material-symbols-outlined text-rose-400 text-base shrink-0">sell</span>
                                <p className="flex-1 min-w-0 text-[12px] leading-snug text-white/85">
                                  <span className="font-black text-rose-400">{promoBadgeLabel(promoNudge.promo)}</span>{' · '}
                                  {promoNudge.canAdd ? 'Sumá' : 'Si alguien suma'} {promoNudge.nudge.missing} más y {promoNudge.canAdd ? 'llevás' : 'llevan'} {promoNudge.nudge.totalUnits} por{' '}
                                  <span className="font-bold text-white price-amount">${formatPrice(promoNudge.nudge.totalPrice)}</span>
                                </p>
                                {promoNudge.canAdd && (
                                  <button
                                    onClick={() => onUpdateQuantity(item.id, promoNudge.nudge.missing)}
                                    className="shrink-0 h-8 px-3 rounded-full bg-rose-500 text-white text-[11px] font-black flex items-center gap-1 active:scale-95 transition-transform"
                                  >
                                    <span className="material-symbols-outlined text-sm">add</span>
                                    Sumar {promoNudge.nudge.missing}
                                  </button>
                                )}
                              </div>
                            )}
                            {(item.extras?.length > 0 || item.removedIngredients?.length > 0 || addLabels.length > 0) && (
                              <div className="flex flex-wrap items-center gap-1.5 ml-16">
                                {addLabels.map(label => (
                                  <span key={label} className="text-[9px] font-black uppercase bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-md border border-blue-500/40">{label}</span>
                                ))}
                                {item.extras?.filter(ex => ex && ex.trim()).map(ex => (
                                  <span key={ex} className="text-[9px] font-black uppercase bg-green-500/20 text-green-400 px-2 py-0.5 rounded-md border border-green-500/40">+{ex}</span>
                                ))}
                                {item.removedIngredients?.filter(rem => rem && rem.trim()).map(rem => (
                                  <span key={rem} className="text-[9px] font-black uppercase bg-red-500/10 text-red-400 px-2 py-0.5 rounded-md border border-red-500/20">-{rem}</span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* SECCIÓN: HISTORIAL REAL DE LOTES */}
        {confirmedByBatch.length > 0 && (
          <div className="space-y-8 animate-fade-in">
            <h3 className="text-text-secondary text-[10px] font-black uppercase tracking-[0.3em] pl-2">Pedidos Realizados</h3>
            {confirmedByBatch.map((batch) => {
              // Usar el status del batch directamente, asegurándonos de que no sea undefined
              const batchStatus = (batch.status || '').trim().toUpperCase();
              const status = getStatusConfig(batchStatus);
              console.log("[OrderSummaryView] Batch #", batch.batch_number, "raw status:", batch.status, "normalized:", batchStatus, "config:", status);
              return (
                <div key={batch.id} className="space-y-3">
                  <div className="px-2">
                    <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">Envío #{batch.batch_number}</span>
                    <div className={`flex items-center gap-1.5 px-3 py-1 rounded-full border border-current ${status.color} ${status.bg}`}>
                       <span className="material-symbols-outlined text-[14px] font-black">{status.icon}</span>
                       <span className="text-[9px] font-black uppercase tracking-widest">{status.label}</span>
                    </div>
                    </div>
                    <p className="text-[9px] text-white/40 font-medium">
                      {batchStatus === 'SERVIDO' 
                        ? getServiceTime(batch.created_at, batch.served_at)
                        : getTimeAgo(batch.created_at)
                      }
                    </p>
                  </div>

                  <div className="bg-surface-dark/50 rounded-3xl border border-white/5 overflow-hidden shadow-sm">
                    <div className="divide-y divide-white/5">
                      {batch.items.map(item => {
                        const dish = menuItems.find(m => m.id === item.itemId);
                        const guest = guests.find(g => g.id === item.guestId);
                        const replaceInfo = getReplaceVariantInfo(dish, item);
                        const addLabels = getAddVariantLabels(dish, item);
                        const canRemove = (batch.status || '').toUpperCase() === 'ENVIADO' && onRemoveItemFromBatch;
                        const listUnitPrice = getDiscountedListUnitPrice(item);
                        return (
                          <div key={item.id} className="p-4 flex flex-col gap-2">
                            <div className="flex items-center gap-4">
                            <div className="size-11 rounded-xl bg-cover bg-center shrink-0 grayscale opacity-40 border border-white/5 bg-white/5" style={{ backgroundImage: getItemImageUrl(dish?.image_url) ? `url("${getItemImageUrl(dish?.image_url).replace(/"/g, '\\"')}")` : undefined }}></div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-0.5">
                                <div className={`size-4 rounded-full ${getGuestColor(item.guestId)} flex items-center justify-center shrink-0`}>
                                  <span className="text-[6px] font-black text-white">{getInitials(guest?.name || '?')}</span>
                                </div>
                                <p className="text-sm font-bold text-white/80 truncate">{dish?.name}</p>
                              </div>
                              {replaceInfo && (
                                <p className="text-[10px] uppercase"><span className="text-white/50">{replaceInfo.groupName}: </span><span className="font-bold text-white">{replaceInfo.optionNames.join(', ')}</span></p>
                              )}
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <p className="text-white/30 text-[10px] font-black uppercase tracking-widest whitespace-nowrap">Cantidad: {item.quantity}</p>
                                {listUnitPrice != null && item.promotionId && cartPromotions.has(item.promotionId) && <PromoBadge promotion={cartPromotions.get(item.promotionId)!} />}
                              </div>
                            </div>
                            <div className="flex flex-col items-end shrink-0 leading-tight">
                              <span className="text-[15px] font-semibold text-white/80 price-amount">${formatPrice((item.unitPrice ?? dish?.price ?? 0) * item.quantity)}</span>
                              {listUnitPrice != null && (
                                <span className="text-[11px] text-white/35 line-through price-amount">${formatPrice(listUnitPrice * item.quantity)}</span>
                              )}
                            </div>
                            {canRemove && (
                              <button
                                onClick={() => setItemToRemoveFromBatch(item)}
                                className="size-9 shrink-0 flex items-center justify-center rounded-full hover:bg-red-500/20 text-red-400 transition-colors"
                                title="Quitar del pedido"
                              >
                                <span className="material-symbols-outlined text-lg">delete</span>
                              </button>
                            )}
                            </div>
                            {/* Variantes add y personalizaciones */}
                            {(item.extras?.length > 0 || item.removedIngredients?.length > 0 || addLabels.length > 0) && (
                              <div className="flex flex-wrap items-center gap-1.5 ml-[60px]">
                                {addLabels.map(label => (
                                  <span key={label} className="text-[9px] font-black uppercase bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-md border border-blue-500/40">{label}</span>
                                ))}
                                {item.extras?.filter(ex => ex && ex.trim()).map(ex => (
                                  <span key={ex} className="text-[9px] font-black uppercase bg-green-500/20 text-green-400 px-2 py-0.5 rounded-md border border-green-500/40">+{ex}</span>
                                ))}
                                {item.removedIngredients?.filter(rem => rem && rem.trim()).map(rem => (
                                  <span key={rem} className="text-[9px] font-black uppercase bg-red-500/10 text-red-400 px-2 py-0.5 rounded-md border border-red-500/20">-{rem}</span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {batch.cancelled.map((c: any) => {
                        const dish = menuItems.find(m => m.id === c.menu_item_id);
                        const rm = c._cancel;
                        const amount = rm?.amount != null ? Number(rm.amount) : (Number(c.unit_price) || 0) * (Number(c.quantity) || 1);
                        return (
                          <div key={c.id} className="p-4 flex flex-col gap-3 bg-red-500/[0.04]">
                            <div className="flex items-center gap-4">
                              <div className="size-11 rounded-xl bg-cover bg-center shrink-0 grayscale opacity-30 border border-white/5 bg-white/5" style={{ backgroundImage: getItemImageUrl(dish?.image_url) ? `url('${getItemImageUrl(dish?.image_url)}')` : undefined }}></div>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-bold text-white/40 line-through decoration-red-400/70 decoration-2">{dish?.name || rm?.item_name || 'Producto'}</p>
                                <p className="text-white/30 text-[10px] font-black uppercase tracking-widest line-through">Cantidad: {c.quantity}</p>
                                <span className="inline-block mt-1 text-[9px] font-black uppercase tracking-widest text-red-400 border border-red-500/40 bg-red-500/10 rounded-md px-1.5 py-0.5">Cancelado</span>
                              </div>
                              <div className="flex flex-col items-end shrink-0 leading-tight">
                                <span className="text-[15px] font-semibold text-white/30 line-through price-amount">${formatPrice(amount)}</span>
                                <span className="text-[10px] font-black text-green-400 price-amount">−${formatPrice(amount)} descontado</span>
                              </div>
                            </div>
                            <div className="ml-[60px] flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2">
                              <span className="material-symbols-outlined text-red-400 text-base leading-none">info</span>
                              <p className="text-[11px] leading-snug text-white/80">{cancelReasonText(rm)}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {cart.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-center opacity-20 pt-20">
            <span className="material-symbols-outlined text-6xl mb-4">shopping_cart</span>
            <p className="font-bold">Tu carrito está vacío</p>
          </div>
            )}
          </>
        ) : (
          <>
            {/* VISTA: PEDIDOS DE LOS COMENSALES */}
            {itemsByGuest.length > 0 ? (
              <div className="space-y-6 animate-fade-in">
                {itemsByGuest.map(({ guest, items, cancelled, total }) => (
                  <div key={guest.id} className="bg-surface-dark rounded-3xl p-5 border border-white/5 shadow-lg">
                    {/* Header del comensal */}
                    <div className="flex items-center justify-between mb-4 pb-4 border-b border-white/5">
                      <div className="flex items-center gap-3">
                        <div className={`size-10 rounded-full ${getGuestColor(guest.id)} flex items-center justify-center`}>
                          <span className="text-sm font-black text-white">{getInitials(guest.name)}</span>
                        </div>
                        <div>
                          <p className="text-base font-black text-white">{guest.name}</p>
                          <p className="text-[10px] text-white/40 font-medium uppercase tracking-widest">
                            {items.length} {items.length === 1 ? 'plato' : 'platos'}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-white/40 font-medium uppercase tracking-widest mb-1">Subtotal</p>
                        <p className="text-[22px] font-black price-amount">${formatPrice(total)}</p>
                      </div>
                    </div>

                    {/* Lista de platos del comensal */}
                    <div className="space-y-4">
                      {items.map(item => {
                        const dish = menuItems.find(m => m.id === item.itemId);
                        const unitPrice = item.unitPrice ?? (dish?.price ?? 0);
                        const itemTotal = unitPrice * item.quantity;
                        const listUnitPrice = getDiscountedListUnitPrice(item);
                        const replaceInfo = getReplaceVariantInfo(dish, item);
                        const addLabels = getAddVariantLabels(dish, item);
                        return (
                          <div key={item.id} className="flex flex-col gap-2">
                            <div className="flex items-start gap-4">
                              <div className="relative shrink-0">
                                <div className="size-14 rounded-xl bg-cover bg-center border border-white/5 bg-white/5" style={{ backgroundImage: getItemImageUrl(dish?.image_url) ? `url("${getItemImageUrl(dish?.image_url).replace(/"/g, '\\"')}")` : undefined }}></div>
                                <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-primary text-black text-[11px] font-black flex items-center justify-center border-2 border-surface-dark shadow">{item.quantity}</span>
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-bold mb-1">{dish?.name}</p>
                                {listUnitPrice != null && item.promotionId && cartPromotions.has(item.promotionId) && <PromoBadge promotion={cartPromotions.get(item.promotionId)!} className="mb-1" />}
                                {replaceInfo && (
                                  <p className="text-[10px] uppercase mb-1"><span className="text-white/60">{replaceInfo.groupName}: </span><span className="font-bold text-white">{replaceInfo.optionNames.join(', ')}</span></p>
                                )}
                              </div>
                              <div className="text-right shrink-0">
                                <p className="text-[15px] font-semibold price-amount">${formatPrice(itemTotal)}</p>
                                <p className="text-[11px] text-white/50 price-amount">${formatPrice(unitPrice)} c/u</p>
                                {listUnitPrice != null && (
                                  <p className="text-[11px] text-white/35 line-through price-amount">${formatPrice(listUnitPrice * item.quantity)}</p>
                                )}
                              </div>
                            </div>
                            {/* Variantes add y personalizaciones */}
                            {(item.extras?.length > 0 || item.removedIngredients?.length > 0 || addLabels.length > 0) && (
                              <div className="flex flex-wrap items-center gap-1.5 ml-[72px]">
                                {addLabels.map(label => (
                                  <span key={label} className="text-[9px] font-black uppercase bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-md border border-blue-500/40">{label}</span>
                                ))}
                                {item.extras?.filter(ex => ex && ex.trim()).map(ex => (
                                  <span key={ex} className="text-[9px] font-black uppercase bg-green-500/20 text-green-400 px-2 py-0.5 rounded-md border border-green-500/40">+{ex}</span>
                                ))}
                                {item.removedIngredients?.filter(rem => rem && rem.trim()).map(rem => (
                                  <span key={rem} className="text-[9px] font-black uppercase bg-red-500/10 text-red-400 px-2 py-0.5 rounded-md border border-red-500/20">-{rem}</span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {cancelled.map((c: any) => {
                        const dish = menuItems.find(m => m.id === c.menu_item_id);
                        const rm = c._cancel;
                        const amount = rm?.amount != null ? Number(rm.amount) : (Number(c.unit_price) || 0) * (Number(c.quantity) || 1);
                        return (
                          <div key={c.id} className="flex flex-col gap-2 rounded-2xl bg-red-500/[0.04] p-2 -mx-2">
                            <div className="flex items-start gap-4">
                              <div className="size-14 rounded-xl bg-cover bg-center shrink-0 border border-white/5 bg-white/5 grayscale opacity-40" style={{ backgroundImage: getItemImageUrl(dish?.image_url) ? `url("${getItemImageUrl(dish?.image_url).replace(/"/g, '\\"')}")` : undefined }}></div>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-bold text-white/40 line-through decoration-red-400/70 decoration-2">{dish?.name || rm?.item_name || 'Producto'}</p>
                                <p className="text-white/30 text-[10px] font-black uppercase tracking-widest line-through">Cantidad: {c.quantity}</p>
                                <span className="inline-block mt-1 text-[9px] font-black uppercase tracking-widest text-red-400 border border-red-500/40 bg-red-500/10 rounded-md px-1.5 py-0.5">Cancelado</span>
                              </div>
                              <div className="flex flex-col items-end shrink-0 leading-tight">
                                <span className="text-sm font-semibold text-white/30 line-through price-amount">${formatPrice(amount)}</span>
                                <span className="text-[10px] font-black text-green-400 price-amount">−${formatPrice(amount)} descontado</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2">
                              <span className="material-symbols-outlined text-red-400 text-base leading-none">info</span>
                              <p className="text-[11px] leading-snug text-white/80">{cancelReasonText(rm)}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center opacity-20 pt-20">
                <span className="material-symbols-outlined text-6xl mb-4">people</span>
                <p className="font-bold">No hay pedidos de comensales</p>
              </div>
            )}
          </>
        )}
      </div>

      <div className="fixed bottom-0 left-0 w-full p-4 bg-background-dark border-t border-white/5 z-20 space-y-3 shadow-2xl">
        <div className="flex flex-col items-start px-2">
           <span className="flex items-center gap-2">
             <span className="text-text-secondary font-medium">Total Acumulado</span>
             {billPercent > 0 && grandTotal > 0 && (
               <span className="text-xs font-bold text-primary">{formatBillPercent(billPercent)}% off</span>
             )}
           </span>
           <span className="text-[28px] font-black price-amount leading-tight">${formatPrice(payableGrandTotal)}</span>
        </div>
        {(unservedItems.length > 0 || alreadyPaidTotal > 0) && (
          <p className="px-2 -mt-1 text-xs text-text-secondary leading-snug">
            {alreadyPaidTotal > 0 && <>Ya pagado: <span className="font-bold text-white price-amount">${formatPrice(alreadyPaidTotal)}</span>{unservedItems.length > 0 && !allPaid ? ' · ' : ''}</>}
            {unservedItems.length > 0 && !allPaid && <>Servido: <span className="font-bold text-white price-amount">${formatPrice(withBillDiscount(servedTotal))}</span></>}
            {unservedItems.length > 0 && !allPaid && <>{' · '}Falta servir: <span className="font-bold text-white price-amount">${formatPrice(Math.max(0, payableGrandTotal - withBillDiscount(servedTotal)))}</span> (se paga cuando llegue a la mesa)</>}
          </p>
        )}
        {billNudge && (
          <div className="mx-2 flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2">
            <span className="material-symbols-outlined text-primary text-lg shrink-0">local_offer</span>
            <p className="text-xs text-white/80 leading-snug">
              Sumá <span className="font-bold text-white price-amount">${formatPrice(billNudge.missing)}</span> más a la cuenta de la mesa y obtienen{' '}
              <span className="font-bold text-primary">{formatBillPercent(billNudge.percent)}% off</span> en el total
            </p>
          </div>
        )}
        
        <div className="flex flex-col gap-3">
          {confirmedItems.length > 0 && isCurrentUserHost && allServedAndPaid ? (
            <>
              <button onClick={() => onGoToMenu?.()} className="w-full h-14 rounded-2xl font-black flex items-center justify-center gap-2 transition-all bg-primary hover:bg-primary-dark active:scale-[0.98] text-black shadow-xl shadow-primary/20">
                <span className="material-symbols-outlined font-black">restaurant_menu</span>
                <span>Volver al menú</span>
              </button>
              <button onClick={() => onCloseTable?.()} className="w-full h-12 rounded-2xl font-bold flex items-center justify-center gap-2 transition-all bg-white/5 border border-white/10 text-white active:scale-[0.98]">
                <span className="material-symbols-outlined">door_front</span>
                <span>Cerrar la mesa</span>
              </button>
            </>
          ) : allPaid ? null : confirmedItems.length > 0 && !canPay ? (
            <>
              <button disabled={pidiendoCuenta || cuentaPedida} onClick={async () => {
                setPidiendoCuenta(true);
                const ok = onRequestBill ? await onRequestBill() : false;
                setPidiendoCuenta(false);
                if (ok) setCuentaPedida(true); else alert('No se pudo avisar al mesero. Intenta de nuevo o llámalo.');
              }} className="w-full h-14 rounded-2xl font-black flex items-center justify-center gap-2 transition-all bg-primary hover:bg-primary-dark active:scale-[0.98] text-black shadow-xl shadow-primary/20 disabled:opacity-60">
                <span className="material-symbols-outlined font-black">{cuentaPedida ? 'check' : 'receipt_long'}</span>
                <span>{cuentaPedida ? 'El mesero ya viene con la cuenta' : pidiendoCuenta ? 'Avisando al mesero…' : 'Pedir la cuenta al mesero'}</span>
              </button>
              <p className="px-2 text-xs text-text-secondary text-center leading-snug">En este restaurante la cuenta se paga con el mesero.</p>
            </>
          ) : confirmedItems.length > 0 && (isCurrentUserHost ? (
            <button onClick={() => {
              setKeepOrderingIntent(false);
              if (pendingItems.length > 0) setShowUnsentProductsModal(true);
              else proceedToPay();
            }} className="w-full h-14 rounded-2xl font-black flex items-center justify-center gap-2 transition-all bg-primary hover:bg-primary-dark active:scale-[0.98] text-black shadow-xl shadow-primary/20">
              <span className="material-symbols-outlined font-black">payments</span>
              <span>Dividir y pagar cuenta</span>
            </button>
          ) : (
            <p className="w-full py-3 px-4 text-center text-sm text-white/70">
              Pedile a <span className="font-bold text-white">{hostDisplayName}</span> que avance con el proceso de pago de la cuenta.
            </p>
          ))}
        </div>
      </div>

      {/* Botón flotante para solicitar al mesero - arriba del footer, separado */}
      {waiter ? (
        <WaiterTabButton waiter={waiter} onClick={() => setIsWaiterModalOpen(true)} />
      ) : null}

      {/* Modal: confirmar quitar producto del pedido (solo batches ENVIADO) */}
      {itemToRemoveFromBatch && (
        <div className="fixed inset-0 z-[120] flex flex-col items-center justify-center animate-fade-in">
          <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setItemToRemoveFromBatch(null)} />
          <div className="relative z-10 bg-surface-dark rounded-3xl p-8 mx-4 max-w-sm w-full border border-white/10 shadow-2xl flex flex-col gap-6">
            <h3 className="text-xl font-black text-white">¿Estás seguro de quitar el producto del pedido?</h3>
            <div className="flex flex-col gap-3">
              <button
                onClick={async () => {
                  if (onRemoveItemFromBatch && itemToRemoveFromBatch) {
                    await onRemoveItemFromBatch(itemToRemoveFromBatch.id);
                    setItemToRemoveFromBatch(null);
                  }
                }}
                className="w-full h-14 bg-red-500/20 text-red-400 border border-red-500/40 rounded-2xl font-black active:scale-[0.98] transition-all"
              >
                Sí, quitar
              </button>
              <button
                onClick={() => setItemToRemoveFromBatch(null)}
                className="w-full h-14 bg-white/5 border border-white/10 text-white rounded-2xl font-bold active:scale-[0.98] transition-all"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: productos sin enviar al hacer clic en Dividir y pagar */}
      {showUnsentProductsModal && (
        <div className="fixed inset-0 z-[120] flex flex-col items-center justify-center animate-fade-in">
          <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setShowUnsentProductsModal(false)} />
          <div className="relative z-10 bg-surface-dark rounded-3xl p-8 mx-4 max-w-sm w-full border border-white/10 shadow-2xl flex flex-col gap-6">
            <h3 className="text-xl font-black text-white">Tenés productos sin enviar</h3>
            <p className="text-text-secondary text-sm leading-relaxed">
              Hay {pendingItems.reduce((n, i) => n + i.quantity, 0)} {pendingItems.reduce((n, i) => n + i.quantity, 0) === 1 ? 'producto' : 'productos'} sin enviar
              {' '}(<span className="price-amount">${formatPrice(pendingTotal)}</span>). ¿Cómo querés seguir?
            </p>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <button
                  disabled={discardingUnsent}
                  onClick={() => {
                    try { sessionStorage.setItem('splitme_keep_ordering', '1'); } catch (e) {}
                    setKeepOrderingIntent(true);
                    setShowUnsentProductsModal(false);
                    // Ya eligió pagar y seguir: se paga todo lo enviado (aunque no haya llegado) sin preguntar de nuevo
                    onPay?.('all');
                  }}
                  className="w-full min-h-14 px-4 py-3 bg-primary text-black rounded-2xl font-black text-base shadow-xl shadow-primary/20 active:scale-[0.98] transition-all disabled:opacity-60"
                >
                  Pagar esta parte y seguir pidiendo
                </button>
                <p className="px-1 text-xs text-text-secondary leading-snug">
                  Pagás todo lo que ya enviaste a cocina. Tus productos sin enviar se conservan: podés enviarlos después y pagarlos al final. Del total se va restando lo pagado y sumando lo que pidas.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  disabled={discardingUnsent}
                  onClick={async () => {
                    if (discardingUnsent) return;
                    setDiscardingUnsent(true);
                    try {
                      const ok = onDiscardUnsent ? await onDiscardUnsent(pendingItems.map(i => i.id)) : false;
                      if (ok) {
                        try { sessionStorage.removeItem('splitme_keep_ordering'); } catch (e) {}
                        setShowUnsentProductsModal(false);
                        onPay?.('all');
                      }
                    } finally {
                      setDiscardingUnsent(false);
                    }
                  }}
                  className="w-full min-h-14 px-4 py-3 bg-red-500/15 text-red-300 border border-red-500/40 rounded-2xl font-black text-base active:scale-[0.98] transition-all disabled:opacity-60"
                >
                  {discardingUnsent ? 'Quitando productos…' : 'Pagar y cerramos la mesa'}
                </button>
                <p className="px-1 text-xs text-red-300/80 leading-snug">
                  Los productos sin enviar se van a borrar y se ignoran: no se piden ni se cobran. No se puede deshacer.
                </p>
              </div>
              <button
                disabled={discardingUnsent}
                onClick={() => setShowUnsentProductsModal(false)}
                className="w-full h-14 bg-white/5 border border-white/10 text-white rounded-2xl font-bold active:scale-[0.98] transition-all disabled:opacity-60"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: hay platos enviados que todavía no fueron servidos */}
      {showUnservedModal && (
        <div className="fixed inset-0 z-[120] flex flex-col items-center justify-center animate-fade-in">
          <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setShowUnservedModal(false)} />
          <div className="relative z-10 bg-surface-dark rounded-3xl p-8 mx-4 max-w-sm w-full border border-white/10 shadow-2xl flex flex-col gap-6">
            <h3 className="text-xl font-black text-white">Hay platos que todavía no recibiste</h3>
            <p className="text-text-secondary text-sm leading-relaxed">
              Hay {unservedItems.reduce((n, i) => n + i.quantity, 0)} {unservedItems.reduce((n, i) => n + i.quantity, 0) === 1 ? 'producto' : 'productos'} enviados que todavía no llegaron a la mesa. ¿Cómo querés seguir?
            </p>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <button
                  disabled={servedRemaining <= 0.01}
                  onClick={() => {
                    try { sessionStorage.setItem('splitme_keep_ordering', '1'); } catch (e) {}
                    setShowUnservedModal(false);
                    onPay?.('served');
                  }}
                  className="w-full min-h-14 px-4 py-3 bg-primary text-black rounded-2xl font-black text-base shadow-xl shadow-primary/20 active:scale-[0.98] transition-all disabled:opacity-40 disabled:active:scale-100"
                >
                  Pagar solo lo servido y seguir esperando
                </button>
                <p className="px-1 text-xs text-text-secondary leading-snug">
                  {servedRemaining > 0.01
                    ? <>Pagás lo que ya recibiste y todavía no pagaste (<span className="price-amount">${formatPrice(servedRemaining)}</span>). Lo que todavía no llegó queda pendiente y lo pagás al final.</>
                    : 'Ya pagaste todo lo servido. No hay nada para pagar ahora.'}
                </p>
              </div>
              {keepOrderingIntent ? (
                <div className="flex flex-col gap-2">
                  <button
                    disabled={allRemaining <= 0.01}
                    onClick={() => {
                      try { sessionStorage.setItem('splitme_keep_ordering', '1'); } catch (e) {}
                      setShowUnservedModal(false);
                      onPay?.('all');
                    }}
                    className="w-full min-h-14 px-4 py-3 bg-primary/10 text-primary border border-primary/40 rounded-2xl font-black text-base active:scale-[0.98] transition-all disabled:opacity-40 disabled:active:scale-100"
                  >
                    Pagar todo lo encargado y seguir pidiendo
                  </button>
                  <p className="px-1 text-xs text-text-secondary leading-snug">
                    Pagás ahora todo lo encargado (<span className="price-amount">${formatPrice(allRemaining)}</span>), incluso lo que todavía no llegó, y la mesa sigue abierta para pedir más.
                  </p>
                </div>
              ) : (
              <div className="flex flex-col gap-2">
                <button
                  onClick={() => {
                    try { sessionStorage.removeItem('splitme_keep_ordering'); } catch (e) {}
                    setShowUnservedModal(false);
                    onPay?.('all');
                  }}
                  className="w-full min-h-14 px-4 py-3 bg-red-500/15 text-red-300 border border-red-500/40 rounded-2xl font-black text-base active:scale-[0.98] transition-all"
                >
                  Pagar todo y cerramos la mesa
                </button>
                <p className="px-1 text-xs text-red-300/80 leading-snug">
                  Pagás todo lo encargado que falta (<span className="price-amount">${formatPrice(allRemaining)}</span>), incluso lo que todavía no llegó a la mesa.
                </p>
              </div>
              )}
              <button
                onClick={() => setShowUnservedModal(false)}
                className="w-full h-14 bg-white/5 border border-white/10 text-white rounded-2xl font-bold active:scale-[0.98] transition-all"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de solicitud al mesero */}
      <WaiterRequestModal
        isOpen={isWaiterModalOpen}
        onClose={() => setIsWaiterModalOpen(false)}
        waiter={waiter}
        tableNumber={tableNumber}
        orderId={activeOrderId}
      />
    </div>
  );
};

export default OrderSummaryView;