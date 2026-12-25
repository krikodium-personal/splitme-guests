import React from 'react';

/** Check de éxito: el círculo entra una sola vez y el trazo se dibuja. El tamaño y los colores del círculo van en className. */
const SuccessCheck: React.FC<{ className?: string; iconSize: number }> = ({ className = '', iconSize }) => (
  <div className={`t-success-check ${className}`} data-state="in" aria-hidden="true">
    <div className="size-full flex items-center justify-center">
      <svg width={iconSize} height={iconSize} viewBox="0 0 48 48" fill="none">
        {/* Largo del trazo: 36,8 → stroke-dasharray 38 en index.html */}
        <path d="M12 25 L21 34 L37 16" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  </div>
);

export default SuccessCheck;
