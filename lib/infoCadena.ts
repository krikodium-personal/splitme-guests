/**
 * Logo, redes y contacto que ve el comensal: los del local o, si el restaurante eligió
 * «Igual para todos los locales» en su Configuración, los del restaurante.
 */
const CAMPOS = ['logo_url', 'instagram_url', 'tiktok_url', 'facebook_url', 'youtube_url', 'website_url', 'contact_email'] as const;

export const SELECT_LOCAL = `*, chains(info_scope, ${CAMPOS.join(', ')})`;

export const conInfoDeCadena = (local: any): any => {
  if (!local) return local;
  const { chains, ...propio } = local;
  const cadena = Array.isArray(chains) ? chains[0] : chains;
  if (cadena?.info_scope !== 'chain') return propio;
  return { ...propio, ...Object.fromEntries(CAMPOS.map(c => [c, cadena[c] ?? null])) };
};
