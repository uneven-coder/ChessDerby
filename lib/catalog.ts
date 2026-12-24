import { zipSync } from 'fflate';
import { assetKey, dress, encodeShare, openAsset, piecesTable, sealAsset, toConfig, unitFor, SIDES, SLOTS } from './core.js';

export type Side = 'white' | 'black';
export type State = 'hover' | 'drag' | 'attack';

/** A character's sprite clip: an encrypted sheet and its grid. */
export interface Clip { file: string; frames: number; cols: number }

/** The stand drawn under a piece, in cell pixels. */
export interface Plinth { cx: number; ry: number; discs: Array<{ rx: number; y: number; drop: number; tone: number }> }

/** A unit's sprite table. */
export interface UnitFile {
  id: string;
  fps: number;
  cell: [number, number];
  crop: [number, number, number, number];
  plinth: Plinth | null;
  clips: Record<string, any>;
}

/** A unit as listed in the catalog index; `unit` and `thumb` are asset names. */
export interface CatalogUnit {
  id: string;
  name: string;
  outfit?: string;
  outfits?: Array<{ dress: number; name: string }>;
  chara?: number;
  dress?: number;
  unit: string;
  thumb?: string;
  cell: [number, number];
  plinth: Plinth | null;
}

/** The catalog index. */
export interface Catalog { version: string; units: Record<string, CatalogUnit> }

/** Which character stands on each piece. */
export interface Selection { name: string; white: Record<string, string | null>; black: Record<string, string | null> }

/** An outfit of a character, and whether it can be picked. */
export interface OutfitChoice { id: string; name: string; available: boolean; current: boolean }

export const CELL_ASPECT = 1.8;
export const STATES: State[] = ['hover', 'drag', 'attack'];

const TEMPLATE_FILES = ['content.js', 'popup.js', 'popup.html', 'CREDITS.md', 'icons/16.png', 'icons/32.png', 'icons/48.png', 'icons/128.png'];
const decoder = new TextDecoder();
const encoder = new TextEncoder();
const thumbs = new Map<string, Promise<string>>();
const units = new Map<string, Promise<UnitFile>>();
let key: Promise<CryptoKey> | null = null;
let catalog: Promise<Catalog> | null = null;
let sizes: Promise<Record<string, number>> | null = null;

const secret = () => (key ??= assetKey(process.env.NEXT_PUBLIC_ASSET_KEY ?? ''));

