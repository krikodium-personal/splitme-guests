import React, { useRef } from 'react';
import { usePresence } from '../lib/usePresence';

interface Props {
  open: boolean;
  className: string;
  panelClassName: string;
  children?: React.ReactNode;
}

/** Aviso que baja desde el borde superior y se retira por donde vino (estilos .t-toast en index.html). */
const Toast: React.FC<Props> = ({ open, className, panelClassName, children }) => {
  const { mounted, state, ref } = usePresence<HTMLDivElement>(open, 280);
  // Mientras sale se sigue viendo el mensaje, aunque quien lo usa ya lo haya borrado
  const content = useRef(children);
  if (open) content.current = children;
  if (!mounted) return null;

  return (
    <div className={`fixed inset-x-0 top-6 flex justify-center px-4 pointer-events-none ${className}`}>
      <div ref={ref} className={`t-toast w-full max-w-sm p-4 rounded-2xl shadow-2xl flex ${panelClassName}`} data-state={state} inert={!open} role="status">
        {content.current}
      </div>
    </div>
  );
};

export default Toast;
