import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { unzipSync } from 'fflate';
import * as assets from '../assets.mjs';

const temporary = () => mkdtempSync(join(tmpdir(), 'chessderby-'));
const key = assets.keys('test-secret');

function fakeUnits(processed, ids) {
    const clip = name => ({ file: `${name}.webp`, frames: 2, cols: 2 });
    const state = (name, end) => ({ in: clip(`${name}-in`), out: clip(`${name}-out`), end, ...(end === 'hold' ? {} : { loop: clip(name) }) });
    const clips = { idle: clip('idle'), hover: state('hover', 'once'), drag: state('drag', 'hold'), attack: state('attack', 'loop') };
    for (const id of ids) {
        const folder = join(processed, 'units', id);
        mkdirSync(folder, { recursive: true });
        for (const name of ['idle', 'hover', 'hover-in', 'hover-out', 'drag-in', 'drag-out', 'attack', 'attack-in', 'attack-out', 'thumb']) writeFileSync(join(folder, `${name}.webp`), `${id} ${name}`);
        writeFileSync(join(folder, 'unit.json'), JSON.stringify({ id, name: `Unit ${id}`, fps: 15, cell: [300, 540], crop: [0, 0, 300, 540], plinth: null, clips }));
    }
}

const index = sprites => JSON.parse(assets.openFile(key, readFileSync(join(sprites, 'index.bin'))));

test('sprites are written encrypted under meaningless names, the same every time, and stale files go', () => {
    const root = temporary(), sprites = join(root, 'sprites');
    fakeUnits(root, ['1001-100101', 'pawn-white']);
    const built = assets.buildSprites(root, sprites, key);
    const names = readdirSync(sprites);
    assert.equal(names.length, built.files);
    assert.ok(names.every(name => /^([0-9a-f]{32}|index)\.bin$/.test(name)));
    assert.ok(names.every(name => !readFileSync(join(sprites, name)).includes('1001-100101')));
    const table = index(sprites);
    const unit = JSON.parse(assets.openFile(key, readFileSync(join(sprites, `${table.units['1001-100101'].unit}.bin`))));
    assert.equal(assets.openFile(key, readFileSync(join(sprites, `${unit.clips.idle.file}.bin`))).toString(), '1001-100101 idle');
    writeFileSync(join(sprites, 'stale.bin'), 'x');
    assets.buildSprites(root, sprites, key);
    assert.deepEqual(readdirSync(sprites).sort(), names.sort());
    assert.throws(() => assets.openFile(assets.keys('other'), readFileSync(join(sprites, 'index.bin'))));
});

test('the zip needs the password, and unpacking takes only sprite files', async () => {
    const root = temporary(), sprites = join(root, 'sprites'), zip = join(root, 'sprites.zip');
    fakeUnits(root, ['1001-100101']);
    assets.buildSprites(root, sprites, key);
    writeFileSync(join(sprites, 'note.txt'), 'not a sprite');
    await assets.packSprites(sprites, zip, key);
    await assert.rejects(assets.unpackSprites(zip, join(root, 'wrong'), assets.keys('other')));
    await assets.unpackSprites(zip, join(root, 'out'), key);
    assert.deepEqual(readdirSync(join(root, 'out')).sort(), readdirSync(sprites).filter(name => name.endsWith('.bin')).sort());
});

test('raw art, secrets and images are refused from commits', () => {
    assert.deepEqual(assets.forbidden(['app/page.tsx', 'extension/icons/16.png', 'media/chess-com.webp', '.env.example', 'lib/core.js']), []);
    const bad = ['model.fbx', 'clips/a.anim', 'pipeline/out/raw.zip', '.env', '.env.local', 'public/sprites/index.bin', 'pipeline/out/units/x/unit.json', 'docs/shot.png'];
    assert.deepEqual(assets.forbidden(bad), bad);
});

