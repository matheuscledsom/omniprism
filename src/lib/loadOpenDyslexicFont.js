/**
 * Carregador sob demanda da fonte OpenDyslexic (OFL-1.1, empacotada localmente sem CDN).
 * Só é importado quando o usuário escolhe "OpenDyslexic" nas opções de tipografia.
 */

let cachedFontFaceCss = null;

export async function loadOpenDyslexicFontCss() {
  if (cachedFontFaceCss) return cachedFontFaceCss;

  const [regularMod, boldMod] = await Promise.all([
    import('@fontsource/opendyslexic/files/opendyslexic-latin-400-normal.woff2?url'),
    import('@fontsource/opendyslexic/files/opendyslexic-latin-700-normal.woff2?url'),
  ]);

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';

  const toAbsolute = (rawUrl) => {
    const url = String(rawUrl || '');
    if (!url || /^data:|^blob:|^https?:/i.test(url)) return url;
    return origin ? new URL(url, origin).href : url;
  };

  const regularUrl = toAbsolute(regularMod.default || regularMod);
  const boldUrl = toAbsolute(boldMod.default || boldMod);

  const css = [
    `@font-face { font-family: 'OpenDyslexic'; font-style: normal; font-weight: 400; font-display: swap; src: url('${regularUrl}') format('woff2'); }`,
    `@font-face { font-family: 'OpenDyslexic'; font-style: normal; font-weight: 700; font-display: swap; src: url('${boldUrl}') format('woff2'); }`,
  ].join('\n');

  if (typeof document !== 'undefined' && !document.getElementById('omniprism-opendyslexic-font')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'omniprism-opendyslexic-font';
    styleEl.textContent = css;
    document.head.appendChild(styleEl);
  }

  cachedFontFaceCss = css;
  return css;
}
