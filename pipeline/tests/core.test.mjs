import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../../lib/core.js';

globalThis.__ASSET_KEY__ = 'ab'.repeat(32);
const skin = await import('../../extension/content.js');

const clip = (stem, frames = 12, cols = 4) => ({ file: stem, frames, cols });
const state = (stem, end) => ({ in: clip(`${stem}-in`, 6), out: clip(`${stem}-out`, 6), end, ...(end === 'hold' ? {} : { loop: clip(stem, 10) }) });
const clips = { idle: clip('idle', 30, 6), hover: state('hover', 'once'), drag: state('drag', 'hold'), attack: state('attack', 'loop') };
const timing = name => core.timingOf(clips, name, 10);
const fresh = () => ({ state: 'idle', phase: null, start: 0, until: 0, spent: null });
const at = (entry, target, now) => { core.advance(entry, target, now, timing); return `${entry.state}/${entry.phase}`; };

const filled = () => {
    const selection = core.emptySelection();
    core.SIDES.forEach((side, s) => core.SLOTS.filter(slot => slot !== 'pawn').forEach((slot, i) => { selection[side][slot] = `${1001 + i + s * 20}-${100101 + i * 100}`; }));
    return selection;
};

test('a config and a share link give back the selection they were made from', () => {
    const selection = filled();
    assert.deepEqual(core.fromConfig(JSON.parse(JSON.stringify(core.toConfig(selection, { share: 'x' })))), selection);
    assert.deepEqual(core.decodeShare(core.encodeShare(selection)).black, selection.black);
    assert.equal(core.decodeShare(core.encodeShare(core.emptySelection())).white.king, null);
    assert.throws(() => core.decodeShare('3abc'), /not one this version understands/);
    assert.throws(() => core.fromConfig({ schema: 2 }), /not a ChessDerby config/);
    assert.deepEqual(core.missingPieces(selection, id => id !== selection.white.king), ['white king']);
});

test('the pieces table lists each file once and reports unknown characters', () => {
    const selection = core.emptySelection();
    selection.white.king = selection.black.king = 'a';
    selection.white.queen = 'gone';
    const unit = { fps: 15, cell: [300, 540], crop: [0, 0, 300, 540], plinth: null, clips };
    const { table, files, missing } = core.piecesTable(selection, { a: unit, 'pawn-white': unit, 'pawn-black': unit });
    assert.deepEqual(missing, ['gone']);
    assert.equal(table.fps, 15);
    assert.deepEqual(Object.keys(table.animations).sort(), ['black-king', 'black-pawn', 'white-king', 'white-pawn']);
    assert.equal(new Set(files).size, files.length);
});

test('a "once" state plays through and stays quiet until the mouse leaves and returns', () => {
    const entry = fresh();
    assert.equal(at(entry, 'hover', 1000), 'hover/in');
    assert.equal(at(entry, 'hover', 1600), 'hover/play');
    assert.equal(at(entry, 'hover', 2600), 'hover/out');
    assert.equal(at(entry, 'hover', 3200), 'idle/null');
    assert.equal(at(entry, 'hover', 9000), 'idle/null');
    assert.equal(at(entry, 'idle', 9100), 'idle/null');
    assert.equal(at(entry, 'hover', 9200), 'hover/in');
});

test('"hold" keeps the last frame, "loop" repeats, and a dragged piece that is let go leaves drag before attack', () => {
    const entry = fresh();
    at(entry, 'drag', 0);
    assert.equal(at(entry, 'drag', 600), 'drag/hold');
    assert.deepEqual(core.pickFrame(entry, clips, 700, 100), { clip: clips.drag.in, index: 5 });
    assert.equal(at(entry, 'attack', 5000), 'drag/out');
    assert.equal(at(entry, 'attack', 5600), 'attack/in');
    assert.equal(at(entry, 'attack', 6200), 'attack/loop');
    assert.equal(core.pickFrame(entry, clips, 6200 + 1050, 100).index, 0);
});

test('the box is never capped by the sheet', () => {
    assert.equal(core.cellLayout([50, 40, 200, 420], [300, 540], 600).canvasWidth, 600);
});

test('settings are cleaned and kept in their limits', () => {
    assert.deepEqual(core.cleanSettings(undefined), { ...core.DEFAULTS });
    const settings = core.cleanSettings({ hover: false, drag: 'no', pieceScale: 400, pawnScale: 'big' });
    assert.deepEqual([settings.hover, settings.drag, settings.pieceScale, settings.pawnScale], [false, true, 150, core.DEFAULTS.pawnScale]);
});

