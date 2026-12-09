import React, { useCallback, useEffect, useRef, useState } from 'react';

const DEFAULT_WAITER_PHOTO = 'https://lh3.googleusercontent.com/aida-public/AB6AXuDyiwOtsINFh8RspVDg_Wx4QKXthNxCS7ZJlDSZvL6ADwFD3WRUpKHGhrscxV9dcR7w7guM4E-iFCNXx-tDgHs1BrbfGjolJoASehM-SEc4Pe6bKEx7zjcF4WAcON7mbdWJCepEdMPkBZ36lB_4tPTsJeNzTNqRNGKgusVb3U_X0WGEAgij6Y48HIunhj_BC8lxMdsB5ublmAltnyYerUKa_NkT8aybLFkaaRkQGQ_irdtS2ZQwrNGNj6b1ZrWY1HRClBeExJL615bG';

export const WAITER_TAB_INTRO_MS = 5800;

// La animación de entrada (la pestaña se expande con el saludo) solo corre la primera vez que se ve en la sesión.
const INTRO_KEY = 'splitme_waiter_tab_intro_done';
let introShownInMemory = false;
const hasIntroPlayed = () => {
  if (introShownInMemory) return true;
  try { return sessionStorage.getItem(INTRO_KEY) === '1'; } catch (e) { return false; }
};
const markIntroPlayed = () => {
  introShownInMemory = true;
  try { sessionStorage.setItem(INTRO_KEY, '1'); } catch (e) { /* sin sessionStorage */ }
};

const TAB_HEIGHT = 56; // h-14
const EDGE_MARGIN = 8;
const POSITION_KEY = 'splitme_waiter_tab_y';
/** Posición original: justo arriba del footer (bottom-[5.5rem], alto 6rem, top-4). */
const defaultY = () => (typeof window === 'undefined' ? 400 : window.innerHeight - 168);
const clampY = (y: number) => Math.min(Math.max(y, EDGE_MARGIN), Math.max(EDGE_MARGIN, window.innerHeight - TAB_HEIGHT - EDGE_MARGIN));

interface WaiterTabButtonProps {
  waiter: { profile_photo_url?: string | null; nickname?: string | null; full_name?: string | null } | null;
  onClick: () => void;
  /** Globo de ayuda (solo la primera vez): se ancla a la pestaña y la sigue si se arrastra. */
  showTip?: boolean;
  onDismissTip?: () => void;
}

const WaiterTabButton: React.FC<WaiterTabButtonProps> = ({ waiter, onClick, showTip = false, onDismissTip }) => {
  const name = waiter?.nickname?.trim() || waiter?.full_name?.trim().split(/\s+/)[0] || '';

  // La pestaña se puede arrastrar para arriba y para abajo para que no tape contenido; se recuerda dónde se dejó.
  const [y, setY] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(POSITION_KEY));
      if (Number.isFinite(saved) && saved > 0) return clampY(saved);
    } catch (e) { /* sin localStorage */ }
    return clampY(defaultY());
  });
  const drag = useRef<{ startPointerY: number; startY: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);
  // Se decide una sola vez al montar: si ya se animó antes en esta sesión, entra sin expandirse
  const [playIntro] = useState(() => !hasIntroPlayed());
  useEffect(() => {
    // Se marca al montar: si cambia de pantalla antes de que termine, no se vuelve a expandir
    if (playIntro) markIntroPlayed();
  }, [playIntro]);

  useEffect(() => {
    const onResize = () => setY(prev => clampY(prev));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    drag.current = { startPointerY: e.clientY, startY: y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, [y]);

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const delta = e.clientY - d.startPointerY;
    if (!d.moved && Math.abs(delta) < 6) return;
    d.moved = true;
    setY(clampY(d.startY + delta));
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    drag.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) { /* ya liberado */ }
    if (d?.moved) {
      // El click del navegador llega justo después del pointerup: se ignora ese solo
      justDragged.current = true;
      setTimeout(() => { justDragged.current = false; }, 0);
      try { localStorage.setItem(POSITION_KEY, String(Math.round(y))); } catch (err) { /* sin localStorage */ }
    }
  }, [y]);

  const handleClick = useCallback(() => {
    // Un arrastre no debe abrir el modal; solo un toque
    if (justDragged.current) return;
    onClick();
  }, [onClick]);

  return (
    // La pestaña sobresale 2rem del borde de la columna para que, al entrar de más, siga tocando el borde
    <div className="fixed inset-y-0 inset-x-0 z-[70] mx-auto w-full max-w-md overflow-hidden pointer-events-none">
      {showTip && (
        <button
          type="button"
          onClick={onDismissTip}
          aria-label="Cerrar sugerencia"
          style={{ top: Math.max(y + TAB_HEIGHT / 2, 72), transform: 'translateY(-50%)' }}
          className="pointer-events-auto absolute right-[5.25rem] max-w-[200px] text-left"
        >
          <div className="relative bg-white rounded-2xl px-4 py-3 shadow-2xl shadow-black/40">
            <p className="text-[13px] font-semibold text-gray-800 leading-snug">
              ¡Tocá la foto de tu mesero para pedirle lo que necesites sin necesidad de llamarlo!
            </p>
            {/* Flecha hacia la foto del mesero, centrada en la altura de la pestaña */}
            <div
              className="absolute -right-2 top-1/2 -translate-y-1/2"
              style={{ width: 0, height: 0, borderTop: '8px solid transparent', borderBottom: '8px solid transparent', borderLeft: '10px solid white' }}
            />
          </div>
        </button>
      )}
      <button
        onClick={handleClick}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{ top: y, touchAction: 'none' }}
        className={`group pointer-events-auto absolute -right-8 h-14 cursor-grab active:cursor-grabbing select-none pr-12 flex items-center rounded-l-full bg-primary shadow-xl shadow-black/40 ${playIntro ? 'motion-safe:animate-waiter-tab-in' : ''}`}
        title="Solicitar al mesero"
      >
        <span className="size-14 shrink-0 rounded-full overflow-hidden border-[3px] border-primary bg-surface-dark transition-transform group-active:scale-95">
          <img
            src={waiter?.profile_photo_url || DEFAULT_WAITER_PHOTO}
            alt={waiter?.nickname || waiter?.full_name || 'Mesero'}
            // La foto no se arrastra sola (el navegador la agarraría en vez de mover la pestaña)
            draggable={false}
            onDragStart={e => e.preventDefault()}
            className="w-full h-full object-cover pointer-events-none select-none [-webkit-user-drag:none] [-webkit-touch-callout:none]"
          />
        </span>
        {/* Indicador de que la pestaña se arrastra en vertical: queda en la franja dorada visible junto al borde */}
        <span
          aria-hidden="true"
          className="material-symbols-outlined pointer-events-none absolute right-8 top-1/2 -translate-y-1/2 text-[18px] leading-none text-black/55"
        >
          unfold_more
        </span>
        <span className={`block overflow-hidden max-w-0 opacity-0 ${playIntro ? 'motion-safe:animate-waiter-tab-text' : ''}`}>
          <span className="block w-[11.5rem] pl-3 pr-2 text-left text-black leading-tight">
            <span className="block text-[13px] font-black truncate">{name ? `Hola, soy ${name}` : 'Hola, soy tu mesero'}</span>
            <span className="block text-[12px] font-semibold text-black/75">pedime lo que necesites</span>
          </span>
        </span>
      </button>
    </div>
  );
};

export default WaiterTabButton;