async function bytes(url: string, init?: RequestInit, total?: number, report?: (done: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error('Some files could not be loaded. Reload the page and try again.');
  if (!total || !report || !response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const data = new Uint8Array(total);
  for (let read = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return data.subarray(0, read);
    data.set(value, read);
    report((read += value.length) / total);
  }
}

export async function openSprite(name: string, init?: RequestInit, report?: (done: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const total = report ? (await (sizes ??= fetch('/sizes.json').then(response => response.json()).catch(() => ({}))))[name] : undefined;
  return openAsset(await secret(), await bytes(`/sprites/${name}.bin`, init, total, report));
}

const openJson = async (name: string, init?: RequestInit) => JSON.parse(decoder.decode(await openSprite(name, init)));

export function loadCatalog(): Promise<Catalog> {
  catalog ??= openJson('index', { cache: 'no-cache' }).catch(problem => {
    catalog = null;
    throw problem;
  });
  return catalog!;
}

export function loadUnit(asset: string): Promise<UnitFile> {
  if (!units.has(asset)) units.set(asset, openJson(asset).catch(problem => {
    units.delete(asset);
    throw problem;
  }));
  return units.get(asset)!;
}

async function outlined(data: Uint8Array<ArrayBuffer>, { cell, plinth }: CatalogUnit, side: Side, piece?: string): Promise<string> {
  const image = await createImageBitmap(new Blob([data], { type: 'image/webp' }));
  const layout = { cols: 1, rows: 1, width: image.width, height: image.height, cellWidth: cell[0], scale: image.width / cell[0], x: 0, y: 0 };
  const dressed = dress(image, { ...layout, plinth, side, piece }) as OffscreenCanvas;
  image.close();
  const canvas = Object.assign(document.createElement('canvas'), { width: dressed.width, height: dressed.height });
  canvas.getContext('2d')!.drawImage(dressed, 0, 0);
  return canvas.toDataURL();
}

export function thumbUrl(unit: CatalogUnit, piece?: string, side: Side = 'white'): Promise<string> {
  const key = `${unit.thumb}:${side}:${piece}`;
  if (!thumbs.has(key)) thumbs.set(key, openSprite(unit.thumb!).then(data => outlined(data, unit, side, piece)));
  return thumbs.get(key)!;
}

export function characters(list: Catalog): CatalogUnit[] {
  const first = new Map<number, CatalogUnit>();
  for (const unit of Object.values(list.units)) {
    if (unit.chara === undefined) continue;
    const have = first.get(unit.chara);
    if (!have || (unit.dress ?? 0) < (have.dress ?? 0)) first.set(unit.chara, unit);
  }
  return [...first.values()].sort((a, b) => (a.chara ?? 0) - (b.chara ?? 0));
}

export function outfitChoices(list: Catalog, unit: CatalogUnit): OutfitChoice[] {
  const all = unit.outfits ?? [];
  if (all.length < 2) return [];
  return all.map(outfit => {
    const id = `${unit.chara}-${outfit.dress}`;
    return { id, name: outfit.name, available: id in list.units, current: id === unit.id };
  });
}

export const matches = (unit: CatalogUnit, search: string) =>
  search.toLowerCase().split(/\s+/).filter(Boolean).every(word => `${unit.name} ${unit.outfit ?? ''}`.toLowerCase().includes(word));

export async function packFiles(list: Catalog, selection: Selection, progress: (done: number) => void): Promise<Record<string, Uint8Array>> {
  const ids = new Set<string>(SIDES.flatMap(side => SLOTS.map(slot => selection[side as Side][slot]).filter(Boolean).map(id => unitFor(id, side))));
  const found: Record<string, UnitFile & { still?: string }> = {};
  await Promise.all([...ids].map(async id => { if (list.units[id]) found[id] = { ...await loadUnit(list.units[id].unit), still: list.units[id].thumb }; }));
  const { table, files, missing } = piecesTable(selection, found);
  if (missing.length) throw new Error(`Not available yet: ${missing.join(', ')}`);

  const zip: Record<string, Uint8Array> = {};
  const total = TEMPLATE_FILES.length + files.length;
  let done = 0;
  const step = () => progress(++done / total);
  const { version } = JSON.parse(decoder.decode(await bytes('/version.json', { cache: 'no-store' })));
  const manifest = JSON.parse(decoder.decode(await bytes('/template/manifest.json', { cache: 'no-store' })));
  manifest.name = `${selection.name} (ChessDerby)`.slice(0, 45);
  const config = toConfig(selection, { site: window.location.origin, version, share: encodeShare(selection) });

  zip['manifest.json'] = encoder.encode(JSON.stringify(manifest, null, 2) + '\n');
  zip['chessderby-config.json'] = encoder.encode(JSON.stringify(config, null, 2) + '\n');
  zip['assets/index.bin'] = await sealAsset(await secret(), encoder.encode(JSON.stringify(table)));
  await Promise.all(TEMPLATE_FILES.map(async file => {
    zip[file] = await bytes(`/template/${file}`, { cache: 'no-cache' });
    step();
  }));
  const queue = [...files];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      zip[`assets/${file}.bin`] = await bytes(`/sprites/${file}.bin`);
      step();
    }
  }));
  return zip;
}

export const buildPack = async (list: Catalog, selection: Selection, progress: (done: number) => void) =>
  zipSync(await packFiles(list, selection, progress), { level: 0 }) as Uint8Array<ArrayBuffer>;

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Ready-made sets; black copies white unless it says otherwise. */
export const PRESETS: Array<{ id: string; name: string; white: Record<string, string>; black?: Record<string, string> }> = [
  {
    id: 'cratior',
    name: "Cratior's choice",
    white: { king: '1015-101501', queen: '1017-101701', rookA: '1032-103201', rookB: '1025-102501', bishopA: '1065-106501', bishopB: '1030-103001', knightA: '1021-102101', knightB: '1006-100601' },
    black: { king: '1003-100301', queen: '1007-100701' }
  },
  {
    id: 'cinderella-gray',
    name: 'Cinderella Gray',
    white: { king: '1006-100601', queen: '1045-104501', rookA: '1034-103401', rookB: '1021-102101', bishopA: '1027-102701', bishopB: '1022-102201', knightA: '1029-102901', knightB: '1042-104201' }
  },
  {
    id: 'spica',
    name: 'Special Week and friends',
    white: { king: '1001-100101', queen: '1003-100301', rookA: '1002-100201', rookB: '1007-100701', bishopA: '1008-100801', bishopB: '1009-100901', knightA: '1013-101301', knightB: '1011-101101' }
  },
  {
    id: 'after-dark',
    name: 'After dark',
    white: { king: '1025-102501', queen: '1030-103001', rookA: '1036-103601', rookB: '1032-103201', bishopA: '1019-101901', bishopB: '1031-103101', knightA: '1048-104801', knightB: '1046-104601' }
  },
  {
    id: 'emperors',
    name: 'The emperors',
    white: { king: '1017-101701', queen: '1003-100301', rookA: '1013-101301', rookB: '1009-100901', bishopA: '1015-101501', bishopB: '1045-104501', knightA: '1020-102001', knightB: '1012-101201' }
  }
];
