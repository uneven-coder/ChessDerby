import { advance, assetKey, cellLayout, cleanSettings, clipsOfState, dress, openAsset, pickFrame, timingOf, PAWN_REST, SIDES, STATES } from '../lib/core.js';

const SECRET = typeof __ASSET_KEY__ === 'string' ? __ASSET_KEY__ : '';
const SETTINGS_KEY = 'chessDerby';
const STATUS_KEY = 'chessDerbyStatus';
const ASSET_PATH = /^assets\/[\w-]+\.bin$/;
const FILES = 'abcdefgh';
const ROLES = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
const PAIRED = new Set(['rook', 'bishop', 'knight']);
const TYPES = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' };
const KNIGHT_JUMPS = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const KING_STEPS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const SPRITE_WIDTH = 98.75;
const SPRITE_HEIGHT = 178;
const IDLE_VARIANTS = 3;
const MAX_BITMAP_BYTES = 600 * 1024 * 1024;
const BASE_Z = 2;

export const squareName = (file, rank) => FILES[file] + (rank + 1);

export function squareFromOffset(x, y, squareSize, flipped) {
    const column = Math.round(x / squareSize);
    const row = Math.round(y / squareSize);
    if (column < 0 || column > 7 || row < 0 || row > 7) return null;
    return flipped ? squareName(7 - column, row) : squareName(column, 7 - row);
}

function isAttacked(board, square, byColor) {
    const file = FILES.indexOf(square[0]);
    const rank = Number(square[1]) - 1;
    const onBoard = (f, r) => f >= 0 && f < 8 && r >= 0 && r < 8;
    const holds = (f, r, types) => {
        const piece = onBoard(f, r) ? board.get(squareName(f, r)) : undefined;
        return piece?.color === byColor && types.includes(piece.type);
    };
    const pawnRank = byColor === 'w' ? rank - 1 : rank + 1;
    if ([-1, 1].some(step => holds(file + step, pawnRank, ['p']))) return true;
    if (KNIGHT_JUMPS.some(([df, dr]) => holds(file + df, rank + dr, ['n']))) return true;
    if (KING_STEPS.some(([df, dr]) => holds(file + df, rank + dr, ['k']))) return true;
    const slides = (steps, types) => steps.some(([df, dr]) => {
        for (let f = file + df, r = rank + dr; onBoard(f, r); f += df, r += dr) {
            if (board.has(squareName(f, r))) return holds(f, r, types);
        }
        return false;
    });
    return slides(STRAIGHT, ['r', 'q']) || slides(DIAGONAL, ['b', 'q']);
}

export function attackedPieces(pieces) {
    const board = new Map(pieces.map(piece => [piece.square, piece]));
    return new Set(pieces.filter(piece => isAttacked(board, piece.square, piece.color === 'w' ? 'b' : 'w')).map(piece => piece.square));
}

export function headroom(animations, scales) {
    const tallest = Object.entries(animations).map(([key, { cell, crop }]) => {
        const scale = key.includes('-pawn') ? scales.piece * scales.pawn : scales.piece;
        return (SPRITE_HEIGHT / 100) * scale * (1 - crop[1] / cell[1]) - 1.02;
    });
    return Math.max(0, ...tallest);
}

export function boardGap(needed, board, above, viewport) {
    const centred = Math.min((viewport.height - board.height) / 2 - above, viewport.height / 4);
    return Math.round(Math.max(needed, centred));
}

export const boundsKey = rect => [rect.left, rect.top, rect.width].map(Math.round).join(':');

