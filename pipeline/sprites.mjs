import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { OUT, ROOT, buildSprites, keys, loadEnv, readZip, writeZip, zipNames } from './assets.mjs';

const run = promisify(execFile);
const HERE = join(ROOT, 'pipeline');
const STATES = ['hover', 'drag', 'attack'];
const PAWNS = ['pawn-white', 'pawn-black'];
const FRAMES = join(OUT, 'frames');
const STAGING = join(OUT, 'raw');
const ARCHIVE = join(OUT, 'raw.zip');
const CORES = availableParallelism();
const renderFolder = () => process.env.UMASTUDIO_RENDERS || join(homedir(), 'Pictures', 'UmaStudio', 'renders');
const python = () => process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const settings = () => read(join(HERE, 'settings.json'));

export const endsOf = (unit, ends) => Object.fromEntries(STATES.map(state => [state, unit.ends?.[state] ?? unit[state]?.end ?? ends[state]]));

export const clipsNeeded = ends => ['idle', ...STATES.flatMap(state => [`${state}-in`, `${state}-out`, ...(ends[state] === 'hold' ? [] : [state])])];

export function recordingsOf(id, renders = renderFolder()) {
    if (!existsSync(renders)) return [];
    const pattern = new RegExp(` - ${id}__(idle|hover|drag|attack)_(\\d+)_(\\d+)_(\\d+) - (.*)$`);
    return readdirSync(renders, { withFileTypes: true }).flatMap(entry => {
        const found = entry.isDirectory() && pattern.exec(entry.name);
        return found ? [{ state: found[1], entering: Number(found[2]), looping: Number(found[3]), leaving: Number(found[4]), when: found[5], path: join(renders, entry.name) }] : [];
    }).sort((a, b) => b.when.localeCompare(a.when, undefined, { numeric: true }));
}

export function cut(frames, { state, entering, looping, leaving }) {
    if (state === 'idle') return { idle: frames.slice(looping, 2 * looping) };
    const clips = { [`${state}-in`]: frames.slice(0, entering), [`${state}-out`]: frames.slice(frames.length - leaving) };
    if (looping) clips[state] = frames.slice(entering + looping, entering + 2 * looping);
    return clips;
}

export const recorded = (frames, { entering, looping, leaving }) => frames.length >= entering + 2 * looping + leaving - 3;

