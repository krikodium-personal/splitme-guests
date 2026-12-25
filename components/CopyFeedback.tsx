import React, { useCallback, useEffect, useRef, useState } from 'react';
import { copyText } from '../lib/clipboard';

type CopyState = 'idle' | 'copied' | 'error';

/** Tiempo que queda visible la confirmación antes de volver al estado inicial. */
const REVERT_MS = 1800;

/** Copia y recuerda qué botón (key) mostró el resultado, para confirmar en ese mismo botón. */
export const useCopyFeedback = () => {
  const [result, setResult] = useState<{ key: string; state: CopyState }>({ key: '', state: 'idle' });
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  const copy = useCallback(async (text: string, key = '') => {
    const ok = await copyText(text);
    if (!mounted.current) return;
    window.clearTimeout(timer.current);
    setResult({ key, state: ok ? 'copied' : 'error' });
    // Se conserva la key al volver a idle: el texto se desvanece en su lugar
    timer.current = window.setTimeout(() => setResult({ key, state: 'idle' }), REVERT_MS);
  }, []);

  const stateOf = (key = ''): CopyState => (result.key === key ? result.state : 'idle');
  return { copy, stateOf };
};

/** Último resultado mostrado: el texto se mantiene mientras se desvanece. */
const useLastResult = (state: CopyState) => {
  const last = useRef<CopyState>('copied');
  if (state !== 'idle') last.current = state;
  return last.current;
};

/** Botón de texto «Copiar» que pasa a «Copiado» en el mismo lugar. No se muestra si no hay nada para copiar. */
export const CopyTextButton: React.FC<{ text?: string | null; label: string; className?: string }> = ({ text, label, className = '' }) => {
  const { copy, stateOf } = useCopyFeedback();
  const state = stateOf();
  const last = useLastResult(state);
  if (!text) return null;
  return (
    <span className="relative inline-flex">
      <button type="button" onClick={() => copy(text)} aria-label={`Copiar ${label}`} className={`t-copy t-copy-label ${className}`} data-state={state}>
        <span className="t-copy-icon">Copiar</span>
        <span className="t-copy-check">{last === 'error' ? 'No se copió' : 'Copiado'}</span>
      </button>
      <span className="sr-only" role="status">{state === 'copied' ? 'Copiado' : state === 'error' ? 'No se pudo copiar' : ''}</span>
    </span>
  );
};

/** Ícono de compartir que pasa a un check, con un aviso al costado, cuando el enlace se copió. Va dentro de un botón `relative`. */
export const ShareCopyIcon: React.FC<{ state: CopyState; size: number }> = ({ state, size }) => {
  const last = useLastResult(state);
  return (
    <>
      <span className="t-copy t-copy-label" data-state={state} aria-hidden="true">
        <span className="t-copy-icon material-symbols-outlined" style={{ fontSize: size }}>ios_share</span>
        <span className="t-copy-check material-symbols-outlined" style={{ fontSize: size }}>{last === 'error' ? 'close' : 'check'}</span>
      </span>
      <span className="t-copy-tip" data-state={state === 'idle' ? 'closed' : 'open'} aria-hidden="true">
        {last === 'error' ? 'No se pudo copiar' : 'Enlace copiado'}
      </span>
      <span className="sr-only" role="status">{state === 'copied' ? 'Enlace copiado' : state === 'error' ? 'No se pudo copiar' : ''}</span>
    </>
  );
};
