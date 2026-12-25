import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Debe coincidir con la salida de .t-sheet en index.html (250 ms), más un margen antes de desmontar. */
const CLOSE_MS = 280;
/** Parte de la altura del panel que hay que arrastrar para cerrarlo. */
const DISMISS_RATIO = 0.3;
/** Un gesto rápido hacia abajo también cierra (px por ms), siempre que haya recorrido un mínimo. */
const FLICK_SPEED = 0.6;
const FLICK_MIN_PX = 24;

interface Props {
  open: boolean;
  onClose: () => void;
  label: string;
  /** false: no se cierra tocando afuera, arrastrando ni con Escape (el comensal tiene que elegir algo). */
  dismissible?: boolean;
  /** Título u otro contenido fijo de arriba: junto con la barrita, es la zona desde donde se arrastra. */
  header?: React.ReactNode;
  children?: React.ReactNode;
  /** Posición y capa del contenedor, por ejemplo «fixed z-[90]». */
  className: string;
  overlayClassName: string;
  panelClassName: string;
}

/** Panel que sube desde abajo: entra y sale deslizándose y se cierra arrastrándolo. */
const BottomSheet: React.FC<Props> = ({ open, onClose, label, dismissible = true, header, children, className, overlayClassName, panelClassName }) => {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ startY: number; startedAt: number; distance: number } | null>(null);

  // Mientras sale se sigue viendo lo último que mostró, aunque quien lo usa ya haya borrado los datos
  const contentRef = useRef({ label, header, children });
  if (open) contentRef.current = { label, header, children };

  if (open && !mounted) setMounted(true);

  useLayoutEffect(() => {
    if (!mounted) return;
    const panel = panelRef.current;
    if (open) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
      void panel?.offsetHeight; // fija la posición de partida para que la entrada se anime
      setShown(true);
      return;
    }
    dragRef.current = null;
    panel?.classList.remove('is-dragging');
    if (panel) panel.style.translate = '';
    if (panel?.contains(document.activeElement)) returnFocusRef.current?.focus?.({ preventScroll: true });
    setShown(false);
    const timer = window.setTimeout(() => setMounted(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  useEffect(() => {
    // Si algo de adentro ya tomó el foco, se respeta
    if (shown && !panelRef.current?.contains(document.activeElement)) panelRef.current?.focus({ preventScroll: true });
  }, [shown]);

  if (!mounted) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!open || !e.isPrimary || (e.target as HTMLElement).closest('button, a, input, textarea, select')) return;
    dragRef.current = { startY: e.clientY, startedAt: performance.now(), distance: 0 };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* el arrastre funciona igual dentro de la zona */ }
    panelRef.current?.classList.add('is-dragging');
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const panel = panelRef.current;
    if (!drag || !panel) return;
    const delta = e.clientY - drag.startY;
    // Hacia arriba, o si no se puede cerrar, ofrece resistencia
    drag.distance = delta < 0 || !dismissible ? delta * 0.2 : delta;
    panel.style.translate = `0 ${drag.distance}px`;
  };

  const endDrag = (canClose: boolean) => {
    const drag = dragRef.current;
    const panel = panelRef.current;
    if (!drag || !panel) return;
    dragRef.current = null;
    const speed = drag.distance / Math.max(1, performance.now() - drag.startedAt);
    const flick = drag.distance > FLICK_MIN_PX && speed > FLICK_SPEED;
    const close = canClose && dismissible && (drag.distance > panel.offsetHeight * DISMISS_RATIO || flick);
    panel.classList.remove('is-dragging');
    // Al cerrar, la posición se suelta en el efecto de cierre para que salga desde donde quedó el dedo
    if (close) onClose();
    else panel.style.translate = '';
  };

  const content = contentRef.current;
  return (
    <div
      className={`t-sheet inset-0 flex flex-col justify-end ${className}`}
      data-state={shown && open ? 'open' : 'closed'}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open || !dismissible) return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div className={`t-sheet-overlay absolute inset-0 ${overlayClassName}`} onClick={() => { if (open && dismissible) onClose(); }} aria-hidden="true" />
      <div ref={panelRef} className={`t-sheet-panel relative ${panelClassName}`} role="dialog" aria-modal="true" aria-label={content.label} tabIndex={-1}>
        <div
          className="t-sheet-drag"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => endDrag(true)}
          onPointerCancel={() => endDrag(false)}
        >
          <div className="w-10 h-1 rounded-full bg-white/15 mx-auto" />
          {content.header}
        </div>
        {content.children}
      </div>
    </div>
  );
};

export default BottomSheet;
