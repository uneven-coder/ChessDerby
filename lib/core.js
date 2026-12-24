export const SIDES = ['white', 'black'];
export const SLOTS = ['king', 'queen', 'rookA', 'rookB', 'bishopA', 'bishopB', 'knightA', 'knightB', 'pawn'];
export const STATES = ['hover', 'drag', 'attack'];
export const PAWN = 'pawn';

export const roleOf = slot => slot.replace(/[AB]$/, '');
export const partnerOf = slot => (/[AB]$/.test(slot) ? slot.replace(/[AB]$/, slot.endsWith('A') ? 'B' : 'A') : null);
export const unitFor = (id, side) => (id === PAWN ? `pawn-${side}` : id);

export function emptySelection() {
    const side = () => Object.fromEntries(SLOTS.map(slot => [slot, slot === PAWN ? PAWN : null]));
    return { name: 'My ChessDerby set', white: side(), black: side() };
}

export const setCharacter = (selection, side, slot, id) => ({ ...selection, [side]: { ...selection[side], [slot]: id } });

export const missingPieces = (selection, has) => SIDES.flatMap(side => SLOTS
    .filter(slot => !selection[side][slot] || (selection[side][slot] !== PAWN && !has(selection[side][slot])))
    .map(slot => `${side} ${slot}`));

export const toConfig = (selection, extra = {}) => ({ schema: 4, name: selection.name, ...extra, pieces: { white: { ...selection.white }, black: { ...selection.black } } });

export function fromConfig(config) {
    if (!config?.pieces?.white || !config.pieces.black) throw new Error('This is not a ChessDerby config.');
    const selection = emptySelection();
    selection.name = String(config.name ?? selection.name);
    for (const side of SIDES) for (const slot of SLOTS) selection[side][slot] = config.pieces[side][slot] ?? selection[side][slot];
    return selection;
}

const packId = id => (id === null ? '_' : id === PAWN ? 'p' : id.split('-').map(part => Number(part).toString(36)).join('.'));
const unpackId = text => (text === '_' ? null : text === 'p' ? PAWN : text.split('.').map(part => parseInt(part, 36)).join('-'));

export const encodeShare = selection => `4${SIDES.flatMap(side => SLOTS.map(slot => packId(selection[side][slot]))).join('~')}`;

export function decodeShare(code) {
    const text = String(code).trim();
    const entries = text.slice(1).split('~');
    if (text[0] !== '4' || entries.length !== SIDES.length * SLOTS.length || !entries.every(entry => /^(_|p|[0-9a-z]+\.[0-9a-z]+)$/.test(entry))) {
        throw new Error('This share link is not one this version understands.');
    }
    const selection = emptySelection();
    SIDES.flatMap(side => SLOTS.map(slot => [side, slot])).forEach(([side, slot], index) => { selection[side][slot] = unpackId(entries[index]); });
    return selection;
}

export function piecesTable(pieces, units) {
    const table = { fps: null, animations: {} };
    const files = new Set();
    const missing = new Set();
    const collect = value => {
        if (value?.file) files.add(value.file);
        else if (value && typeof value === 'object') Object.values(value).forEach(collect);
    };
    for (const side of SIDES) {
        for (const slot of SLOTS) {
            if (!pieces[side][slot]) continue;
            const id = unitFor(pieces[side][slot], side);
            const unit = units[id];
            if (!unit) {
                missing.add(id);
                continue;
            }
            table.fps ??= unit.fps;
            const { cell, crop, plinth, clips, still } = unit;
            table.animations[`${side}-${slot}`] = { side, cell, crop, plinth, clips, still };
            if (still) files.add(still);
            collect(clips);
        }
    }
    return { table, files: [...files], missing: [...missing] };
}

const PRIORITY = { attack: 1, hover: 2, drag: 3 };

export function advance(entry, target, now, timing) {
    if (target !== entry.spent) entry.spent = null;
    if (entry.state !== 'idle' && target !== 'idle' && PRIORITY[target] > PRIORITY[entry.state]) {
        return Object.assign(entry, { state: target, phase: 'in', start: now, until: now + timing(target).in });
    }
    const go = (phase, at, length = 0) => Object.assign(entry, { phase, start: at, until: at + length });
    for (let step = 0; step < 5; step++) {
        const at = now - entry.until < 100 ? entry.until : now;
        const time = entry.state === 'idle' ? null : timing(entry.state);
        if (entry.phase === 'in' || entry.phase === 'play' || entry.phase === 'out') {
            if (now < entry.until) return entry;
            if (entry.phase === 'out') {
                entry.state = 'idle';
                entry.phase = null;
            } else if (entry.phase === 'play') {
                entry.spent = entry.state;
                go('out', at, time.out);
            } else if (target !== entry.state) go('out', at, time.out);
            else if (time.end === 'hold') go('hold', at);
            else if (time.end === 'loop') go('loop', at);
            else go('play', at, time.play);
        } else if (entry.state === 'idle') {
            if (target === 'idle' || target === entry.spent) return entry;
            entry.state = target;
            go('in', now, timing(target).in);
        } else if (target !== entry.state) go('out', now, time.out);
        else return entry;
    }
    return entry;
}