const pngs = folder => (existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.png')).sort() : []);

export function cutUnit(id, renders = renderFolder(), frames = FRAMES) {
    const newest = new Map();
    for (const recording of recordingsOf(id, renders)) if (!newest.has(recording.state)) newest.set(recording.state, recording);
    for (const state of ['idle', ...STATES]) if (!newest.has(state)) throw new Error(`no ${state} recording`);
    rmSync(join(frames, id), { recursive: true, force: true });
    for (const recording of newest.values()) {
        const names = pngs(recording.path);
        if (!recorded(names, recording)) throw new Error(`the ${recording.state} recording is incomplete`);
        for (const [clip, picked] of Object.entries(cut(names, recording))) {
            mkdirSync(join(frames, id, clip), { recursive: true });
            picked.forEach((name, index) => copyFileSync(join(recording.path, name), join(frames, id, clip, `${String(index + 1).padStart(4, '0')}.png`)));
        }
    }
}

export const encodeClip = (frames, video, fps) => run('ffmpeg', ['-v', 'error', '-y', '-framerate', String(fps), '-i', join(frames, '%04d.png'),
    '-filter_complex', '[0:v]format=rgba,split[c][a];[c]format=rgb24[cc];[a]alphaextract,format=gbrp,format=rgb24[aa];[cc][aa]hstack',
    '-c:v', 'libx264rgb', '-qp', '0', '-preset', 'veryfast', video]);

export async function decodeClip(video, frames) {
    mkdirSync(frames, { recursive: true });
    await run('ffmpeg', ['-v', 'error', '-y', '-i', video, '-filter_complex',
        '[0:v]split[l][r];[l]crop=iw/2:ih:0:0[c];[r]crop=iw/2:ih:iw/2:0,format=gbrp,extractplanes=g[a];[c][a]alphamerge,format=rgba',
        '-fps_mode', 'passthrough', join(frames, '%04d.png')]);
}

function limiter(size) {
    let running = 0;
    const waiting = [];
    return async work => {
        while (running >= size) await new Promise(next => waiting.push(next));
        running++;
        try {
            return await work();
        } finally {
            running--;
            waiting.shift()?.();
        }
    };
}

const video = limiter(Math.max(2, Math.floor(CORES / 4)));

async function archiveUnit(id, fps) {
    rmSync(join(STAGING, id), { recursive: true, force: true });
    mkdirSync(join(STAGING, id), { recursive: true });
    const done = await Promise.allSettled(readdirSync(join(FRAMES, id)).map(clip => video(() => encodeClip(join(FRAMES, id, clip), join(STAGING, id, `${clip}.mkv`), fps))));
    const failed = done.find(result => result.status === 'rejected');
    if (!failed) return;
    rmSync(join(STAGING, id), { recursive: true, force: true });
    throw failed.reason;
}

async function mergeArchive(password) {
    const staged = existsSync(STAGING) ? readdirSync(STAGING).flatMap(id => readdirSync(join(STAGING, id)).map(clip => ({ id, name: `${id}/${clip}`, path: join(STAGING, id, clip) }))) : [];
    if (!staged.length) return;
    const replaced = new Set(staged.map(entry => entry.id));
    async function* entries() {
        if (existsSync(ARCHIVE)) yield* readZip(ARCHIVE, password, name => !replaced.has(name.split('/')[0]));
        yield* staged;
    }
    await writeZip(`${ARCHIVE}.next`, entries(), password);
    renameSync(`${ARCHIVE}.next`, ARCHIVE);
    rmSync(STAGING, { recursive: true, force: true });
}

async function restoreUnit(id, password) {
    const temporary = join(OUT, 'restore', id);
    const videos = existsSync(join(STAGING, id)) ? readdirSync(join(STAGING, id)).map(name => [name, join(STAGING, id, name)]) : [];
    if (!videos.length) {
        mkdirSync(temporary, { recursive: true });
        for await (const { name, data } of readZip(ARCHIVE, password, name => name.startsWith(`${id}/`))) {
            const file = name.slice(id.length + 1);
            writeFileSync(join(temporary, file), data);
            videos.push([file, join(temporary, file)]);
        }
    }
    rmSync(join(FRAMES, id), { recursive: true, force: true });
    await Promise.all(videos.map(([name, path]) => video(() => decodeClip(path, join(FRAMES, id, name.replace(/\.mkv$/, ''))))));
    rmSync(temporary, { recursive: true, force: true });
}

function widthOf(folder) {
    const [first] = pngs(folder);
    if (!first) return 0;
    const header = Buffer.alloc(24);
    const file = openSync(join(folder, first), 'r');
    readSync(file, header, 0, 24, 0);
    closeSync(file);
    return header.readUInt32BE(16);
}

export function motionsFor(units, config) {
    const pieces = Object.fromEntries(units.map(unit => [unit.id, { name: unit.name, chara: unit.chara, dress: unit.dress,
        ...Object.fromEntries(STATES.map(state => [state, { ...unit[state], ...(unit.ends?.[state] ? { end: unit.ends[state] } : {}) }])) }]));
    return { fps: config.fps, blend: config.blend, speed: config.speed, frame: config.frame, ends: config.ends, pieces };
}

const hash = text => parseInt(createHash('sha1').update(text).digest('hex').slice(0, 8), 16);
const full = set => ['Start', 'Loop', 'End'].every(part => set.parts.some(([name]) => name === part));
const usable = set => full(set) && !/-/.test(set.name);
const OUTFITS = 2;
const DEFAULT_FACE = { hover: 'Smile', drag: 'Surprised', attack: 'Troubled' };

export function buildPlan({ characters, shared, own, config }) {
    const units = characters.filter(({ id }) => (id >= 1000 && id < 8000) || (id >= 9000 && id < 10000)).flatMap(character => {
        const own = character.dresses.filter(dress => dress.own && !config.skip?.includes(dress.id));
        const racing = own.filter(dress => dress.id < 900000);
        const dresses = (racing.length ? racing : own).slice(0, OUTFITS);
        const signature = dresses[0];
        return signature ? [{ id: `${character.id}-${signature.id}`, chara: character.id, dress: signature.id, name: character.name, outfit: signature.name,
            outfits: dresses.map(dress => ({ dress: dress.id, name: dress.name })) }] : [];
    }).sort((a, b) => a.chara - b.chara);
    const pools = Object.fromEntries(STATES.map(state => {
        const order = set => hash(`${config.seed}:${state}:${set.family} ${set.name}`);
        return [state, shared.filter(set => config[state].includes(set.family) && usable(set)).sort((a, b) => order(a) - order(b) || (a.family + a.name).localeCompare(b.family + b.name))];
    }));
    const plan = {};
    units.forEach((unit, index) => {
        const gestures = own.filter(set => set.chara === unit.chara && usable(set) && (/^motion/i.test(set.family) || /^motion/i.test(set.name)));
        const choice = {};
        if (gestures.length) {
            const set = gestures[hash(`${config.seed}:hover:${unit.id}`) % gestures.length];
            choice.hover = { cat: 'charaevent', family: set.family, set: set.name, face: config.faces.hover[set.family] ?? DEFAULT_FACE.hover };
        }
        for (const state of STATES.filter(state => !choice[state])) {
            const pool = pools[state];
            const taken = new Set(Object.values(choice).map(entry => entry.family));
            let step = 0;
            while (step < pool.length && taken.has(pool[(index + step) % pool.length].family)) step++;
            const set = pool[(index + (step < pool.length ? step : 0)) % pool.length];
            choice[state] = { cat: 'event', family: set.family, set: set.name, face: config.faces[state][set.family] ?? DEFAULT_FACE[state] };
        }
        const { ends, ...override } = config.overrides?.[unit.id] ?? {};
        for (const state of STATES) if (override[state]) choice[state] = { cat: 'event', ...override[state] };
        plan[unit.id] = { ...unit, ...choice, ...(ends ? { ends } : {}) };
        for (const outfit of unit.outfits) {
            if (outfit.dress === unit.dress) continue;
            plan[`${unit.chara}-${outfit.dress}`] = { ...plan[unit.id], id: `${unit.chara}-${outfit.dress}`, dress: outfit.dress, outfit: outfit.name };
        }
    });
    return plan;
}

export function duration(seconds) {
    if (!Number.isFinite(seconds)) return '?';
    const s = Math.round(seconds);
    const pad = value => String(value).padStart(2, '0');
    return s >= 3600 ? `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m` : s >= 60 ? `${Math.floor(s / 60)}m ${pad(s % 60)}s` : `${s}s`;
}

function progressBar(total, width = 28) {
    const start = Date.now();
    let printed = 0;
    const state = { done: 0, recorded: 0, failed: 0, note: '' };
    const draw = () => {
        const elapsed = (Date.now() - start) / 1000;
        const filled = Math.round((width * state.done) / Math.max(1, total));
        const made = state.done - state.failed;
        const left = made ? duration((elapsed / made) * (total - state.done)) : '?';
        const line = `[${'#'.repeat(filled)}${'-'.repeat(width - filled)}] ${state.done}/${total} sprites  ${state.recorded ? `${state.recorded} recorded  ` : ''}${state.failed ? `${state.failed} failed  ` : ''}${duration(elapsed)}, ${left} left  ${state.note}`;
        if (process.stdout.isTTY) process.stdout.write(`\r\x1b[K${line.slice(0, (process.stdout.columns || 120) - 1)}`);
        else if (Date.now() - printed > 30000 || state.done === total) {
            printed = Date.now();
            process.stdout.write(`${line}\n`);
        }
    };
    const timer = setInterval(draw, 1000);
    draw();
    const log = text => {
        process.stdout.write(`${process.stdout.isTTY ? '\r\x1b[K' : ''}${text}\n`);
        draw();
    };
    return { state, draw, log, finish() { clearInterval(timer); draw(); if (process.stdout.isTTY) process.stdout.write('\n'); } };
}

function blender() {
    if (process.env.BLENDER) return process.env.BLENDER;
    const folder = 'C:/Program Files/Blender Foundation';
    const found = existsSync(folder) ? readdirSync(folder).sort().map(name => join(folder, name, 'blender.exe')).filter(existsSync).at(-1) : null;
    if (found) return found;
    try {
        execFileSync('blender', ['--version'], { stdio: 'ignore' });
        return 'blender';
    } catch {
        return null;
    }
}

async function studio(port, path) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`).catch(() => null);
    if (!response?.ok) throw new Error(`UmaStudio is not answering on port ${port}: start it (or pass --port), or use --compose-only.`);
    return response.json();
}

async function writePlan(port) {
    const { charas } = await studio(port, '/api/charas');
    const library = async cat => (await studio(port, `/api/library?${new URLSearchParams({ cat, n: 100000, mirror: '0' })}`)).items;
    const [events, own] = await Promise.all([library('event'), library('charaevent')]);
    const units = buildPlan({ characters: charas, shared: events.filter(set => !set.chara), own: own.filter(set => set.chara), config: settings() });
    writeFileSync(join(HERE, 'plan.json'), JSON.stringify({ source: { characters: charas.length }, units }, null, 1) + '\n');
    console.log(`plan: ${Object.keys(units).length} characters and outfits`);
}

/** Records on `pages` UmaStudio pages at once, each taking the next character when free; a failed one is tried once more. */
async function record(units, config, options, onReady, onDone) {
    const executablePath = options.chrome || process.env.CHROME || CHROME.find(existsSync);
    if (!executablePath) throw new Error('Chrome was not found: pass --chrome <path> or set CHROME.');
    const { default: puppeteer } = await import('puppeteer-core');
    const browser = await puppeteer.launch({ executablePath, headless: !options.show, protocolTimeout: 0, defaultViewport: { width: 1280, height: 900 },
        args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'] });
    try {
        const source = `const MOTIONS = ${JSON.stringify(motionsFor(units, config))};\n${readFileSync(join(HERE, 'capture.js'), 'utf8')}\nwindow.captureOne = captureOne;`;
        const open = async () => {
            const page = await (await browser.createBrowserContext()).newPage();
            await page._client().send('Network.disable').catch(() => {});
            const icons = await page.createCDPSession();
            icons.on('Fetch.requestPaused', ({ requestId }) => icons.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => {}));
            await icons.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/icon/*' }] });
            await page.goto(`http://127.0.0.1:${options.port}/`, { waitUntil: 'load', timeout: 120000 });
            for (let tries = 1; ; tries++) {
                try {
                    await page.waitForFunction('window.studio && window.studio.charas && window.studio.charas.length', { timeout: 30000, polling: 500 });
                    break;
                } catch (error) {
                    if (tries === 3) {
                        await page.browserContext().close().catch(() => {});
                        throw error;
                    }
                    await page.reload({ waitUntil: 'load', timeout: 120000 });
                }
            }
            await page.evaluate(`(0, eval)(${JSON.stringify(source)})`);
            return page;
        };
        const attempt = (page, id) => page.evaluate(unit => window.captureOne(unit).then(() => null, error => error.message), id).catch(error => error.message);
        const queue = units.map(unit => unit.id);
        const lane = async () => {
            let page = null;
            for (let id = queue.shift(); id; id = queue.shift()) {
                const errors = [];
                while (errors.length < 2) {
                    let error;
                    try {
                        if (!page || page.isClosed()) page = await open();
                        onReady();
                        error = await attempt(page, id);
                    } catch (problem) {
                        error = problem.message;
                    }
                    if (!error) break;
                    errors.push(error);
                }
                onDone(id, errors.length < 2 ? null : [...new Set(errors)].join('; then '));
            }
        };
        await Promise.all(Array.from({ length: Math.max(1, Math.min(options.pages, units.length)) }, lane));
    } finally {
        await browser.close();
    }
}

