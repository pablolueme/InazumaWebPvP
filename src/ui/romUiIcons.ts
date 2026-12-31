import type { Element, HissatsuType } from '../core/duelEngine';

export interface ElementUiMeta {
  readonly label: string;
  readonly cssClass: string;
  readonly fileKey: string;
  readonly emoji: string;
}

export const ELEMENT_UI_META: Record<Element, ElementUiMeta> = {
  AIRE: { label: 'Aire', cssClass: 'el--aire', fileKey: 'aire', emoji: '🌪️' },
  BOSQUE: { label: 'Bosque', cssClass: 'el--bosque', fileKey: 'bosque', emoji: '🌿' },
  FUEGO: { label: 'Fuego', cssClass: 'el--fuego', fileKey: 'fuego', emoji: '🔥' },
  MONTANA: { label: 'Montaña', cssClass: 'el--montana', fileKey: 'montana', emoji: '⛰️' },
};

const MOVE_TYPE_UI_META: Record<
  HissatsuType | 'TALENTO',
  { readonly fileKey: string; readonly label: string; readonly short: string }
> = {
  REGATE: { fileKey: 'regate', label: 'Regate', short: 'REG' },
  BLOQUEO: { fileKey: 'bloqueo', label: 'Bloqueo', short: 'BLOQ' },
  TIRO: { fileKey: 'tiro', label: 'Tiro', short: 'TIRO' },
  PARADA: { fileKey: 'parada', label: 'Parada', short: 'PAR' },
  TALENTO: { fileKey: 'talento', label: 'Talento', short: 'TAL' },
};

// IDs exactos con escudo 64x64 extraído de pic2d/team/sp/po_e.pkb (0 peticiones 404 para equipos sin escudo)
const KNOWN_EMBLEM_TEAM_IDS = new Set<number>([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
  31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 47, 48, 49,
]);

function escapeAttr(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function getElementIconUrl(element: Element): string {
  return `/assets/ie2/ui/elem_${ELEMENT_UI_META[element].fileKey}.png`;
}

export function getMoveTypeIconUrl(type: HissatsuType | 'TALENTO'): string {
  return `/assets/ie2/ui/move_${MOVE_TYPE_UI_META[type].fileKey}.png`;
}

export function getTeamEmblemUrl(teamId: number | undefined): string | null {
  if (typeof teamId !== 'number' || !KNOWN_EMBLEM_TEAM_IDS.has(teamId)) {
    return null;
  }
  return `/assets/ie2/ui/emblems/emblem_${teamId}.png`;
}

export function renderElementIconHtml(element: Element, size = 14): string {
  const meta = ELEMENT_UI_META[element];
  const url = getElementIconUrl(element);
  return `<img class="rom-ui-elem-icon" src="${url}" alt="" width="${size}" height="${size}" decoding="async" onerror="this.style.display='none';this.nextElementSibling.style.display='inline';" /><span class="rom-ui-icon-fallback" style="display:none">${meta.emoji}</span>`;
}

export function renderElementPillHtml(element: Element, extraClass = ''): string {
  const meta = ELEMENT_UI_META[element];
  return `<span class="hud-element-pill ${meta.cssClass}${extraClass ? ` ${extraClass}` : ''}">${renderElementIconHtml(element, 14)}<span>${meta.label}</span></span>`;
}

export function renderMoveTypeBadgeHtml(type: HissatsuType | 'TALENTO'): string {
  const meta = MOVE_TYPE_UI_META[type];
  const url = getMoveTypeIconUrl(type);
  return `<span class="rom-ui-move-wrap" title="${meta.label}"><img class="rom-ui-move-badge" src="${url}" alt="${meta.label}" width="24" height="14" decoding="async" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';" /><span class="bench-role-pill rom-ui-move-fallback" style="display:none">${meta.short}</span></span>`;
}

export function renderTeamEmblemHtml(
  teamId: number | undefined,
  teamName = '',
  size = 16,
  extraClass = '',
): string {
  const url = getTeamEmblemUrl(teamId);
  if (!url) {
    return '';
  }
  const safeAlt = escapeAttr(teamName);
  return `<img class="rom-ui-emblem${extraClass ? ` ${extraClass}` : ''}" src="${url}" alt="${safeAlt}" width="${size}" height="${size}" loading="lazy" decoding="async" onerror="this.style.display='none';" />`;
}