export const PAWN_REST = 3;

export function pickFrame(entry, clips, now, frame, offset = 0, variant = 0, rest = 0) {
    const index = (clip, elapsed, loops) => {
        const at = Math.floor(elapsed / frame);
        return loops ? at % clip.frames : Math.min(clip.frames - 1, at);
    };
    if (entry.state === 'idle') {
        const idle = [].concat(clips.idle);
        const clip = idle[variant % idle.length];
        const span = clip.frames * frame;
        const at = (now + offset * (1 + rest)) % (span * (1 + rest));
        return { clip, index: at < span ? index(clip, at, false) : 0 };
    }
    const state = clips[entry.state];
    const elapsed = now - entry.start;
    switch (entry.phase) {
        case 'in': return { clip: state.in, index: index(state.in, elapsed, false) };
        case 'out': return { clip: state.out, index: index(state.out, elapsed, false) };
        case 'hold': return { clip: state.in, index: state.in.frames - 1 };
        case 'play': return { clip: state.loop, index: index(state.loop, elapsed, false) };
        default: return { clip: state.loop, index: index(state.loop, elapsed, true) };
    }
}

export const clipsOfState = state => (state.end === 'hold' ? [state.in, state.out] : [state.in, state.loop, state.out]);

export function timingOf(clips, state, fps) {
    const length = clip => (clip ? (1000 * clip.frames) / fps : 0);
    const found = clips[state];
    return { in: length(found.in), play: length(found.loop), out: length(found.out), end: found.end };
}

export function cellLayout(crop, cell, boxWidth) {
    const canvasWidth = Math.max(8, Math.round(boxWidth));
    const scale = canvasWidth / cell[0];
    return { scale, canvasWidth, canvasHeight: Math.round(cell[1] * scale), width: Math.max(1, Math.round(crop[2] * scale)),
        height: Math.max(1, Math.round(crop[3] * scale)), x: Math.round(crop[0] * scale), y: Math.round(crop[1] * scale) };
}

/** Outline and plinth colours for each side. */
export const COLORS = {
    outline: { white: '#f6f1e8', black: '#15101c' },
    hairline: '#3b2f48',
    plinth: { white: ['#a29fb4', '#d1ccdc'], black: ['#14121f', '#2a2740'] },
    emblem: { white: '#8b879f', black: '#aeaac0' }
};

/** Each piece's shape in a disc of radius 100; `dress` lays it on the plinth, tilted part way between flat and facing the viewer. */
export const EMBLEMS = {
    king: 'M-9 -98H9V-83H24V-64H9V-46H-9V-64H-24V-83H-9Z M0 -50C14 -50 22 -40 22 -30C50 -44 76 -24 70 2C66 20 48 30 40 40L56 56V78H-56V56L-40 40C-48 30 -66 20 -70 2C-76 -24 -50 -44 -22 -30C-22 -40 -14 -50 0 -50Z',
    queen: 'M-40 40L-72 -50L-34 -14L-36 -72L-12 -24L0 -86L12 -24L36 -72L34 -14L72 -50L40 40L58 56V78H-58V56Z M-83 -52a11 11 0 1 1 22 0a11 11 0 1 1 -22 0Z M-47 -74a11 11 0 1 1 22 0a11 11 0 1 1 -22 0Z M-11 -87a11 11 0 1 1 22 0a11 11 0 1 1 -22 0Z M25 -74a11 11 0 1 1 22 0a11 11 0 1 1 -22 0Z M61 -52a11 11 0 1 1 22 0a11 11 0 1 1 -22 0Z',
    rook: 'M-56 -82H-30V-60H-13V-82H13V-60H30V-82H56V-34L37 -20V36L60 54V80H-60V54L-37 36V-20L-56 -34Z',
    bishop: 'M-13 -84a13 13 0 1 1 26 0a13 13 0 1 1 -26 0Z M0 -74C18 -62 30 -52 38 -40L4 -4L18 10L46 -18C52 4 40 20 24 30L32 44H-32L-24 30C-44 18 -52 -2 -44 -24C-36 -46 -20 -62 0 -74Z M-34 48H34L58 64V80H-58V64Z',
    knight: 'M-34 40C-34 16 -18 4 -4 -12C-20 -6 -32 2 -42 10L-64 -4C-68 -12 -64 -20 -58 -28L-26 -68L-26 -92L-4 -74C38 -70 64 -34 60 4C58 22 46 30 42 40L60 56V78H-60V56Z M-31 -43a9 9 0 1 0 18 0a9 9 0 1 0 -18 0Z'
};

