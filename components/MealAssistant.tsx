import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MenuItem } from '../types';
import { supabase } from '../lib/supabase';
import { formatPrice } from '../lib/currency';
import BottomSheet from './BottomSheet';

type Rol = 'entrada' | 'principal' | 'bebida' | 'postre';
const ROL_LABEL: Record<Rol, string> = { entrada: 'Entrada', principal: 'Plato principal', bebida: 'Bebida', postre: 'Postre' };
const ROL_ORDEN: Rol[] = ['entrada', 'principal', 'bebida', 'postre'];

type Propuesta = { rol: Rol; item: MenuItem; motivo: string; quitar: string[]; agregar: string[] };
type Mensaje = { id: number; role: 'user' | 'assistant'; text: string; propuesta?: Propuesta[]; sugerencias?: string[]; error?: boolean };
export type PlatoAsistente = { item: MenuItem; extras: string[]; removed: string[] };

const SUGERENCIAS = [
  'Primero te cuento mis restricciones',
  'Estoy en una dieta',
  'Estoy para carne',
  'Algo liviano',
  'Quiero algo vegetariano',
  'Tengo mucha hambre',
  'Sin gluten',
  'Algo rápido',
];

const SALUDO = '¿Qué te gustaría comer hoy?';

interface Props {
  open: boolean;
  onClose: () => void;
  restaurantName?: string;
  /** Local (branch) del comensal: sirve para saber a qué cadena se le descuenta el crédito de IA. */
  branchId?: string;
  menuItems: MenuItem[];
  categories: any[];
  getItemImageUrl: (imageUrl?: string | null) => string;
  /** Agrega platos simples al pedido de quien está seleccionado. */
  onAddItems: (items: PlatoAsistente[]) => Promise<void>;
  /** True si el plato ya está en el pedido de quien está seleccionado. */
  isInCart: (item: MenuItem) => boolean;
  /** Abre el detalle del plato (para los que requieren elegir opciones). */
  onOpenItem: (item: MenuItem) => void;
}

const tieneVariantes = (i: MenuItem) => (i.variant_groups?.length || 0) > 0;