export function parse(argv) {
    const value = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
    const flag = name => argv.includes(name);
    return { only: value('--only', null)?.split(','), limit: Number(value('--limit', Infinity)), redo: flag('--redo'), composeOnly: flag('--compose-only'), plan: flag('--plan'),
        keep: flag('--keep-frames'), show: flag('--show'), pages: Number(value('--pages', 6)), compose: Number(value('--compose', Math.max(2, Math.floor(CORES / 4)))),
        port: value('--port', process.env.UMASTUDIO_PORT || '27620'), chrome: value('--chrome', null) };
}

async function main(argv) {
    loadEnv();
    const options = parse(argv);
    if (options.plan) return writePlan(options.port);
    const key = keys();
    const config = settings();
    const plan = read(join(HERE, 'plan.json')).units;
    const [frameWidth, frameHeight] = config.frame.split('x').map(Number);
    mkdirSync(FRAMES, { recursive: true });

    const archived = new Set([...(await zipNames(ARCHIVE)).map(name => name.split('/')[0]), ...(existsSync(STAGING) ? readdirSync(STAGING) : [])]);
    const ready = (id, width) => clipsNeeded(endsOf(plan[id] ?? {}, config.ends)).every(clip => {
        const found = widthOf(join(FRAMES, id, clip));
        return width ? found >= width : found > 0;
    });
    const current = id => {
        const file = join(OUT, 'units', id, 'unit.json');
        if (!existsSync(file)) return false;
        const unit = read(file);
        return unit.cell?.[0] === config.sprite && unit.source >= frameWidth;
    };

    const wanted = [...Object.keys(plan), ...PAWNS].filter(id => !options.only || options.only.includes(id));
    const todo = wanted.filter(id => options.redo || options.composeOnly || !current(id))
        .filter(id => !options.composeOnly || ready(id) || archived.has(id))
        .slice(0, options.limit);
    const toRecord = [], toRender = [], toCompose = [];
    const engine = options.composeOnly ? null : blender();
    for (const id of todo) {
        if (PAWNS.includes(id)) {
            if (engine && (options.redo || !ready(id, frameWidth))) toRender.push(id);
            else if (ready(id)) toCompose.push({ id });
        } else if (options.composeOnly) toCompose.push({ id, restore: !ready(id) });
        else if (!options.redo && ready(id, frameWidth)) toCompose.push({ id, fresh: !archived.has(id) });
        else if (!options.redo && archived.has(id)) toCompose.push({ id, restore: true });
        else toRecord.push(id);
    }
    const total = toRecord.length + toRender.length + toCompose.length;
    console.log(total ? `${total} sprites to make (${toRecord.length} to record, ${wanted.length - total} already done)` : 'every sprite is up to date');
    if (toRecord.length) await studio(options.port, '/api/charas');

    const failures = [];
    if (total) {
        const bar = progressBar(total);
        const fail = (id, why) => {
            failures.push(`${id}: ${why}`);
            bar.state.failed++;
            bar.state.done++;
            bar.log(`failed: ${id}: ${why}`);
        };
        const queue = [...toCompose];
        let feeding = true;
        const worker = async () => {
            while (feeding || queue.length) {
                const job = queue.shift();
                if (!job) {
                    await new Promise(next => setTimeout(next, 500));
                    continue;
                }
                const { id } = job;
                try {
                    if (job.render) {
                        bar.state.note = `drawing ${id}`;
                        rmSync(join(FRAMES, id), { recursive: true, force: true });
                        await run(engine, ['--background', '--disable-autoexec', '--factory-startup', '--python', join(HERE, 'pawn.py'), '--',
                            id.slice(5), join(FRAMES, id), String(frameWidth), String(frameHeight), String(config.fps)], { maxBuffer: 1 << 28 });
                    }
                    if (job.restore) await restoreUnit(id, key.zip);
                    if (job.fresh) await archiveUnit(id, config.fps);
                    bar.state.note = `composing ${plan[id]?.name ?? id}`;
                    const threads = String(Math.ceil(CORES / Math.min(options.compose, total)));
                    await run(python(), [join(HERE, 'compose.py'), id, '--threads', threads, ...(options.redo ? ['--force'] : [])], { maxBuffer: 1 << 24 }).catch(error => {
                        throw new Error(/^FAIL \S+ (.*)$/m.exec(error.stdout)?.[1] ?? error.message);
                    });
                    if (!options.keep && (job.fresh || job.restore || job.render)) rmSync(join(FRAMES, id), { recursive: true, force: true });
                    bar.state.done++;
                } catch (error) {
                    fail(id, error.message);
                }
                bar.draw();
            }
        };
        queue.push(...toRender.map(id => ({ id, render: true })));
        const workers = Array.from({ length: Math.max(1, options.compose) }, worker);
        try {
            if (toRecord.length) {
                const since = Date.now() - 1000;
                bar.state.note = 'opening UmaStudio';
                await record(toRecord.map(id => plan[id]), config, options, () => { bar.state.note = 'recording'; }, (id, error) => {
                    if (error) return fail(id, error);
                    try {
                        cutUnit(id);
                        if (!options.keep) for (const { path } of recordingsOf(id)) if (statSync(path).mtimeMs >= since) rmSync(path, { recursive: true, force: true });
                        bar.state.recorded++;
                        queue.push({ id, fresh: true });
                    } catch (problem) {
                        fail(id, problem.message);
                    }
                });
            }
        } finally {
            feeding = false;
            await Promise.all(workers);
            bar.state.note = 'done';
            bar.finish();
        }
    }

    if (existsSync(STAGING)) console.log('adding the raw recordings to pipeline/out/raw.zip');
    await mergeArchive(key.zip);
    const units = join(OUT, 'units');
    if (existsSync(units)) {
        for (const id of readdirSync(units)) if (!plan[id] && !PAWNS.includes(id)) rmSync(join(units, id), { recursive: true, force: true });
        const built = buildSprites(OUT, join(ROOT, 'public', 'sprites'), key);
        console.log(`site sprites: ${built.units} units, ${built.files} files (run "npm run sprites:push" to upload)`);
    }
    if (failures.length) {
        console.log(`\n${failures.length} failed (run again to retry):\n  ${failures.join('\n  ')}`);
        process.exitCode = 1;
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2)).catch(error => {
        console.error(error.message);
        process.exit(1);
    });
}
