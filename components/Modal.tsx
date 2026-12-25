import React, { useRef } from 'react';
import { usePresence } from '../lib/usePresence';

interface Props {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  className: string;
  panelClassName: string;
  children?: React.ReactNode;
}

/** Ventana centrada: entra creciendo apenas y sale más rápido (estilos .t-modal en index.html). */
const Modal: React.FC<Props> = ({ open, onClose, labelledBy, className, panelClassName, children }) => {
  const { mounted, state, ref } = usePresence<HTMLDivElement>(open, 180);
  // Mientras sale se sigue viendo lo último que mostró
  const content = useRef(children);
  if (open) content.current = children;
  if (!mounted) return null;

  return (
    <div ref={ref} className={`t-modal ${className}`} data-state={state} inert={!open} role="dialog" aria-modal="true" aria-labelledby={labelledBy} onClick={onClose}>
      <div className={`t-modal-panel ${panelClassName}`} onClick={(e) => e.stopPropagation()}>
        {content.current}
      </div>
    </div>
  );
};

export default Modal;