test('a sealed asset opens with the same key only', async () => {
    const key = await core.assetKey('11'.repeat(32));
    const sealed = await core.sealAsset(key, new TextEncoder().encode('sprite'));
    assert.equal(new TextDecoder().decode(await core.openAsset(key, sealed)), 'sprite');
    await assert.rejects(core.openAsset(await core.assetKey('22'.repeat(32)), sealed));
});

test('squares map from pixels for both orientations', () => {
    assert.equal(skin.squareFromOffset(0, 0, 80, false), 'a8');
    assert.equal(skin.squareFromOffset(0, 0, 80, true), 'h1');
    assert.equal(skin.squareFromOffset(-100, 0, 80, false), null);
});

test('attacked pieces are found through the board, not through other pieces, and the mouse wins', () => {
    const pieces = [
        { square: 'a1', color: 'w', type: 'r' }, { square: 'a4', color: 'w', type: 'p' }, { square: 'a8', color: 'b', type: 'r' },
        { square: 'e1', color: 'w', type: 'k' }, { square: 'e8', color: 'b', type: 'k' }
    ];
    assert.deepEqual([...skin.attackedPieces(pieces)], ['a4']);
    assert.deepEqual(skin.pieceStates(pieces, 'a4'), [null, 'hover', null, null, null]);
});

test('a pair keeps its letters, and a new piece takes the free one', () => {
    const rook = (file, variant = null) => ({ color: 'white', role: 'rook', file, variant });
    assert.deepEqual(skin.assignVariants([rook(7), rook(0)]), ['B', 'A']);
    assert.deepEqual(skin.assignVariants([rook(3, 'A'), rook(5)]), ['A', 'B']);
    assert.deepEqual(skin.assignVariants([rook(0, 'A'), rook(7, 'B'), rook(3)]), ['A', 'B', 'A']);
});

test('the site adapters read pieces from the page', () => {
    const element = (className, transform = '') => ({ className, style: { transform }, classList: { contains: name => className.split(' ').includes(name) } });
    const board = list => ({ querySelectorAll: () => list });
    const [rook] = skin.lichess.pieces(board([element('white rook', 'translate(0px, 560px)')]), true, 80);
    assert.deepEqual([rook.side, rook.role, rook.square], ['white', 'rook', 'h8']);
    const [knight] = skin.chesscom.pieces(board([element('piece wn square-12 dragging')]), false, 70);
    assert.deepEqual([knight.role, knight.square, knight.dragging], ['knight', 'a2', true]);
    assert.ok(skin.lichess.detect('en.lichess.org') && !skin.lichess.detect('notlichess.org'));
    assert.ok(skin.chesscom.detect('www.chess.com') && !skin.chesscom.detect('chess.com.evil.example'));
});

test('only pieces with sprites are restyled, and the site piece stays until the canvas has drawn', () => {
    const css = skin.skinCss({ 'white-rookA': {}, 'black-pawn': {} }, skin.lichess);
    assert.match(css, /piece\.black\.pawn>canvas\.ca-sprite\{[^}]*--ca-pawn-scale/);
    assert.match(css, /piece\.white\.rook\[data-ca-live\]\{background-image:none!important\}/);
    assert.doesNotMatch(css, /queen/);
});

test('the board is moved down far enough for the tallest character, and centred when there is room', () => {
    const unit = top => ({ cell: [300, 540], crop: [0, top, 300, 540 - top] });
    const headroom = skin.headroom({ 'white-king': unit(54), 'black-pawn': unit(0) }, { piece: 1, pawn: 0.5 });
    assert.ok(Math.abs(headroom - (1.78 * 0.9 - 1.02)) < 1e-9);
    assert.equal(skin.headroom({ 'white-king': unit(54) }, { piece: 0.5, pawn: 1 }), 0);
    assert.equal(skin.boardGap(50, { height: 600 }, 60, { width: 1400, height: 800 }), 50);
    assert.equal(skin.boardGap(50, { height: 600 }, 60, { width: 1100, height: 1100 }), 190);
    assert.equal(skin.boardGap(50, { height: 400 }, 60, { width: 500, height: 900 }), 190);
    assert.equal(skin.boardGap(50, { height: 200 }, 0, { width: 500, height: 1200 }), 300);
    assert.match(skin.lichess.gapCss(64), /site-header-margin:64px/);
    assert.match(skin.chesscom.gapCss(64), /gutterBoardToTopPlayer:64px/);
});

test('a resting idle holds its first frame between plays', () => {
    const entry = { state: 'idle' }, clips = { idle: { frames: 10, cols: 5 } };
    const shown = (now, rest) => core.pickFrame(entry, clips, now, 100, 0, 0, rest).index;
    assert.deepEqual([shown(300, 0), shown(1300, 0)], [3, 3]);
    assert.deepEqual([shown(300, 3), shown(1300, 3), shown(3900, 3), shown(4300, 3)], [3, 0, 0, 3]);
});
