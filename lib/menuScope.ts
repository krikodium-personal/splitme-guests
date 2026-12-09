import { supabase } from './supabase';

/**
 * Menú de un local según el modo de su restaurante (cadena):
 *  - per_local: productos propios del local.
 *  - shared / shared_local_prices: productos del restaurante, con ajustes del local
 *    (disponibilidad, stock y —solo en shared_local_prices— precio) en menu_item_locales.
 */
export interface MenuScope {
  restaurantId: string;
  chainId: string | null;
  central: boolean;
  localPrices: boolean;
}

const scopeCache = new Map<string, Promise<MenuScope>>();

export const resolveMenuScope = (restaurantId: string): Promise<MenuScope> => {
  let p = scopeCache.get(restaurantId);
  if (!p) {
    p = (async () => {
      const { data } = await (supabase as any)
        .from('restaurants')
        .select('chain_id, chains(menu_mode)')
        .eq('id', restaurantId)
        .maybeSingle();
      const chain = Array.isArray(data?.chains) ? data.chains[0] : data?.chains;
      const mode = chain?.menu_mode || 'per_local';
      return {
        restaurantId,
        chainId: data?.chain_id ?? null,
        central: !!data?.chain_id && mode !== 'per_local',
        localPrices: mode === 'shared_local_prices',
      } as MenuScope;
    })().catch(err => { scopeCache.delete(restaurantId); throw err; });
    scopeCache.set(restaurantId, p);
  }
  return p;
};

const ownerFilter = (s: MenuScope) =>
  s.central ? `and(chain_id.eq.${s.chainId},restaurant_id.is.null)` : `restaurant_id.eq.${s.restaurantId}`;

export const fetchCategories = async (restaurantId: string) => {
  const s = await resolveMenuScope(restaurantId);
  return (supabase as any).from('categories').select('*').or(ownerFilter(s)).order('sort_order');
};

export const fetchSectionHeaders = async (restaurantId: string) => {
  const s = await resolveMenuScope(restaurantId);
  return (supabase as any).from('menu_section_headers').select('*').or(ownerFilter(s)).order('sort_order');
};

/** Productos del local ya resueltos (precio, disponibilidad y stock del local). */
export const fetchMenuItems = async (restaurantId: string): Promise<{ data: any[]; error: any }> => {
  const s = await resolveMenuScope(restaurantId);
  const db = supabase as any;
  let res = await db.from('menu_items').select('*, variant_groups(*, variant_options(*))').or(ownerFilter(s)).order('sort_order');
  if (res.error) res = await db.from('menu_items').select('*').or(ownerFilter(s)).order('sort_order');
  let items: any[] = res.data || [];
  if (s.central && items.length) {
    const { data: ovs } = await db.from('menu_item_locales').select('*').eq('restaurant_id', restaurantId);
    const byItem = new Map<string, any>((ovs || []).map((o: any) => [o.menu_item_id, o]));
    items = items.map(it => {
      const ov = byItem.get(it.id);
      const avail = ov?.is_available ?? (it.availability ?? it.is_available ?? true);
      return {
        ...it,
        price: s.localPrices && ov?.price != null ? ov.price : it.price,
        availability: avail,
        is_available: avail,
        // El stock es siempre del local
        stock_quantity: ov?.stock_quantity ?? null,
      };
    });
  }
  return { data: items, error: res.error && !items.length ? res.error : null };
};

/** Disponibilidad y stock actuales de un producto en este local (para validar antes de pedir). */
export const fetchItemAvailability = async (restaurantId: string, itemId: string): Promise<{ availability: any; stock_quantity: any } | null> => {
  const s = await resolveMenuScope(restaurantId);
  const db = supabase as any;
  const { data: it } = await db.from('menu_items').select('availability, is_available, stock_quantity').eq('id', itemId).maybeSingle();
  if (!it) return null;
  if (!s.central) return { availability: it.availability, stock_quantity: it.stock_quantity };
  const { data: ov } = await db.from('menu_item_locales').select('is_available, stock_quantity').eq('menu_item_id', itemId).eq('restaurant_id', restaurantId).maybeSingle();
  return { availability: ov?.is_available ?? it.availability, stock_quantity: ov?.stock_quantity ?? null };
};

/** Filtro .or() para contenido propio del local o del restaurante (banners, promociones). */
export const contentOwnerFilter = async (restaurantId: string) => {
  const s = await resolveMenuScope(restaurantId);
  return s.chainId
    ? `restaurant_id.eq.${restaurantId},and(chain_id.eq.${s.chainId},restaurant_id.is.null)`
    : `restaurant_id.eq.${restaurantId}`;
};

/** Contenido del restaurante: sin locales elegidos aplica a todos; propio del local siempre aplica. */
export const appliesHere = (ownerRestaurantId: string | null, localeIds: string[] | undefined, restaurantId: string) =>
  ownerRestaurantId !== null ? ownerRestaurantId === restaurantId : !localeIds || localeIds.length === 0 || localeIds.includes(restaurantId);