/** Adapter for lichess.org's chessground board. */
export const lichess = {
    detect: hostname => hostname === 'lichess.org' || hostname.endsWith('.lichess.org'),
    boardSelector: 'cg-board',
    pieceSelector: (side, role) => `.is2d piece.${side}.${role}`,
    anyPiece: '.is2d piece',
    gapCss: gap => `body{---site-header-margin:${gap}px!important}`,
    draggedZ: '',
    isFlipped: board => board.closest('.cg-wrap')?.classList.contains('orientation-black') ?? false,

    pieces(board, flipped, squareSize) {
        const items = [];
        for (const element of board.querySelectorAll('piece')) {
            const role = ROLES.find(name => element.classList.contains(name));
            const side = SIDES.find(name => element.classList.contains(name));
            if (!role || !side) continue;
            const offset = /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px/.exec(element.style.transform);
            const dragging = element.classList.contains('dragging');
            const ghost = element.classList.contains('ghost');
            const style = ghost ? getComputedStyle(element) : null;
            items.push({
                element, side, role, color: side[0], dragging, ghost,
                square: offset && !dragging ? squareFromOffset(Number(offset[1]), Number(offset[2]), squareSize, flipped) : null,
                offsetY: offset ? Number(offset[2]) : 0,
                moving: element.classList.contains('anim'),
                visible: !ghost || (style.visibility !== 'hidden' && style.display !== 'none')
            });
        }
        return items;
    },

    layOut(board, squareSize, scalePercent) {
        const key = `${Math.round(squareSize)}:${scalePercent}`;
        if (key !== laidOutFor) {
            laidOutFor = key;
            document.documentElement.style.setProperty('--ca-board-lift', `${Math.round(overflowAbove(squareSize, scalePercent))}px`);
            const rect = board.getBoundingClientRect();
            window.scrollBy(0, centerScroll(rect.top, rect.height, window.innerHeight));
        }
        const bounds = boundsKey(board.getBoundingClientRect());
        if (bounds !== lastBounds) {
            lastBounds = bounds;
            document.dispatchEvent(new Event('scroll'));
        }
    },

    reset() {
        laidOutFor = null;
        lastBounds = null;
        document.documentElement.style.removeProperty('--ca-board-lift');
    }
};

/** Adapter for chess.com's <wc-chess-board>. */
export const chesscom = {
    detect: hostname => hostname === 'chess.com' || hostname.endsWith('.chess.com'),
    boardSelector: 'wc-chess-board:not(.pseudo3d)',
    pieceSelector: (side, role) => `wc-chess-board:not(.pseudo3d) .piece.${side[0]}${TYPES[role]}`,
    anyPiece: 'wc-chess-board .piece',
    gapCss: gap => `body{--gutterBoardToTopPlayer:${gap}px!important}body .board-layout-chessboard{margin-top:${gap}px!important}`,
    draggedZ: '30',
    isFlipped: board => board.classList.contains('flipped'),

    kindOf(className) {
        const match = /\b([wb])([pnbrqk])\b/.exec(className);
        return match ? { color: match[1], side: match[1] === 'w' ? 'white' : 'black', role: ROLES.find(role => TYPES[role] === match[2]) } : null;
    },

    squareOf(className) {
        const match = /\bsquare-([1-8])([1-8])\b/.exec(className);
        return match ? squareName(Number(match[1]) - 1, Number(match[2]) - 1) : null;
    },

    pieces(board, flipped, squareSize) {
        const items = [];
        for (const element of board.querySelectorAll(':scope > .piece')) {
            const kind = chesscom.kindOf(element.className);
            if (!kind) continue;
            const square = chesscom.squareOf(element.className);
            const rank = square ? Number(square[1]) : 1;
            items.push({
                element, ...kind, square, dragging: element.classList.contains('dragging'), ghost: false, visible: true,
                moving: element.classList.contains('moving'),
                offsetY: (flipped ? rank - 1 : 8 - rank) * squareSize
            });
        }
        return items;
    }
};

