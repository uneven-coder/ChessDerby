import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as sprites from '../sprites.mjs';

const temporary = () => mkdtempSync(join(tmpdir(), 'chessderby-'));
const names = count => Array.from({ length: count }, (_, i) => `f${String(i).padStart(4, '0')}.png`);
const has = (command, ...args) => {
    try {
        execFileSync(command, args, { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
};

test('a recording is cut into the way in, the second pass of the loop and the way out', () => {
    const clips = sprites.cut(names(32), { state: 'hover', entering: 10, looping: 8, leaving: 6 });
    assert.deepEqual([clips['hover-in'].length, clips.hover[0], clips.hover.length, clips['hover-out'].length], [10, 'f0018.png', 8, 6]);
    assert.deepEqual(Object.keys(sprites.cut(names(16), { state: 'drag', entering: 10, looping: 0, leaving: 6 })), ['drag-in', 'drag-out']);
    assert.deepEqual(sprites.cut(names(20), { state: 'idle', entering: 0, looping: 10, leaving: 0 }).idle, names(20).slice(10));
    assert.equal(sprites.recorded(names(20), { entering: 10, looping: 8, leaving: 6 }), false);
    assert.deepEqual(sprites.endsOf({ drag: { end: 'loop' } }, { hover: 'once', drag: 'hold', attack: 'loop' }), { hover: 'once', drag: 'loop', attack: 'loop' });
});

test('the newest recording of each state is cut into place, and a missing state is an error', () => {
    const renders = temporary(), frames = temporary();
    const record = (name, count) => {
        mkdirSync(join(renders, name));
        for (let i = 1; i <= count; i++) writeFileSync(join(renders, name, `x ${String(i).padStart(4, '0')}.png`), name);
    };
    record('Alpha - 1001-100101__idle_0_5_0 - 2026-01-01-10-00-00', 10);
    record('Alpha - 1001-100101__hover_4_5_3 - 2026-01-01-10-00-05', 17);
    record('Alpha - 1001-100101__hover_4_5_3 - 2026-01-01-11-00-05', 17);
    record('Alpha - 1001-100101__drag_4_0_3 - 2026-01-01-10-00-09', 7);
    assert.throws(() => sprites.cutUnit('1001-100101', renders, frames), /no attack recording/);
    record('Alpha - 1001-100101__attack_4_5_3 - 2026-01-01-10-00-08', 17);
    sprites.cutUnit('1001-100101', renders, frames);
    assert.equal(readdirSync(join(frames, '1001-100101')).length, 9);
    assert.match(readFileSync(join(frames, '1001-100101', 'hover-in', '0001.png'), 'utf8'), /11-00-05/);
});

test('the plan is rules: signature outfits, own gesture for hover, never two states of one family', () => {
    const parts = ['Start', 'Loop', 'End'].map(name => [name, name]);
    const set = (family, name, extra = {}) => ({ family, name, parts, ...extra });
    const dresses = list => list.map(([id, own]) => ({ id, name: `dress ${id}`, own }));
    const characters = [{ id: 1002, name: 'Beta', dresses: dresses([[1, false], [100201, true], [901002, true]]) }, { id: 1001, name: 'Alpha', dresses: dresses([[100101, true]]) },
        { id: 8029, name: 'Crowd', dresses: dresses([[802901, true]]) }];
    const shared = ['Hello', 'Hands up', 'Guard', 'Surprised'].flatMap(family => [set(family, '1'), set(family, '2'), set(family, '2-1')]);
    const config = { seed: 'test', hover: ['Hello'], drag: ['Hands up', 'Surprised'], attack: ['Guard', 'Surprised'], faces: { hover: {}, drag: {}, attack: {} }, overrides: {} };
    const own = [set('Alpha', 'Motion 2', { chara: 1001 })];
    const plan = sprites.buildPlan({ characters, shared, own, config });
    assert.deepEqual(Object.keys(plan), ['1001-100101', '1002-100201']);
    assert.equal(plan['1001-100101'].hover.cat, 'charaevent');
    assert.equal(plan['1002-100201'].hover.family, 'Hello');
    for (const unit of Object.values(plan)) assert.equal(new Set([unit.hover.family, unit.drag.family, unit.attack.family]).size, 3);
    const forced = sprites.buildPlan({ characters, shared, own, config: { ...config, overrides: { '1002-100201': { attack: { family: 'Guard', set: '2', face: 'Sad' } } } } });
    assert.equal(forced['1002-100201'].attack.face, 'Sad');
    const many = sprites.buildPlan({ characters: [{ id: 1003, name: 'Gamma', dresses: dresses([[100301, true], [100302, true], [100330, true]]) }], shared, own: [], config });
    assert.deepEqual(Object.keys(many), ['1003-100301', '1003-100302']);
    assert.equal(many['1003-100302'].outfits.length, 2);
    const skipped = sprites.buildPlan({ characters: [{ id: 1003, name: 'Gamma', dresses: dresses([[100301, true], [100302, true]]) }], shared, own: [], config: { ...config, skip: [100301] } });
    assert.deepEqual(Object.keys(skipped), ['1003-100302']);
});

test('options and times are read as written', () => {
    assert.deepEqual(sprites.parse(['--only', 'a,b', '--limit', '3', '--compose-only']).only, ['a', 'b']);
    assert.equal(sprites.parse([]).limit, Infinity);
    assert.deepEqual([sprites.duration(35), sprites.duration(250), sprites.duration(3900)], ['35s', '4m 10s', '1h 05m']);
});

test('the raw archive video gives back the very same pixels', { skip: !has('ffmpeg', '-version') && 'ffmpeg is not installed' }, async () => {
    const root = temporary(), frames = join(root, 'frames'), back = join(root, 'back');
    mkdirSync(frames);
    for (let i = 1; i <= 3; i++) {
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `nullsrc=s=64x32,format=rgba,geq=r='random(1)*255':g='random(2)*255':b=${i * 60}:a='X*4'`, '-frames:v', '1', join(frames, `000${i}.png`)]);
    }
    const pixels = folder => execFileSync('ffmpeg', ['-v', 'error', '-i', join(folder, '%04d.png'), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 24 });
    await sprites.encodeClip(frames, join(root, 'clip.mkv'), 15);
    await sprites.decodeClip(join(root, 'clip.mkv'), back);
    assert.ok(pixels(back).equals(pixels(frames)));
});

test('composing makes one sprite size, and leaves an unchanged unit alone', { skip: !has('python', '-c', 'import PIL') && 'Python with Pillow is not installed' }, () => {
    const root = temporary(), frames = join(root, 'frames'), processed = join(root, 'processed');
    const script = `
import sys, json
from pathlib import Path
from PIL import Image, ImageDraw
sys.path.insert(0, "pipeline")
import compose
frames, processed = Path(sys.argv[1]), Path(sys.argv[2])
for clip in compose.clips_needed({"hover": "once", "drag": "hold", "attack": "loop"}):
    (frames / "u" / clip).mkdir(parents=True)
    for n in range(1, 3):
        image = Image.new("RGBA", (360, 576))
        ImageDraw.Draw(image).rectangle((140, 100 + n, 220, 500), fill=(200, 80, 120, 255))
        image.save(frames / "u" / clip / f"{n:04d}.png")
unit = {"name": "Test", "ends": {"hover": "once", "drag": "hold", "attack": "loop"}}
print(compose.compose("u", frames, processed, unit=unit), compose.compose("u", frames, processed, unit=unit))
`;
    assert.equal(execFileSync('python', ['-c', script, frames, processed], { encoding: 'utf8' }).trim(), 'True False');
    const unit = JSON.parse(readFileSync(join(processed, 'units', 'u', 'unit.json'), 'utf8'));
    assert.deepEqual(unit.cell, [300, 540]);
    assert.equal(unit.source, 360);
    assert.ok(unit.crop[2] <= 300 && unit.crop[3] <= 540);
    assert.equal(unit.clips.drag.loop, undefined);
    assert.ok(readdirSync(join(processed, 'units', 'u')).includes('thumb.webp'));
});
