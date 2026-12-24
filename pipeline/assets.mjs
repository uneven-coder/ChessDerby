import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, openAsBlob, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { BlobReader, Reader, Uint8ArrayWriter, ZipReader, ZipWriter, configure } from '@zip.js/zip.js';

configure({ useWebWorkers: false });

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = join(ROOT, 'pipeline', 'out');
/** Keeps R2 in its free tier (10 GB, 1M writes and 10M reads a month): the largest upload, the most the bucket may hold while uploading, and requests per run. */
export const R2_LIMITS = Object.freeze({ upload: 4e9, stored: 9e9, requests: 200 });
const PART_BYTES = 64 * 1024 * 1024;
const SPRITE_NAME = /^([0-9a-f]{32}|index)\.bin$/;
const RAW_FILES = /\.(blend\d?|fbx|glb|gltf|obj|usd[acz]?|unity3d|assetbundle|pmx|pmd|vmd|anim|psd|mkv|mp4|webm|zip)$/i;

const sha = data => createHash('sha256').update(data).digest();
const json = path => JSON.parse(readFileSync(path, 'utf8'));

export function loadEnv() {
    const file = join(ROOT, '.env');
    if (existsSync(file)) process.loadEnvFile(file);
}

export function keys(secret = process.env.ARCHIVE_KEY) {
    if (!secret) throw new Error('ARCHIVE_KEY is not set: run "npm run setup", or add it to the environment.');
    return { asset: sha(`asset:${secret}`), name: sha(`name:${secret}`), zip: sha(`zip:${secret}`).toString('hex') };
}

export function sealFile({ asset, name }, data) {
    const mac = label => createHmac('sha256', name).update(label).update(data).digest();
    const iv = mac('iv:').subarray(0, 12);
    const cipher = createCipheriv('aes-256-gcm', asset, iv);
    return { id: mac('name:').toString('hex').slice(0, 32), bytes: Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]) };
}

export function openFile({ asset }, data) {
    const decipher = createDecipheriv('aes-256-gcm', asset, data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]);
}

export function buildSprites(processed, out, key) {
    const folder = join(processed, 'units');
    const ids = existsSync(folder) ? readdirSync(folder).filter(id => !id.endsWith('.new') && existsSync(join(folder, id, 'unit.json')) && json(join(folder, id, 'unit.json')).clips).sort() : [];
    if (!ids.length) throw new Error(`No sprites in ${folder}: run "npm run sprites" first.`);
    mkdirSync(out, { recursive: true });
    const used = new Set(['index.bin']);
    const put = data => {
        const { id, bytes } = sealFile(key, data);
        if (!used.has(`${id}.bin`)) writeFileSync(join(out, `${id}.bin`), bytes);
        used.add(`${id}.bin`);
        return id;
    };
    const units = {};
    for (const id of ids) {
        const unit = json(join(folder, id, 'unit.json'));
        const seal = value => {
            if (value?.file) value.file = put(readFileSync(join(folder, id, value.file)));
            else if (value && typeof value === 'object') Object.values(value).forEach(seal);
        };
        seal(unit.clips);
        const thumb = join(folder, id, 'thumb.webp');
        const { name, outfit, outfits, chara, dress, fps, cell, crop, plinth, clips } = unit;
        units[id] = { id, name, outfit, outfits, chara, dress, cell, plinth, unit: put(Buffer.from(JSON.stringify({ id, fps, cell, crop, plinth, clips }))),
            thumb: existsSync(thumb) ? put(readFileSync(thumb)) : undefined };
    }
    const version = sha(JSON.stringify(units)).toString('hex').slice(0, 12);
    writeFileSync(join(out, 'index.bin'), sealFile(key, Buffer.from(JSON.stringify({ version, units }))).bytes);
    for (const file of readdirSync(out)) if (!used.has(file)) rmSync(join(out, file));
    return { version, units: ids.length, files: used.size };
}

export async function writeZip(file, entries, password) {
    mkdirSync(dirname(file), { recursive: true });
    const zip = new ZipWriter(Writable.toWeb(createWriteStream(`${file}.part`)), { password, encryptionStrength: 3, level: 0, zip64: true });
    for await (const { name, path, data } of entries) await zip.add(name, new BlobReader(path ? await openAsBlob(path) : new Blob([data])));
    await zip.close();
    renameSync(`${file}.part`, file);
}