test('push and pull move the zip through an S3 style store, in parts, and pull skips what it has', async () => {
    const objects = new Map(), parts = [], seen = [];
    let held = 0;
    const server = createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        const url = new URL(request.url, 'http://x');
        seen.push(`${request.method} ${url.search.replace(/uploadId=[^&]+/, 'uploadId')}`);
        assert.match(request.headers.authorization, /^AWS4-HMAC-SHA256 /);
        if (request.headers['x-amz-storage-class']) assert.equal(request.headers['x-amz-storage-class'], 'STANDARD');
        if (request.method === 'DELETE') return response.writeHead(204).end();
        if (url.searchParams.has('list-type')) return response.end(`<Contents><Size>${held}</Size></Contents>`);
        if (request.method === 'GET' && url.searchParams.has('uploads')) return response.end('<Upload><Key>sprites.zip</Key><UploadId>old</UploadId></Upload>');
        if (request.method === 'POST' && url.searchParams.has('uploads')) return response.end('<UploadId>abc/1=</UploadId>');
        if (request.method === 'PUT' && url.searchParams.has('partNumber')) {
            parts[url.searchParams.get('partNumber') - 1] = body;
            return response.writeHead(200, { etag: `"p${parts.length}"` }).end();
        }
        if (request.method === 'POST') {
            objects.set(url.pathname, Buffer.concat(parts));
            return response.end('<ok/>');
        }
        if (request.method === 'PUT') objects.set(url.pathname, body);
        const object = objects.get(url.pathname);
        if (!object) return response.writeHead(404).end();
        response.writeHead(200, { etag: `"${object.length}"` }).end(request.method === 'GET' ? object : undefined);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${server.address().port}`;
    Object.assign(process.env, { R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET: `${address}/bucket/` });
    const root = temporary(), file = join(root, 'up.zip'), back = join(root, 'cache', 'down.zip');
    const data = Buffer.alloc(25, 'abcde');
    writeFileSync(file, data);
    try {
        await assets.push(file, 10);
        assert.deepEqual(seen, ['GET ?uploads', 'DELETE ?uploadId', 'GET ?list-type=2', 'POST ?uploads', 'PUT ?partNumber=1&uploadId', 'PUT ?partNumber=2&uploadId', 'PUT ?partNumber=3&uploadId', 'POST ?uploadId']);
        await assert.rejects(assets.push(file, 10, undefined, { ...assets.R2_LIMITS, upload: 20 }), /free tier/);
        held = assets.R2_LIMITS.stored - 10;
        await assert.rejects(assets.push(file, 10), /free tier/);
        await assert.rejects(assets.push(file, 10, undefined, { ...assets.R2_LIMITS, requests: 1 }), /Stopped after 1 R2 requests/);
        assert.equal(await assets.pull(back), true);
        assert.deepEqual(readFileSync(back), data);
        assert.equal(await assets.pull(back), false);
        process.env.R2_BUCKET = `${address}/empty`;
        await assert.rejects(assets.pull(back), /R2 answered 404/);
    } finally {
        server.close();
    }
});

test('the built extension hides the key and names, and a downloaded pack runs on a chess page', async () => {
    const root = temporary(), sprites = join(root, 'sprites');
    fakeUnits(root, ['1001-100101', 'pawn-white', 'pawn-black']);
    assets.buildSprites(root, sprites, key);
    const version = await assets.buildTemplate(key, index(sprites).version, root);
    assert.equal(JSON.parse(readFileSync(join(root, 'version.json'))).version, version);
    assert.equal(await assets.buildTemplate(key, index(sprites).version, root), version);
    const content = readFileSync(join(root, 'template', 'content.js'), 'utf8');
    for (const plain of [key.asset.toString('hex'), 'cg-board', 'assets/', 'AES-GCM', 'chessDerby']) assert.ok(!content.includes(plain), `${plain} is readable`);

    process.env.NEXT_PUBLIC_ASSET_KEY = key.asset.toString('hex');
    const fromDisk = async path => ({ ok: true, arrayBuffer: async () => new Uint8Array(readFileSync(join(root, path))).buffer, json: async () => JSON.parse(readFileSync(join(root, path))) });
    const original = globalThis.fetch;
    globalThis.fetch = fromDisk;
    globalThis.window = { location: { origin: 'https://derby.example' } };
    let pack;
    try {
        const { loadCatalog, buildPack } = await import('../../lib/catalog.ts');
        const selection = { name: 'Mine', white: { king: '1001-100101', pawn: 'pawn' }, black: { king: '1001-100101', pawn: 'pawn' } };
        for (const side of ['white', 'black']) for (const slot of ['queen', 'rookA', 'rookB', 'bishopA', 'bishopB', 'knightA', 'knightB']) selection[side][slot] = '1001-100101';
        pack = unzipSync(await buildPack(await loadCatalog(), selection, () => {}));
    } finally {
        globalThis.fetch = original;
    }
    for (const name of ['manifest.json', 'content.js', 'popup.js', 'popup.html', 'chessderby-config.json', 'assets/index.bin']) assert.ok(pack[name], name);

    const styles = [], asked = [], problems = [];
    const context = createContext({
        chrome: { runtime: { id: 'x', getURL: path => path }, storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } } },
        location: { hostname: 'lichess.org' }, window: { scrollBy() {}, innerHeight: 800 },
        fetch: async path => (asked.push(path), { ok: !!pack[path], arrayBuffer: async () => pack[path].slice().buffer }),
        document: { createElement: () => ({ remove() {} }), head: { appendChild: element => styles.push(element) }, querySelectorAll: () => [], querySelector: () => null,
            documentElement: { style: { setProperty() {}, removeProperty() {} } }, dispatchEvent() {} },
        console: { error: (...args) => problems.push(args.join(' ')) },
        crypto, atob, TextDecoder, Uint8Array, decodeURIComponent, performance, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
        setTimeout: (run, wait, ...args) => setTimeout(run, 50, ...args)
    });
    runInContext(Buffer.from(pack['content.js']).toString(), context);
    for (let tries = 0; tries < 100 && !styles.length; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(problems, []);
    assert.equal(asked[0], 'assets/index.bin');
    assert.equal(asked.length, 4, 'one still for each character is loaded up front');
    assert.ok(asked.every(path => pack[path]));
    assert.match(styles[0].textContent, /piece\.white\.king>canvas\.ca-sprite/);

    const said = [];
    const barred = createContext({ ...context, fetch: async () => { throw new Error('blocked by the page'); } });
    barred.chrome = { ...context.chrome, storage: { ...context.chrome.storage, local: { get: async () => ({}), set: async value => { said.push(...Object.values(value)); } } } };
    runInContext(Buffer.from(pack['content.js']).toString(), barred);
    for (let tries = 0; tries < 100 && said.length < 2; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(said.at(-1), 'lichess.org: the characters could not be loaded (assets/index.bin: blocked by the page)');

    const drawn = [], notices = [];
    const deaf = createContext({ ...context, document: { ...context.document, head: { appendChild: element => drawn.push(element) },
        createElement: () => ({ remove() {}, style: {} }), querySelector: () => ({}),
        documentElement: { ...context.document.documentElement, appendChild: element => notices.push(element) } } });
    deaf.chrome = { runtime: context.chrome.runtime, storage: { local: { get: () => new Promise(() => {}), set() { throw new Error('no storage'); } } } };
    runInContext(Buffer.from(pack['content.js']).toString(), deaf);
    for (let tries = 0; tries < 100 && !(drawn.length && notices.length); tries++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.match(drawn[0].textContent, /piece\.white\.king>canvas\.ca-sprite/, 'broken storage does not stop the characters');
    assert.match(notices[0].textContent, /^ChessDerby: /, 'nothing drawn on a board page is said on the page');
    rmSync(root, { recursive: true, force: true });
});