/** The two outline rings, outermost first; `reach` is in pixels of a 220 wide canvas. */
const RINGS = [{ color: () => COLORS.hairline, reach: 4.4 }, { color: side => COLORS.outline[side], reach: 3.3 }];

const canvasOf = (width, height) => (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height }));

function silhouette(source, width, height, color) {
    const canvas = canvasOf(width, height);
    const context = canvas.getContext('2d');
    context.drawImage(source, 0, 0);
    context.globalCompositeOperation = 'source-in';
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
    return canvas;
}

function plinthPaths(plinth, { cols, rows, width, height, scale, x, y }) {
    if (!plinth) return [];
    const paths = plinth.discs.map(() => new Path2D());
    for (let index = 0; index < cols * rows; index++) {
        const [left, top] = [(index % cols) * width - x, Math.floor(index / cols) * height - y];
        plinth.discs.forEach((disc, n) => {
            const [cx, cy, rx, ry, drop] = [left + plinth.cx * scale, top + disc.y * scale, disc.rx * scale, plinth.ry * scale, disc.drop * scale];
            const path = paths[n];
            path.moveTo(cx + rx, cy);
            path.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
            path.moveTo(cx - rx, cy);
            path.rect(cx - rx, cy, rx * 2, drop);
            path.moveTo(cx + rx, cy + drop);
            path.ellipse(cx, cy + drop, rx, ry, 0, 0, Math.PI * 2);
        });
    }
    return paths;
}

export function dress(sheet, { cols, rows, width, height, cellWidth, scale, x, y, plinth, side, piece, outline = 1 }) {
    if (!plinth && !(outline > 0)) return sheet;
    const [W, H] = [cols * width, rows * height];
    const result = canvasOf(W, H);
    const out = result.getContext('2d');
    const paths = plinthPaths(plinth, { cols, rows, width, height, scale, x, y });
    if (outline > 0) {
        out.lineJoin = 'round';
        for (const ring of RINGS) {
            const reach = Math.max(0.75, ring.reach * scale * (cellWidth / 220) * outline);
            const color = ring.color(side);
            const stamp = silhouette(sheet, W, H, color);
            const steps = Math.max(12, Math.ceil(reach * 6));
            for (let step = 0; step < steps; step++) {
                const angle = (step / steps) * Math.PI * 2;
                out.drawImage(stamp, Math.cos(angle) * reach, Math.sin(angle) * reach);
            }
            out.fillStyle = color;
            out.strokeStyle = color;
            out.lineWidth = reach * 2;
            for (const path of paths) {
                out.fill(path);
                out.stroke(path);
            }
        }
    }
    paths.forEach((path, n) => {
        out.fillStyle = COLORS.plinth[side][plinth.discs[n].tone];
        out.fill(path);
    });
    if (plinth && EMBLEMS[piece]) {
        const shape = new Path2D(EMBLEMS[piece]);
        const top = plinth.discs.at(-1);
        const u = (top.rx * scale * 0.86) / 100;
        const v = u * 0.6;
        out.fillStyle = COLORS.emblem[side];
        for (let index = 0; index < cols * rows; index++) {
            out.setTransform(u, 0, 0, v, (index % cols) * width - x + plinth.cx * scale, Math.floor(index / cols) * height - y + (top.y + top.drop / 2) * scale);
            out.fill(shape);
        }
        out.resetTransform();
    }
    out.drawImage(sheet, 0, 0);
    return result;
}

export const assetKey = hex => crypto.subtle.importKey('raw', Uint8Array.from(hex.match(/../g) ?? [], byte => parseInt(byte, 16)), 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function openAsset(key, data) {
    const bytes = new Uint8Array(data);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)));
}

export async function sealAsset(key, plain) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
    const out = new Uint8Array(12 + sealed.length);
    out.set(iv);
    out.set(sealed, 12);
    return out;
}

/** The extension's settings as first installed. */
export const DEFAULTS = Object.freeze({ enabled: true, pieceScale: 100, pawnScale: 70, hover: true, drag: true, attack: true, outline: true, pawnOutline: true, outlineWidth: 100, moveBoard: true });

/** Bounds of the numeric settings, in percent. */
export const LIMITS = Object.freeze({ pieceScale: { min: 50, max: 150 }, pawnScale: { min: 30, max: 150 }, outlineWidth: { min: 50, max: 200 } });

export function cleanSettings(value) {
    const settings = { ...DEFAULTS };
    for (const name of ['enabled', 'hover', 'drag', 'attack', 'outline', 'pawnOutline', 'moveBoard']) if (typeof value?.[name] === 'boolean') settings[name] = value[name];
    for (const [name, { min, max }] of Object.entries(LIMITS)) {
        const number = Number(value?.[name]);
        if (Number.isFinite(number)) settings[name] = Math.min(max, Math.max(min, Math.round(number)));
    }
    return settings;
}