/** A zip read straight from disk: Node's file Blob reports the wrong size past 4 GB. */
class DiskReader extends Reader {
    constructor(handle, size) {
        super();
        this.handle = handle;
        this.size = size;
    }

    async readUint8Array(offset, length) {
        const data = new Uint8Array(Math.max(0, Math.min(length, this.size - offset)));
        for (let read = 0; read < data.length;) read += (await this.handle.read(data, read, data.length - read, offset + read)).bytesRead;
        return data;
    }
}

export async function* readZip(file, password, wanted = () => true) {
    const handle = await open(file);
    const zip = new ZipReader(new DiskReader(handle, (await handle.stat()).size));
    try {
        for (const entry of await zip.getEntries()) {
            if (entry.directory || !wanted(entry.filename)) continue;
            yield { name: entry.filename, data: await entry.getData(new Uint8ArrayWriter(), { password }) };
        }
    } finally {
        await zip.close();
        await handle.close();
    }
}

export async function zipNames(file) {
    if (!existsSync(file)) return [];
    const handle = await open(file);
    const zip = new ZipReader(new DiskReader(handle, (await handle.stat()).size));
    try {
        return (await zip.getEntries()).map(entry => entry.filename);
    } finally {
        await zip.close();
        await handle.close();
    }
}

export const packSprites = (folder, file, key) => writeZip(file, readdirSync(folder).filter(name => SPRITE_NAME.test(name)).map(name => ({ name, path: join(folder, name) })), key.zip);

export async function unpackSprites(file, folder, key) {
    const next = `${folder}.new`;
    rmSync(next, { recursive: true, force: true });
    mkdirSync(next, { recursive: true });
    for await (const { name, data } of readZip(file, key.zip, name => SPRITE_NAME.test(name))) writeFileSync(join(next, name), data);
    rmSync(folder, { recursive: true, force: true });
    renameSync(next, folder);
}