export function skinCss(animations, site) {
    const rules = [];
    for (const side of SIDES) {
        for (const role of ROLES) {
            if (!['', 'A', 'B'].some(variant => animations[`${side}-${role}${variant}`])) continue;
            const scale = role === 'pawn' ? 'var(--ca-piece-scale,1) * var(--ca-pawn-scale,1)' : 'var(--ca-piece-scale,1)';
            const piece = site.pieceSelector(side, role);
            rules.push(`${piece}{overflow:visible}`);
            rules.push(`${piece}[data-ca-live]{background-image:none!important}`);
            rules.push(`${piece}>canvas.ca-sprite{position:absolute;left:calc((100% - ${SPRITE_WIDTH}% * ${scale}) / 2);bottom:-2%;`
                + `width:calc(${SPRITE_WIDTH}% * ${scale});height:calc(${SPRITE_HEIGHT}% * ${scale});pointer-events:none}`);
        }
    }
    return rules.join('\n');
}

export function pieceStates(pieces, hoverSquare) {
    const attacked = attackedPieces(pieces);
    return pieces.map(piece => {
        if (piece.ghost) return null;
        if (piece.square === hoverSquare) return 'hover';
        return attacked.has(piece.square) ? 'attack' : null;
    });
}

export function assignVariants(pieces) {
    const result = pieces.map(piece => piece.variant);
    const groups = new Map();
    pieces.forEach((piece, index) => {
        if (!PAIRED.has(piece.role)) return;
        const key = `${piece.color}-${piece.role}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(index);
    });
    for (const indexes of groups.values()) {
        const taken = new Set(indexes.map(i => result[i]).filter(Boolean));
        const fresh = indexes.filter(i => !result[i]).sort((i, j) => pieces[i].file - pieces[j].file);
        const free = ['A', 'B'].filter(letter => !taken.has(letter));
        fresh.forEach((index, order) => {
            if (free.length === 0) result[index] = 'A';
            else if (fresh.length >= free.length) result[index] = free[order] ?? 'A';
            else result[index] = pieces[index].file < 4 ? 'A' : 'B';
        });
    }
    return result;
}

export const stackOrder = (offsetY, squareSize) => BASE_Z + Math.round(offsetY / squareSize);

let site = null;
let hoverSquare = null;
let squareVariants = new Map();
let animated = null;
let scales = { piece: 1, pawn: 1 };
let look = { outline: true, pawnOutline: true, width: 1 };
let reactions = { hover: true, drag: true, attack: true };
let gap = null;
let gapStyle = null;
let lastBounds = null;
let cryptoKey = null;
let loadingNow = 0;
let bitmapBytes = 0;
let viaWorker = false;
let said = null;
const records = new Map();
const bitmaps = new Map();
const loading = new Set();
const stills = new Map();
const queue = [];

/** What the popup shows about the last board page, for browsers with no console to look in. */
function report(text) {
    if (text === said) return;
    said = text;
    try {
        chrome.storage.local.set({ [STATUS_KEY]: `${location.hostname}: ${text}` })?.catch?.(() => {});
    } catch {}
}

/** Fetches a packaged file, through the background worker where the browser will not let a page do it. */
async function assetBytes(path) {
    let refused = 'skipped';
    if (!viaWorker) {
        try {
            const response = await fetch(chrome.runtime.getURL(path));
            if (response.ok) return await response.arrayBuffer();
            refused = `answered ${response.status}`;
        } catch (error) {
            refused = error.message;
        }
    }
    const answer = await new Promise(resolve => chrome.runtime.sendMessage({ asset: path }, resolve));
    if (!answer?.data) throw new Error(`${path}: page ${refused}, background ${answer?.error ?? chrome.runtime.lastError?.message ?? 'silent'}`);
    viaWorker = true;
    return Uint8Array.from(atob(answer.data), character => character.charCodeAt(0));
}

async function readAsset(name) {
    cryptoKey ??= assetKey(SECRET);
    return openAsset(await cryptoKey, await assetBytes(`assets/${name}.bin`));
}

function readStill(name) {
    if (!stills.has(name)) stills.set(name, readAsset(name).then(bytes => createImageBitmap(new Blob([bytes], { type: 'image/webp' }))));
    return stills.get(name);
}

const bitmapKey = (clip, layout) => `${clip.file}@${layout.side}:${layout.piece}:${layout.outline}:${layout.width}x${layout.height}`;

function bitmapOf(clip, layout) {
    const found = bitmaps.get(bitmapKey(clip, layout));
    if (found) found.used = performance.now();
    return found;
}

function want(clip, layout, priority) {
    const key = bitmapKey(clip, layout);
    if (bitmaps.has(key) || loading.has(key)) return;
    loading.add(key);
    queue.push({ key, clip, layout, priority });
    queue.sort((a, b) => a.priority - b.priority);
    queueMicrotask(pump);
}

function pump() {
    while (queue.length && loadingNow < (queue[0].priority < 0 ? 8 : 2)) {
        const job = queue.shift();
        loadingNow++;
        decode(job).catch(error => {
            report(`a character could not be drawn (${error.message})`);
            console.error('[ChessDerby]', error.message);
        }).finally(() => {
            loadingNow--;
            loading.delete(job.key);
            pump();
        });
    }
}

async function decode({ key, clip, layout }) {
    const rows = Math.ceil(clip.frames / clip.cols);
    const bytes = clip.cols * layout.width * rows * layout.height * 4;
    if (!makeRoom(bytes)) return;
    const size = { resizeWidth: clip.cols * layout.width, resizeHeight: rows * layout.height, resizeQuality: 'high' };
    let sheet;
    if (clip.still) {
        const whole = await readStill(clip.file);
        const k = whole.width / layout.canvasWidth;
        sheet = await createImageBitmap(whole, layout.x * k, layout.y * k, layout.width * k, layout.height * k, size);
    } else sheet = await createImageBitmap(new Blob([await readAsset(clip.file)], { type: 'image/webp' }), size);
    const dressed = dress(sheet, { ...layout, cols: clip.cols, rows });
    const bitmap = dressed === sheet ? sheet : await createImageBitmap(dressed);
    if (dressed !== sheet) sheet.close();
    if (!animated) return bitmap.close();
    bitmaps.set(key, { bitmap, width: layout.width, height: layout.height, bytes, used: performance.now() });
    bitmapBytes += bytes;
}

function forget(key, found) {
    found.bitmap.close();
    bitmaps.delete(key);
    bitmapBytes -= found.bytes;
}

function makeRoom(bytes) {
    if (bitmapBytes + bytes <= MAX_BITMAP_BYTES) return true;
    const idle = [...bitmaps].filter(([, found]) => performance.now() - found.used > 4000).sort((a, b) => a[1].used - b[1].used);
    for (const [key, found] of idle) {
        forget(key, found);
        if (bitmapBytes + bytes <= MAX_BITMAP_BYTES) return true;
    }
    return false;
}

const clipList = layout => [].concat(layout.still ?? [], layout.clips.idle, ...STATES.map(state => clipsOfState(layout.clips[state])));

function releaseUnused() {
    const wanted = new Set();
    for (const record of records.values()) {
        for (const layout of [record.layout, record.next]) if (layout) for (const clip of clipList(layout)) wanted.add(bitmapKey(clip, layout));
    }
    for (const [key, found] of bitmaps) if (!wanted.has(key) && performance.now() - found.used >= 4000) forget(key, found);
}

function wantAll(layout) {
    if (layout.still) want(layout.still, layout, -1);
    for (const clip of [].concat(layout.clips.idle)) want(clip, layout, 0);
    for (const state of STATES) for (const clip of clipsOfState(layout.clips[state])) want(clip, layout, 1);
}

function adopt(record, layout) {
    record.layout = layout;
    record.next = null;
    record.canvas.width = layout.canvasWidth;
    record.canvas.height = layout.canvasHeight;
    record.drawn = '';
    wantAll(layout);
}

function drop(element, record) {
    record.canvas.remove();
    records.delete(element);
    delete element.dataset.caLive;
}

function recordOf({ element, side, role }, squareSize) {
    const key = `${side}-${role}${PAIRED.has(role) ? (element.dataset.caVariant ?? 'A') : ''}`;
    const unit = animated.animations[key] ?? animated.animations[key.replace(/[AB]$/, '')];
    let record = records.get(element);
    if (record && record.key !== key) {
        drop(element, record);
        record = null;
    }
    if (!unit) return null;
    if (!record) {
        const canvas = document.createElement('canvas');
        canvas.className = 'ca-sprite';
        element.appendChild(canvas);
        record = { key, canvas, context: canvas.getContext('2d'), entry: { state: 'idle', phase: null, start: 0, until: 0, spent: null },
            target: 'idle', offset: Math.random() * 8000, variant: Math.floor(Math.random() * IDLE_VARIANTS), drawn: '' };
        records.set(element, record);
    }
    const ratio = window.devicePixelRatio || 1;
    const boxWidth = (SPRITE_WIDTH / 100) * squareSize * (role === 'pawn' ? scales.piece * scales.pawn : scales.piece) * ratio;
    const still = unit.still ? { file: unit.still, frames: 1, cols: 1, still: true } : null;
    const layout = { ...cellLayout(unit.crop, unit.cell, boxWidth), cellWidth: unit.cell[0], clips: unit.clips, still, plinth: unit.plinth ?? null, side, piece: role,
        outline: (role === 'pawn' ? look.pawnOutline : look.outline) ? look.width : 0 };
    layout.id = `${layout.canvasWidth}:${layout.outline}`;
    if (!record.layout) adopt(record, layout);
    else if (record.layout.id === layout.id) record.next = record.pending = null;
    else if (record.next?.id !== layout.id) {
        if (record.pending?.id !== layout.id) record.pending = { id: layout.id, looks: 0 };
        if (++record.pending.looks >= 3) {
            record.next = layout;
            record.pending = null;
            wantAll(layout);
        }
    }
    const css = record.canvas.style;
    const set = (name, value) => { if (css[name] !== value) css[name] = value; };
    set('width', `${record.layout.canvasWidth / ratio}px`);
    set('height', `${record.layout.canvasHeight / ratio}px`);
    set('left', `${Math.round((squareSize * ratio - record.layout.canvasWidth) / 2) / ratio}px`);
    set('bottom', `${-Math.round(0.02 * squareSize * ratio) / ratio}px`);
    return record;
}

const decoded = (clips, layout) => clips.every(clip => bitmapOf(clip, layout));

function draw(now) {
    const frame = 1000 / animated.fps;
    for (const [element, record] of records) {
        if (!element.isConnected) {
            records.delete(element);
            continue;
        }
        if (record.next) {
            const needed = [].concat(record.next.clips.idle, record.entry.state === 'idle' ? [] : clipsOfState(record.next.clips[record.entry.state]));
            if (decoded(needed, record.next)) adopt(record, record.next);
        }
        const target = record.target !== 'idle' && decoded(clipsOfState(record.layout.clips[record.target]), record.layout) ? record.target : 'idle';
        advance(record.entry, target, now, state => timingOf(record.layout.clips, state, animated.fps));
        const rest = record.key.endsWith('-pawn') ? PAWN_REST : 0;
        let { clip, index } = pickFrame(record.entry, record.layout.clips, now, frame, record.offset, record.variant, rest);
        let shown = bitmapOf(clip, record.layout);
        if (!shown && record.layout.still) {
            [clip, index] = [record.layout.still, 0];
            shown = bitmapOf(clip, record.layout);
        }
        const mark = `${clip.file}:${index}`;
        if (!shown || mark === record.drawn) continue;
        const { layout, context, canvas } = record;
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(shown.bitmap, (index % clip.cols) * shown.width, Math.floor(index / clip.cols) * shown.height, shown.width, shown.height,
            layout.x, layout.y, shown.width, shown.height);
        record.drawn = mark;
        element.dataset.caLive = '';
        report('characters are showing');
    }
}

function findBoard() {
    const area = element => { const { width, height } = element.getBoundingClientRect(); return width * height; };
    const [largest] = [...document.querySelectorAll(site.boardSelector)].sort((a, b) => area(b) - area(a));
    return largest && area(largest) > 0 ? largest : null;
}

function tagStates(items, squareSize) {
    if (items.some(item => item.moving)) return;
    const standing = items.filter(item => item.square);
    const states = pieceStates(standing.map(item => ({ square: item.square, color: item.color, type: TYPES[item.role], ghost: item.ghost })), hoverSquare);
    const stateOf = new Map(standing.map((item, index) => [item, states[index]]));
    for (const item of items) {
        const record = recordOf(item, squareSize);
        if (!record) continue;
        const state = item.ghost ? 'idle' : (item.dragging ? 'drag' : stateOf.get(item)) ?? 'idle';
        record.target = reactions[state] === false ? 'idle' : state;
    }
    releaseUnused();
}

function tagGhost(items, current) {
    const ghost = items.find(item => item.ghost);
    const dragged = items.find(item => item.dragging);
    if (!dragged || !ghost || !ghost.visible) {
        squareVariants = current;
        return;
    }
    const variant = (ghost.square && squareVariants.get(ghost.square)) ?? dragged.element.dataset.caVariant;
    if (variant) ghost.element.dataset.caVariant = variant;
}

const attach = style => (document.head ?? document.documentElement).appendChild(style);

function dropGap() {
    if (!gapStyle) return;
    gapStyle.remove();
    gapStyle = gap = null;
    window.dispatchEvent(new Event('resize'));
}

function placeBoard(board, move) {
    const rect = board.getBoundingClientRect();
    const bounds = boundsKey(rect);
    if (bounds !== lastBounds) {
        lastBounds = bounds;
        document.dispatchEvent(new Event('scroll'));
    }
    if (!move || !animated) return dropGap();
    const needed = headroom(animated.animations, scales) * (rect.width / 8) + 4;
    const wanted = boardGap(needed, rect, rect.top + window.scrollY - (gap ?? 0), { width: window.innerWidth, height: window.innerHeight });
    if (gapStyle?.isConnected && Math.abs(wanted - gap) <= 2) return;
    gap = wanted;
    gapStyle ??= document.createElement('style');
    if (!gapStyle.isConnected) attach(gapStyle);
    gapStyle.textContent = site.gapCss(gap);
    window.dispatchEvent(new Event('resize'));
}

function tagPieces(move) {
    const board = findBoard();
    if (!board) return;
    placeBoard(board, move);
    const squareSize = board.getBoundingClientRect().width / 8;
    const items = site.pieces(board, site.isFlipped(board), squareSize);
    for (const item of items) {
        if (item.dragging) item.element.style.zIndex = site.draggedZ;
        else if (!item.ghost && item.square) item.element.style.zIndex = String(stackOrder(item.offsetY, squareSize));
    }
    const paired = items.filter(item => item.square && !item.ghost && !item.dragging && PAIRED.has(item.role));
    const variants = assignVariants(paired.map(item => ({ color: item.side, role: item.role, file: item.square.charCodeAt(0) - 97, variant: item.element.dataset.caVariant ?? null })));
    variants.forEach((variant, index) => { paired[index].element.dataset.caVariant = variant; });
    tagGhost(items, new Map(paired.map((item, index) => [item.square, variants[index]])));
    if (animated) tagStates(items, squareSize);
}

function untagPieces() {
    dropGap();
    lastBounds = null;
    hoverSquare = null;
    squareVariants = new Map();
    for (const [element, record] of records) drop(element, record);
    for (const element of document.querySelectorAll(site.anyPiece)) {
        delete element.dataset.caVariant;
        element.style.zIndex = '';
    }
}

export function createSkin(adapter) {
    site = adapter;
    let style = null;
    let timer = null;
    let table = null;
    let move = true;
    let observer = null;
    let watched = null;
    let frame = 0;
    let loop = 0;

    const tick = () => tagPieces(move);

    function hover(event) {
        const rect = watched.getBoundingClientRect();
        const size = rect.width / 8;
        const square = squareFromOffset(event.clientX - rect.left - size / 2, event.clientY - rect.top - size / 2, size, site.isFlipped(watched));
        if (square === hoverSquare) return;
        hoverSquare = square;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(tick);
    }

    function leave() {
        hoverSquare = null;
        tick();
    }

    function unwatch() {
        observer?.disconnect();
        watched?.removeEventListener('mousemove', hover);
        watched?.removeEventListener('mouseleave', leave);
        watched = null;
    }

    function watch() {
        const board = findBoard();
        if (board === watched) return;
        unwatch();
        watched = board;
        if (!board) return;
        observer ??= new MutationObserver(tick);
        observer.observe(board, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
        board.addEventListener('mousemove', hover);
        board.addEventListener('mouseleave', leave);
    }

    function run(now) {
        if (!watched?.isConnected) {
            watch();
            if (watched) tick();
        }
        draw(now);
        loop = requestAnimationFrame(run);
    }

    function off() {
        style?.remove();
        style = null;
        document.documentElement.style.removeProperty('--ca-piece-scale');
        document.documentElement.style.removeProperty('--ca-pawn-scale');
        clearInterval(timer);
        if (loop) cancelAnimationFrame(loop);
        loop = 0;
        unwatch();
        animated = null;
        untagPieces();
        for (const [key, found] of bitmaps) forget(key, found);
        queue.length = 0;
        loading.clear();
    }

    return {
        async set(settings) {
            if (!settings.enabled) {
                off();
                return true;
            }
            table ??= readAsset('index').then(bytes => JSON.parse(new TextDecoder().decode(bytes))).catch(error => {
                table = null;
                report(`the characters could not be loaded (${error.message})`);
                return null;
            });
            const built = await table;
            if (!built) return false;
            move = settings.moveBoard;
            reactions = { hover: settings.hover, drag: settings.drag, attack: settings.attack };
            scales = { piece: settings.pieceScale / 100, pawn: settings.pawnScale / 100 };
            look = { outline: settings.outline, pawnOutline: settings.pawnOutline, width: settings.outlineWidth / 100 };
            document.documentElement.style.setProperty('--ca-piece-scale', String(scales.piece));
            document.documentElement.style.setProperty('--ca-pawn-scale', String(scales.pawn));
            if (!style) {
                style = document.createElement('style');
                style.textContent = skinCss(built.animations, site);
                attach(style);
                animated = built;
                report('characters loaded, no piece drawn yet');
                for (const { still } of Object.values(built.animations)) if (still) readStill(still).catch(() => stills.delete(still));
                loop = requestAnimationFrame(run);
                timer = setInterval(() => { tick(); watch(); }, 120);
            }
            return true;
        }
    };
}

/** The background worker's side of assetBytes. */
function serveAssets() {
    chrome.runtime.onMessage?.addListener((message, sender, reply) => {
        if (!ASSET_PATH.test(message?.asset)) return false;
        fetch(chrome.runtime.getURL(message.asset)).then(async response => {
            if (!response.ok) throw new Error(`answered ${response.status}`);
            const bytes = new Uint8Array(await response.arrayBuffer());
            let text = '';
            for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
            reply({ data: btoa(text) });
        }).catch(error => reply({ error: error.message }));
        return true;
    });
}

/** Runs as the content script on a chess site, and as the background worker anywhere else. */
async function main() {
    const adapter = [lichess, chesscom].find(candidate => candidate.detect(location.hostname));
    if (!adapter) return serveAssets();
    report('started');
    const skin = createSkin(adapter);
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[SETTINGS_KEY]) skin.set(cleanSettings(changes[SETTINGS_KEY].newValue));
    });
    const stored = await Promise.resolve(chrome.storage.local.get(SETTINGS_KEY)).catch(() => null);
    await skin.set(cleanSettings(stored?.[SETTINGS_KEY]));
}

if (globalThis.chrome?.runtime?.getURL) main().catch(error => {
    report(`stopped (${error.message})`);
    console.error('[ChessDerby]', error);
});
