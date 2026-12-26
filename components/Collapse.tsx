import React from 'react';
import { usePresence } from '../lib/usePresence';

const CLOSE_MS = 250; // igual que .t-acc-panel en index.html

interface CollapseProps {
  open: boolean;
  /** Los espacios van acá (por ejemplo pt-5), para que el panel cierre hasta alto cero. */
  className?: string;
  children: React.ReactNode;
}

/** Contenido que se despliega y se pliega en alto. Solo está montado mientras se ve. */
const Collapse: React.FC<CollapseProps> = ({ open, className = '', children }) => {
  const { mounted, state, ref } = usePresence<HTMLDivElement>(open, CLOSE_MS + 50);
  if (!mounted) return null;
  return (
    <div ref={ref} className="t-acc-panel" data-state={state}>
      <div className="t-acc-panel-inner">
        <div className={className}>{children}</div>
      </div>
    </div>
  );
};

export default Collapse;