async function bucket(limits) {
    const { R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = process.env;
    const missing = Object.entries({ R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET }).filter(([, value]) => !value).map(([name]) => name);
    if (missing.length) throw new Error(`Set these in .env (or the environment) to use R2: ${missing.join(', ')}`);
    const url = R2_BUCKET.replace(/\/+$/, '');
    if (!URL.canParse(url) || new URL(url).pathname === '/') throw new Error('R2_BUCKET must be the bucket\'s S3 API address, ending in its name: https://<account id>.r2.cloudflarestorage.com/<bucket>');
    const { AwsClient } = await import('aws4fetch');
    const client = new AwsClient({ accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto', retries: 3 });
    let used = 0;
    return async (path, init) => {
        if (++used > limits.requests) throw new Error(`Stopped after ${limits.requests} R2 requests, to stay inside the free tier.`);
        const response = await client.fetch(url + path, init);
        if (!response.ok) throw new Error(`R2 answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
        return response;
    };
}

async function stored(request) {
    let total = 0, token = '';
    do {
        const list = await (await request(`?list-type=2${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`)).text();
        for (const [, size] of list.matchAll(/<Size>(\d+)<\/Size>/g)) total += Number(size);
        token = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(list)?.[1] ?? '';
    } while (token);
    return total;
}

async function abandonUploads(request) {
    const list = await (await request('?uploads')).text();
    for (const [, upload] of list.matchAll(/<Upload>([\s\S]*?)<\/Upload>/g)) {
        const id = /<UploadId>([^<]+)<\/UploadId>/.exec(upload)?.[1];
        if (id && upload.includes('<Key>sprites.zip</Key>')) await request(`/sprites.zip?uploadId=${encodeURIComponent(id)}`, { method: 'DELETE' });
    }
}

const gigabytes = bytes => `${(bytes / 1e9).toFixed(2)} GB`;

export async function push(file, partBytes = PART_BYTES, report = () => {}, limits = R2_LIMITS) {
    const blob = await openAsBlob(file);
    if (blob.size > limits.upload) throw new Error(`Not uploaded: the zip is ${gigabytes(blob.size)} and the limit is ${gigabytes(limits.upload)}, to stay inside the R2 free tier.`);
    const request = await bucket(limits);
    await abandonUploads(request);
    const held = await stored(request);
    if (held + blob.size > limits.stored) throw new Error(`Not uploaded: the bucket holds ${gigabytes(held)}, and ${gigabytes(blob.size)} more would pass ${gigabytes(limits.stored)} of the 10 GB free tier.`);
    const standard = { 'x-amz-storage-class': 'STANDARD' };
    if (blob.size <= partBytes) {
        await request('/sprites.zip', { method: 'PUT', headers: standard, body: new Uint8Array(await blob.arrayBuffer()) });
        return report(1);
    }
    const upload = /<UploadId>([^<]+)<\/UploadId>/.exec(await (await request('/sprites.zip?uploads', { method: 'POST', headers: standard })).text())?.[1];
    if (!upload) throw new Error('R2 did not start the upload.');
    const id = encodeURIComponent(upload);
    try {
        const parts = [];
        const count = Math.ceil(blob.size / partBytes);
        for (let n = 1; n <= count; n++) {
            const body = new Uint8Array(await blob.slice((n - 1) * partBytes, n * partBytes).arrayBuffer());
            const response = await request(`/sprites.zip?partNumber=${n}&uploadId=${id}`, { method: 'PUT', body });
            parts.push(`<Part><PartNumber>${n}</PartNumber><ETag>${response.headers.get('etag')}</ETag></Part>`);
            report(n / count);
        }
        const done = await (await request(`/sprites.zip?uploadId=${id}`, { method: 'POST', body: `<CompleteMultipartUpload>${parts.join('')}</CompleteMultipartUpload>` })).text();
        if (done.includes('<Error>')) throw new Error(`R2 could not finish the upload: ${done.slice(0, 300)}`);
    } catch (error) {
        await request(`/sprites.zip?uploadId=${id}`, { method: 'DELETE' }).catch(() => {});
        throw error;
    }
}

export async function pull(file, limits = R2_LIMITS) {
    const request = await bucket(limits);
    const tag = (await request('/sprites.zip', { method: 'HEAD' })).headers.get('etag') ?? '';
    if (existsSync(file) && existsSync(`${file}.etag`) && readFileSync(`${file}.etag`, 'utf8') === tag) return false;
    mkdirSync(dirname(file), { recursive: true });
    await pipeline(Readable.fromWeb((await request('/sprites.zip')).body), createWriteStream(`${file}.part`));
    renameSync(`${file}.part`, file);
    writeFileSync(`${file}.etag`, tag);
    return true;
}

export async function buildTemplate(key, spritesVersion, out = join(ROOT, 'public')) {
    const { build } = await import('esbuild');
    const { default: obfuscator } = await import('javascript-obfuscator');
    const extension = join(ROOT, 'extension');
    const template = join(out, 'template');
    const bundles = await Promise.all(['content.js', 'popup.js'].map(async name => {
        const result = await build({ entryPoints: [join(extension, name)], bundle: true, minify: true, write: false, format: 'iife', target: 'chrome116',
            logLevel: 'warning', legalComments: 'none', define: { __ASSET_KEY__: JSON.stringify(key.asset.toString('hex')) } });
        return { name, code: result.outputFiles[0].text };
    }));
    const copied = ['manifest.json', 'popup.html', 'CREDITS.md', 'icons/16.png', 'icons/32.png', 'icons/48.png', 'icons/128.png'];
    const version = sha(bundles.map(item => item.code).join('') + copied.map(name => sha(readFileSync(join(extension, name))).toString('hex')).join('') + spritesVersion).toString('hex').slice(0, 12);

    rmSync(template, { recursive: true, force: true });
    mkdirSync(join(template, 'icons'), { recursive: true });
    for (const name of copied) copyFileSync(join(extension, name), join(template, name));
    for (const { name, code } of bundles) {
        writeFileSync(join(template, name), obfuscator.obfuscate(code, {
            compact: true, target: 'browser-no-eval', identifierNamesGenerator: 'hexadecimal', simplify: true,
            stringArray: true, stringArrayEncoding: ['base64'], stringArrayThreshold: 1, splitStrings: true, splitStringsChunkLength: 8,
            controlFlowFlattening: false, deadCodeInjection: false, selfDefending: false, seed: parseInt(version.slice(0, 7), 16)
        }).getObfuscatedCode());
    }
    writeFileSync(join(out, 'version.json'), JSON.stringify({ version }) + '\n');
    return version;
}

export async function buildSite() {
    const key = keys();
    const sprites = join(ROOT, 'public', 'sprites');
    if (existsSync(join(OUT, 'units'))) {
        const built = buildSprites(OUT, sprites, key);
        console.log(`sprites: ${built.units} units, ${built.files} files`);
    } else if (process.env.R2_BUCKET) {
        const archive = join(ROOT, '.next', 'cache', 'sprites.zip');
        const changed = await pull(archive);
        if (changed || !existsSync(join(sprites, 'index.bin'))) await unpackSprites(archive, sprites, key);
        console.log(`sprites: ${changed ? 'downloaded' : 'unchanged'}`);
    } else if (!existsSync(join(sprites, 'index.bin'))) {
        throw new Error('There are no sprites: run "npm run sprites", or set the R2_* variables so they can be downloaded.');
    }
    const { version } = JSON.parse(openFile(key, readFileSync(join(sprites, 'index.bin'))));
    console.log(`extension template: ${await buildTemplate(key, version)}`);
    const sizes = readdirSync(sprites).filter(name => SPRITE_NAME.test(name)).map(name => [name.slice(0, -4), statSync(join(sprites, name)).size]);
    writeFileSync(join(ROOT, 'public', 'sizes.json'), JSON.stringify(Object.fromEntries(sizes)) + '\n');
}

export function forbidden(paths) {
    return paths.filter(path => /^(pipeline\/out|public\/sprites)\//.test(path) || RAW_FILES.test(path) || /(^|\/)\.env(?!\.example)/.test(path)
        || (/\.(png|webp|jpe?g|gif|avif)$/i.test(path) && !/^(extension\/icons\/|app\/icon\.|media\/)/.test(path)));
}

function setup() {
    const file = join(ROOT, '.env');
    const text = existsSync(file) ? readFileSync(file, 'utf8') : readFileSync(join(ROOT, '.env.example'), 'utf8');
    if (/^ARCHIVE_KEY=.+$/m.test(text)) console.log('.env: ARCHIVE_KEY already set');
    else {
        const line = `ARCHIVE_KEY=${randomBytes(32).toString('base64url')}`;
        writeFileSync(file, /^ARCHIVE_KEY=$/m.test(text) ? text.replace(/^ARCHIVE_KEY=$/m, line) : `${text}\n${line}\n`);
        console.log('.env: made a new ARCHIVE_KEY. Back it up and set the same value in Vercel.');
    }
    execFileSync('git', ['config', 'core.hooksPath', 'pipeline/hooks'], { cwd: ROOT });
}

async function main(command) {
    loadEnv();
    const archive = join(OUT, 'sprites.zip');
    const sprites = join(ROOT, 'public', 'sprites');
    if (command === 'setup') setup();
    else if (command === 'build') await buildSite();
    else if (command === 'push') {
        if (existsSync(join(OUT, 'units'))) buildSprites(OUT, sprites, keys());
        await packSprites(sprites, archive, keys());
        await push(archive, PART_BYTES, done => process.stdout.write(`\ruploading ${Math.round(done * 100)}%`));
        process.stdout.write('\n');
    } else if (command === 'pull') {
        await pull(archive);
        await unpackSprites(archive, sprites, keys());
        console.log(`sprites are in ${sprites}`);
    } else if (command === 'guard') {
        const bad = forbidden(execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean));
        if (bad.length) throw new Error(`Commit refused, raw art or secrets are staged:\n  ${bad.join('\n  ')}`);
    } else throw new Error('usage: assets.mjs setup | build | push | pull | guard');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv[2]).catch(error => {
        console.error(error.message);
        process.exit(1);
    });
}
