import { useLayoutEffect, useRef, useState } from 'react';

/** Mantiene algo montado mientras se va, para que la salida también se anime. closeMs: duración de la salida más un margen. */
export function usePresence<T extends HTMLElement>(open: boolean, closeMs: number) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const ref = useRef<T>(null);

  if (open && !mounted) setMounted(true);

  useLayoutEffect(() => {
    if (!mounted) return;
    if (open) {
      void ref.current?.offsetHeight; // fija el estado de partida para que la entrada se anime
      setShown(true);
      return;
    }
    setShown(false);
    const timer = window.setTimeout(() => setMounted(false), closeMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted, closeMs]);

  return { mounted, state: shown && open ? 'open' : 'closed', ref } as const;
}