const MealAssistant: React.FC<Props> = ({ open, onClose, restaurantName, branchId, menuItems, categories, getItemImageUrl, onAddItems, isInCart, onOpenItem }) => {
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState('');
  const [pensando, setPensando] = useState(false);
  const [agregando, setAgregando] = useState(false);
  const [cambiando, setCambiando] = useState<{ msgId: number; rol: Rol } | null>(null);
  const finRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const idRef = useRef(0);

  // Carta compacta que se envía al asistente: solo platos disponibles, con su categoría.
  const carta = useMemo(() => {
    const porId = new Map<string, any>((categories || []).map((c: any) => [c.id, c]));
    const ruta = (i: MenuItem) => {
      const sub = i.subcategory_id ? porId.get(i.subcategory_id) : null;
      const cat = porId.get(i.category_id) || (sub?.parent_id ? porId.get(sub.parent_id) : null);
      return [cat?.name, sub && sub.id !== cat?.id ? sub.name : null].filter(Boolean).join(' > ') || 'Otros';
    };
    return menuItems
      .filter(i => i.availability !== false && (i.stock_quantity === null || i.stock_quantity === undefined || i.stock_quantity > 0))
      .map(i => ({ item: i, payload: { id: i.id, nombre: i.name, descripcion: i.description || '', categoria: ruta(i), tags: i.dietary_tags || [], calorias: i.calories ?? null, proteina: i.protein_g ?? null, carbos: i.carbs_g ?? null, grasas: i.total_fat_g ?? null, quitables: i.customer_customization?.ingredientsToRemove || [], agregables: i.customer_customization?.ingredientsToAdd || [] } }));
  }, [menuItems, categories]);

  const porId = useMemo(() => new Map(carta.map(c => [c.item.id, c.item])), [carta]);

  useEffect(() => { finRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [mensajes, pensando]);
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  if (!open) return null;

  const resumenParaIA = (m: Mensaje) => {
    if (!m.propuesta?.length) return m.text;
    const lista = m.propuesta.map(p => `${ROL_LABEL[p.rol].toLowerCase()}: ${p.item.name}${p.quitar.length ? ` (sin ${p.quitar.join(', ')})` : ''}${p.agregar.length ? ` (con ${p.agregar.join(', ')})` : ''}`).join('; ');
    return `${m.text}\n(Propuesta actual — ${lista})`;
  };

  const enviar = async (contenido: string) => {
    const t = contenido.trim();
    if (!t || pensando) return;
    const usuario: Mensaje = { id: ++idRef.current, role: 'user', text: t };
    const historial = [...mensajes.filter(m => !m.error), usuario];
    setMensajes(prev => [...prev, usuario]);
    setTexto('');
    setPensando(true);
    try {
      const { data, error } = await supabase.functions.invoke('meal-assistant', {
        body: {
          restaurante: restaurantName || '',
          branchId,
          menu: carta.map(c => c.payload),
          mensajes: historial.map(m => ({ role: m.role, content: m.role === 'assistant' ? resumenParaIA(m) : m.text })),
        },
      });
      if (error || !data?.mensaje) {
        let msg = 'No pude responder ahora. Intenta de nuevo.';
        try { const j = await (error as any)?.context?.json?.(); if (j?.mensaje) msg = j.mensaje; } catch { /* sin detalle */ }
        setMensajes(prev => [...prev, { id: ++idRef.current, role: 'assistant', text: msg, error: true }]);
      } else {
        const propuesta: Propuesta[] = (data.propuesta || [])
          .map((p: any) => ({ rol: p.rol as Rol, item: porId.get(p.id) as MenuItem, motivo: p.motivo || '', quitar: p.quitar || [], agregar: p.agregar || [] }))
          .filter((p: Propuesta) => p.item && ROL_ORDEN.includes(p.rol))
          .sort((a: Propuesta, b: Propuesta) => ROL_ORDEN.indexOf(a.rol) - ROL_ORDEN.indexOf(b.rol));
        setMensajes(prev => [...prev, { id: ++idRef.current, role: 'assistant', text: data.mensaje, propuesta, sugerencias: propuesta.length ? [] : (data.sugerencias || []) }]);
      }
    } catch {
      setMensajes(prev => [...prev, { id: ++idRef.current, role: 'assistant', text: 'No pude responder ahora. Intenta de nuevo.', error: true }]);
    } finally {
      setPensando(false);
    }
  };

  const agregarTodo = async (propuesta: Propuesta[]) => {
    const simples = propuesta.filter(p => !tieneVariantes(p.item) && !isInCart(p.item)).map(p => ({ item: p.item, extras: p.agregar, removed: p.quitar }));
    if (simples.length === 0) return;
    setAgregando(true);
    try { await onAddItems(simples); } finally { setAgregando(false); }
  };

  const agregarUno = async (p: Propuesta) => {
    setAgregando(true);
    try { await onAddItems([{ item: p.item, extras: p.agregar, removed: p.quitar }]); } finally { setAgregando(false); }
  };

  const ALCOHOL = /cerveza|vino|whisk|vodka|\bgin\b|\bron\b|trago|cocktail|coctel|cóctel|licor|champ|espumante|aperol|fernet|tequila|pisco|sangr|malbec|alcohol/i;
  const esAlcohol = (i: MenuItem) => { const t = `${i.name} ${(i.dietary_tags || []).join(' ')}`; return ALCOHOL.test(t) && !/sin alcohol/i.test(t); };

  // Alternativas del mismo rubro: platos de la misma categoría (o subcategoría), sin repetir los de la propuesta.
  const alternativas = (actual: Propuesta, propuesta: Propuesta[]) => {
    const enPropuesta = new Set(propuesta.map(p => p.item.id));
    const base = carta.map(c => c.item).filter(i => i.id !== actual.item.id && !enPropuesta.has(i.id));
    let lista = base.filter(i => i.category_id === actual.item.category_id && (actual.item.subcategory_id ? i.subcategory_id === actual.item.subcategory_id : true));
    if (lista.length < 3) lista = base.filter(i => i.category_id === actual.item.category_id);
    if (actual.rol === 'bebida' && !esAlcohol(actual.item)) lista = lista.filter(i => !esAlcohol(i));
    const precio = Number(actual.item.price || 0);
    return lista.sort((a, b) => Math.abs(Number(a.price || 0) - precio) - Math.abs(Number(b.price || 0) - precio)).slice(0, 12);
  };

  const reemplazar = (msgId: number, rol: Rol, item: MenuItem) => {
    setMensajes(prev => prev.map(m => m.id !== msgId || !m.propuesta ? m : { ...m, propuesta: m.propuesta.map(p => p.rol === rol ? { rol, item, motivo: 'Elegido por ti.', quitar: [], agregar: [] } : p) }));
    setCambiando(null);
  };

  // Datos del panel «Elige otra opción»; null cuando está cerrado
  const cambio = (() => {
    if (!cambiando) return null;
    const msg = mensajes.find(m => m.id === cambiando.msgId);
    const actual = msg?.propuesta?.find(p => p.rol === cambiando.rol);
    if (!msg?.propuesta || !actual) return null;
    return { msgId: msg.id, rol: cambiando.rol, opciones: alternativas(actual, msg.propuesta) };
  })();

  const ultimaPropuestaId = [...mensajes].reverse().find(m => m.propuesta?.length)?.id;

  return (
    <div className="fixed inset-0 z-[150] max-w-md mx-auto bg-background-dark flex flex-col animate-fade-in" role="dialog" aria-modal="true" aria-label="Asistente de comidas">
      <header className="flex items-center gap-3 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3 border-b border-white/5">
        <button onClick={onClose} aria-label="Cerrar asistente" className="size-10 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-white active:scale-95 transition-all">
          <span className="material-symbols-outlined text-[20px]">close</span>
        </button>
        <div className="flex-1 min-w-0">
          <p className="text-white font-bold text-[15px] leading-tight flex items-center gap-1.5">
            <span className="material-symbols-outlined text-primary text-[18px]" aria-hidden="true">auto_awesome</span>
            Asistente de comidas
          </p>
          <p className="text-[11px] text-white/45 truncate">{restaurantName || 'Te ayudo a armar tu comida'}</p>
        </div>
        {mensajes.length > 0 && (
          <button onClick={() => { setMensajes([]); setTexto(''); }} className="text-[12px] font-semibold text-white/55 px-3 h-9 rounded-full bg-white/5 border border-white/10 active:scale-95">
            Reiniciar
          </button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-4">
        {mensajes.length === 0 ? (
          <div className="pt-10 text-center">
            <div className="size-14 rounded-2xl bg-primary/15 flex items-center justify-center mx-auto mb-5">
              <span className="material-symbols-outlined text-primary text-[28px]" aria-hidden="true">auto_awesome</span>
            </div>
            <h2 className="text-white font-black text-[22px] leading-tight mb-2">{SALUDO}</h2>
            <p className="text-text-secondary text-[13px] max-w-[280px] mx-auto">
              Cuéntame qué se te antoja y te armo una comida completa con los platos de la carta.
            </p>
          </div>
        ) : (
          mensajes.map(m => (
            <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex flex-col items-start gap-3'}>
              <div className={m.role === 'user'
                ? 'max-w-[85%] rounded-2xl rounded-br-md bg-primary text-black px-4 py-2.5 text-[14px] font-medium'
                : `max-w-[92%] text-[14px] leading-relaxed ${m.error ? 'text-red-300' : 'text-white/90'}`}>
                {m.text}
              </div>

              {m.propuesta && m.propuesta.length > 0 && (
                <div className="w-full rounded-3xl bg-surface-dark border border-white/10 overflow-hidden">
                  <ul>
                    {m.propuesta.map((p, idx) => {
                      const enPedido = isInCart(p.item);
                      const actual = m.id === ultimaPropuestaId;
                      return (
                        <li key={p.rol} className={`flex gap-3 p-3.5 ${idx > 0 ? 'border-t border-white/5' : ''}`}>
                          <button type="button" onClick={() => onOpenItem(p.item)} aria-label={`Ver ${p.item.name}`} className="size-16 rounded-2xl overflow-hidden bg-white/5 shrink-0">
                            {getItemImageUrl(p.item.image_url) && <img src={getItemImageUrl(p.item.image_url)} alt="" className="w-full h-full object-cover" />}
                          </button>
                          <div className="flex-1 min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-primary">{ROL_LABEL[p.rol]}</p>
                            <p className="text-white font-semibold text-[14px] leading-tight truncate">{p.item.name}</p>
                            {p.motivo && <p className="text-white/55 text-[12px] leading-snug mt-0.5">{p.motivo}</p>}
                            {(p.quitar.length > 0 || p.agregar.length > 0) && (
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {p.quitar.map(q => <span key={`q-${q}`} className="px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 text-[11px] font-semibold">Sin {q}</span>)}
                                {p.agregar.map(a => <span key={`a-${a}`} className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[11px] font-semibold">Con {a}</span>)}
                              </div>
                            )}
                            <div className="flex items-center justify-between mt-1.5">
                              <span className="text-white/90 text-[13px] font-bold">{formatPrice(p.item.price)}</span>
                              <span className="flex items-center gap-3">
                                {!tieneVariantes(p.item) && !enPedido && !pensando && (
                                  <button type="button" disabled={agregando} onClick={() => agregarUno(p)} className="h-7 px-3 rounded-full bg-primary/15 border border-primary/30 text-primary text-[12px] font-bold disabled:opacity-50 active:scale-95">Agregar</button>
                                )}
                                {tieneVariantes(p.item) && !enPedido && (
                                  <button type="button" onClick={() => onOpenItem(p.item)} className="text-[12px] font-bold text-primary">Elegir opciones</button>
                                )}
                                {enPedido && <span className="text-[12px] font-bold text-green-400 flex items-center gap-1"><span className="material-symbols-outlined text-[14px]">check</span>En tu pedido</span>}
                                {actual && !enPedido && !pensando && (
                                  <button type="button" onClick={() => setCambiando({ msgId: m.id, rol: p.rol })} className="text-[12px] font-semibold text-white/60 underline underline-offset-2">Cambiar</button>
                                )}
                              </span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="border-t border-white/10 p-3.5 bg-white/[0.03]">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-white/60 text-[12px]">Total de la comida</span>
                      <span className="text-white font-black text-[16px]">{formatPrice(m.propuesta.reduce((s, p) => s + Number(p.item.price || 0), 0))}</span>
                    </div>
                    {(() => {
                      const pendientes = m.propuesta.filter(p => !tieneVariantes(p.item) && !isInCart(p.item));
                      const todoEnPedido = m.propuesta.every(p => isInCart(p.item));
                      if (todoEnPedido) {
                        return <button type="button" onClick={onClose} className="w-full h-12 rounded-2xl bg-primary text-black font-black text-[14px] active:scale-[0.98] transition-all">Ver mi pedido</button>;
                      }
                      if (m.id !== ultimaPropuestaId) return null;
                      return (
                        <div className="flex gap-2.5">
                          <button type="button" onClick={() => inputRef.current?.focus()} className="flex-1 h-12 rounded-2xl bg-white/5 border border-white/10 text-white font-bold text-[13px] active:scale-[0.98]">Cambiar algo</button>
                          <button type="button" disabled={agregando || pendientes.length === 0} onClick={() => agregarTodo(m.propuesta!)} className="flex-[1.4] h-12 rounded-2xl bg-primary text-black font-black text-[13px] disabled:opacity-50 active:scale-[0.98] transition-all">
                            {agregando ? 'Agregando…' : pendientes.length === 0 ? 'Elige las opciones' : 'Agregar toda la comida'}
                          </button>
                        </div>
                      );
                    })()}
                    <p className="text-[11px] text-white/35 mt-2.5 leading-snug">Son solo sugerencias: no se agrega nada a tu pedido hasta que lo elijas. Si tienes alergias, confirma los ingredientes con tu mesero.</p>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
        {pensando && (
          <div className="flex items-center gap-1.5 text-white/50 text-[13px]" role="status" aria-live="polite">
            <span className="size-1.5 rounded-full bg-primary animate-pulse" /><span className="size-1.5 rounded-full bg-primary animate-pulse [animation-delay:150ms]" /><span className="size-1.5 rounded-full bg-primary animate-pulse [animation-delay:300ms]" />
            <span className="ml-1">Armando tu comida…</span>
          </div>
        )}
        <div ref={finRef} />
      </div>

      <div className="px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] border-t border-white/5 bg-background-dark">
        {(() => {
          const ultimo = mensajes[mensajes.length - 1];
          const chips = mensajes.length === 0 ? SUGERENCIAS : (!pensando && ultimo?.role === 'assistant' && !ultimo.propuesta?.length ? ultimo.sugerencias || [] : []);
          if (chips.length === 0) return null;
          return (
            <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 pb-3">
              {chips.map(c => (
                <button key={c} type="button" onClick={() => enviar(c)} className="shrink-0 h-9 px-3.5 rounded-full bg-white/5 border border-white/10 text-white/85 text-[12px] font-medium active:scale-95 transition-all whitespace-nowrap">{c}</button>
              ))}
            </div>
          );
        })()}
        <form onSubmit={e => { e.preventDefault(); enviar(texto); }} className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={texto}
            onChange={e => setTexto(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(texto); } }}
            rows={1}
            maxLength={500}
            placeholder="Escribe lo que se te antoja…"
            aria-label="Escribe lo que quieres comer"
            className="flex-1 resize-none max-h-28 rounded-2xl bg-white/5 border border-white/10 px-4 py-3 text-[14px] text-white placeholder:text-white/35 focus:outline-none focus:border-primary/60"
          />
          <button type="submit" disabled={!texto.trim() || pensando} aria-label="Enviar" className="size-12 rounded-full bg-primary text-black flex items-center justify-center shrink-0 disabled:opacity-40 active:scale-95 transition-all">
            <span className="material-symbols-outlined text-[22px]">arrow_upward</span>
          </button>
        </form>
      </div>
      <BottomSheet
        open={!!cambio}
        onClose={() => setCambiando(null)}
        label={cambio ? `Elegir otra opción de ${ROL_LABEL[cambio.rol].toLowerCase()}` : ''}
        className="absolute z-10"
        overlayClassName="bg-black/60"
        panelClassName="bg-surface-dark rounded-t-3xl border-t border-white/10 max-h-[80%] flex flex-col"
        header={cambio && (
          <div className="flex items-center justify-between px-4 pt-3 pb-2">
            <p className="text-white font-bold text-[15px]">Elige otra opción · {ROL_LABEL[cambio.rol]}</p>
            <button type="button" onClick={() => setCambiando(null)} aria-label="Cerrar" className="size-8 rounded-full bg-white/5 flex items-center justify-center text-white"><span className="material-symbols-outlined text-[18px]">close</span></button>
          </div>
        )}
      >
        {cambio && (
          <>
            <ul className="overflow-y-auto px-4 pb-3">
              {cambio.opciones.length === 0 && <li className="text-white/50 text-[13px] py-4">No hay otras opciones de este tipo en la carta.</li>}
              {cambio.opciones.map(i => (
                <li key={i.id} className="border-t border-white/5 first:border-t-0">
                  <button type="button" onClick={() => reemplazar(cambio.msgId, cambio.rol, i)} className="w-full flex gap-3 py-3 text-left active:opacity-70">
                    <span className="size-14 rounded-xl overflow-hidden bg-white/5 shrink-0">
                      {getItemImageUrl(i.image_url) && <img src={getItemImageUrl(i.image_url)} alt="" className="w-full h-full object-cover" />}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-white font-semibold text-[14px] leading-tight">{i.name}</span>
                      {i.description && <span className="block text-white/50 text-[12px] leading-snug mt-0.5 line-clamp-2">{i.description}</span>}
                      <span className="flex items-center gap-2 mt-1">
                        <span className="text-white/90 text-[13px] font-bold">{formatPrice(i.price)}</span>
                        {(i.dietary_tags || []).slice(0, 3).map(t => <span key={t} className="px-1.5 py-0.5 rounded-full bg-white/5 text-white/55 text-[10px] font-semibold">{t}</span>)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] border-t border-white/5">
              <button type="button" onClick={() => { setCambiando(null); inputRef.current?.focus(); }} className="w-full h-11 rounded-2xl bg-white/5 border border-white/10 text-white/80 font-semibold text-[13px] active:scale-[0.98]">Pedirle otra idea al asistente</button>
              <p className="text-[11px] text-white/35 mt-2 leading-snug">Las opciones de esta lista no consideran tus restricciones: si tienes alergias, confirma los ingredientes con tu mesero.</p>
            </div>
          </>
        )}
      </BottomSheet>
    </div>
  );
};

export default MealAssistant;
