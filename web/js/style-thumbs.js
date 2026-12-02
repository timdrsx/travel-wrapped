// Compact inline SVG thumbnails (96x56) for the 3 map styles in tiles.js.

const ROUTE_CYAN = 'M10 43 C24 39, 32 25, 48 26 C55 27, 60 22, 66 19';
const ROUTE_GOLD = 'M66 19 C74 13, 81 11, 88 14';

function routeMarkup(id) {
  return `
    <path d="${ROUTE_CYAN}" fill="none" stroke="#36C8FF" stroke-width="4.5" stroke-linecap="round" opacity="0.22" filter="url(#tw-blur-${id})"/>
    <path d="${ROUTE_CYAN}" fill="none" stroke="#36C8FF" stroke-width="2.1" stroke-linecap="round" opacity="0.85"/>
    <path d="${ROUTE_CYAN}" fill="none" stroke="#A6E6FF" stroke-width="0.9" stroke-linecap="round"/>
    <path d="${ROUTE_GOLD}" fill="none" stroke="#FFB938" stroke-width="4.2" stroke-linecap="round" opacity="0.24" filter="url(#tw-blur-${id})"/>
    <path d="${ROUTE_GOLD}" fill="none" stroke="#FFB938" stroke-width="2" stroke-linecap="round" opacity="0.9"/>
    <path d="${ROUTE_GOLD}" fill="none" stroke="#FFE2A3" stroke-width="0.85" stroke-linecap="round"/>
    <circle cx="28" cy="34" r="1.9" fill="#FFFFFF" opacity="0.9"/>
    <circle cx="66" cy="19" r="2.2" fill="#FFFFFF"/>
    <circle cx="88" cy="14" r="3.4" fill="#FFB938" opacity="0.32"/>
    <circle cx="88" cy="14" r="1.8" fill="#FFFFFF"/>
  `;
}

function nightBase(id) {
  return `
    <rect width="96" height="56" rx="6" fill="#0B0F17"/>
    <path d="M0 14 L22 10 L36 18 L46 11 L68 15 L84 6 L96 10 L96 56 L0 56 Z" fill="#131926"/>
    <path d="M0 44 L18 39 L31 46 L52 40 L74 48 L96 42 L96 56 L0 56 Z" fill="#0E1420"/>
    <g stroke="#242E40" stroke-width="0.7" fill="none" opacity="0.85">
      <path d="M-2 22 L38 28 L64 20 L98 25"/>
      <path d="M16 -2 L25 32 L18 58"/>
      <path d="M54 -2 L49 27 L60 58"/>
      <path d="M78 -2 L72 34 L82 58"/>
      <path d="M-2 40 L44 35 L98 44"/>
    </g>
    <rect width="96" height="56" rx="6" fill="rgba(10,42,106,0.14)"/>
    ${routeMarkup(id)}
  `;
}

function labelsOverlay() {
  return `
    <g font-family="system-ui, -apple-system, sans-serif" font-size="6.2" font-weight="600" letter-spacing="0.2">
      <rect x="13" y="21" width="23" height="9.5" rx="3" fill="#0B0F17" fill-opacity="0.78" stroke="#303C52" stroke-width="0.5"/>
      <text x="24.5" y="27.6" text-anchor="middle" fill="#D5DFEE">Paris</text>
      <rect x="46" y="30" width="21" height="9.5" rx="3" fill="#0B0F17" fill-opacity="0.78" stroke="#303C52" stroke-width="0.5"/>
      <text x="56.5" y="36.6" text-anchor="middle" fill="#D5DFEE">Lyon</text>
    </g>
  `;
}

function satBase(id) {
  return `
    <rect width="96" height="56" rx="6" fill="#061220"/>
    <path d="M-2 8 C16 4, 28 16, 44 12 C60 8, 74 2, 98 11 L98 58 L-2 58 Z" fill="#13251E"/>
    <path d="M6 19 C22 14, 34 26, 54 22 C68 19, 80 14, 96 22 L96 48 C78 44, 62 52, 42 46 C26 42, 12 48, 0 42 Z" fill="#1E3424" opacity="0.9"/>
    <path d="M14 26 C26 22, 36 31, 49 29 C58 28, 66 23, 76 28 C70 36, 56 39, 41 37 C28 35, 19 36, 14 26 Z" fill="#2A3F29" opacity="0.82"/>
    <path d="M58 10 C68 8, 82 10, 92 17 C84 22, 71 21, 61 17 Z" fill="#35422B" opacity="0.72"/>
    <path d="M0 44 C18 40, 32 49, 52 46 C70 43, 82 50, 96 46 L96 56 L0 56 Z" fill="#09192B" opacity="0.85"/>
    <rect width="96" height="56" rx="6" fill="rgba(0,24,48,0.18)"/>
    ${routeMarkup(id)}
  `;
}

/**
 * Returns a compact inline SVG string (96x56) representing one of the map styles:
 * 'night' | 'night_labels' | 'sat'.
 */
export function renderStyleThumb(styleId) {
  const id = styleId === 'night_labels' || styleId === 'sat' ? styleId : 'night';
  const body =
    id === 'sat'
      ? satBase(id)
      : id === 'night_labels'
        ? `${nightBase(id)}${labelsOverlay()}`
        : nightBase(id);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="56" viewBox="0 0 96 56" aria-hidden="true"><defs><filter id="tw-blur-${id}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.6"/></filter><clipPath id="tw-clip-${id}"><rect width="96" height="56" rx="6"/></clipPath></defs><g clip-path="url(#tw-clip-${id})">${body}</g></svg>`;
}
