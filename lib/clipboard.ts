/** Copia un texto al portapapeles. Devuelve false si el navegador no lo permitió. */
export const copyText = async (text: string): Promise<boolean> => {
  if (!text) return false;
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      console.error('Error al copiar:', err);
    }
  }
  // Respaldo para navegadores sin portapapeles o que rechazaron el permiso
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.left = '-9999px';
  area.style.top = '0';
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand('copy');
  } catch (err) {
    console.error('Error al copiar (respaldo):', err);
    return false;
  } finally {
    document.body.removeChild(area);
  }
};
