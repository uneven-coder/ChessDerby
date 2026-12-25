import { DEFAULTS, LIMITS, cleanSettings } from '../lib/core.js';

const SETTINGS_KEY = 'chessDerby';
const SWITCHES = ['enabled', 'hover', 'drag', 'attack', 'outline', 'pawnOutline', 'moveBoard'];
const element = id => document.getElementById(id);

const load = async () => cleanSettings((await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY]);

async function save(change) {
    const next = cleanSettings({ ...(await load()), ...change });
    await chrome.storage.local.set({ [SETTINGS_KEY]: next });
    return next;
}

function show(settings) {
    for (const name of SWITCHES) element(name).checked = settings[name];
    for (const name of Object.keys(LIMITS)) {
        element(name).value = settings[name];
        element(`${name}Text`).textContent = `${settings[name]}%`;
    }
}

const say = text => { element('status').textContent = text; };

async function check() {
    say('Checking…');
    const config = await (await fetch(chrome.runtime.getURL('chessderby-config.json'))).json();
    const site = new URL(config.site);
    if (!['https:', 'http:'].includes(site.protocol)) throw new Error('No website is saved in this extension.');
    const response = await fetch(new URL('/version.json', site), { cache: 'no-store' });
    if (!response.ok) throw new Error(`The website answered ${response.status}.`);
    const newer = (await response.json()).version !== config.version;
    say(newer ? `An update is ready on ${site.host}.` : 'You have the latest version.');
    return { config, site, newer };
}

function download(site, config) {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = new URL(`/update#${new URLSearchParams({ share: config.share, name: config.name, to: window.location.origin })}`, site).href;
    let silence;
    let listen;
    return new Promise((resolve, reject) => {
        const wait = () => {
            clearTimeout(silence);
            silence = setTimeout(() => reject(new Error('The website stopped answering.')), 60_000);
        };
        listen = ({ origin, source, data }) => {
            if (origin !== site.origin || source !== frame.contentWindow) return;
            wait();
            if (data.error) reject(new Error(data.error));
            else if (data.files) resolve(data.files);
            else say(`Downloading… ${Math.round(data.progress * 100)}%`);
        };
        window.addEventListener('message', listen);
        document.body.append(frame);
        wait();
    }).finally(() => {
        clearTimeout(silence);
        window.removeEventListener('message', listen);
        frame.remove();
    });
}

const settled = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
});

async function remembered(folder) {
    const open = indexedDB.open('chessderby', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kept');
    const store = (await settled(open)).transaction('kept', 'readwrite').objectStore('kept');
    return settled(folder ? store.put(folder, 'folder') : store.get('folder'));
}

async function locate(folder, path) {
    const parts = path.split('/');
    const name = parts.pop();
    for (const part of parts) folder = await folder.getDirectoryHandle(part, { create: true });
    return [folder, name];
}

async function write(folder, path, data) {
    const [parent, name] = await locate(folder, path);
    const stream = await (await parent.getFileHandle(name, { create: true })).createWritable();
    await stream.write(data);
    await stream.close();
}

async function holds(folder, path, size) {
    const [parent, name] = await locate(folder, path);
    try {
        return (await (await parent.getFileHandle(name)).getFile()).size === size;
    } catch {
        return false;
    }
}

/** Only the folder this extension is running from serves back a file just written to it. */
async function isOwnFolder(folder) {
    const name = `probe-${crypto.randomUUID()}.txt`;
    await write(folder, name, name);
    try {
        return await (await fetch(chrome.runtime.getURL(name))).text() === name;
    } catch {
        return false;
    } finally {
        await folder.removeEntry(name);
    }
}

async function chooseFolder(kept) {
    if (kept && await kept.requestPermission({ mode: 'readwrite' }) === 'granted' && await isOwnFolder(kept).catch(() => false)) return kept;
    const folder = await window.showDirectoryPicker({ id: 'chessderby', mode: 'readwrite' });
    if (!await isOwnFolder(folder)) throw new Error('That is not the folder this extension is loaded from. chrome://extensions shows it under Details.');
    await remembered(folder);
    return folder;
}

/** Sprite files are named after their contents, so ones already there are kept; the config that records the version goes last. */
async function apply(folder, files) {
    const last = ['manifest.json', 'chessderby-config.json'];
    const names = Object.keys(files).sort((a, b) => last.indexOf(a) - last.indexOf(b));
    for (const [count, name] of names.entries()) {
        if (/^assets\/[0-9a-f]{32}\.bin$/.test(name) && await holds(folder, name, files[name].length)) continue;
        say(`Installing… ${Math.round((count / names.length) * 100)}%`);
        await write(folder, name, files[name]);
    }
    const assets = await folder.getDirectoryHandle('assets');
    const stale = [];
    for await (const [name] of assets.entries()) if (/^[0-9a-f]{32}\.bin$/.test(name) && !files[`assets/${name}`]) stale.push(name);
    for (const name of stale) await assets.removeEntry(name);
}

async function updatePage() {
    document.body.classList.add('updating');
    const { config, site, newer } = await check();
    if (!newer) return;
    if (!window.showDirectoryPicker) return say(`An update is ready on ${site.host}. This browser cannot install it from here: build your set again on the website and add the new file.`);
    const kept = await remembered().catch(() => null);
    const install = element('install');
    say(`An update is ready on ${site.host}.${kept ? '' : ' Press Install, then choose the folder this extension is loaded from (chrome://extensions shows it under Details).'}`);
    install.hidden = false;
    install.addEventListener('click', async () => {
        install.disabled = true;
        try {
            const folder = await chooseFolder(await remembered().catch(() => null));
            say('Downloading…');
            await apply(folder, await download(site, config));
            say('Updated. Reloading; refresh your game tab afterwards.');
            setTimeout(() => chrome.runtime.reload(), 2000);
        } catch (error) {
            say(error.name === 'AbortError'
                ? 'No folder chosen. If it was refused for having system files, you added the zip itself: unzip it into Documents, use Load unpacked on that folder, and update from there.'
                : `Could not update: ${error.message}`);
            install.disabled = false;
        }
    });
}

async function update() {
    try {
        if ((await check()).newer) await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html#update') });
    } catch (error) {
        say(`Could not check: ${error.message}`);
    }
}

async function main() {
    for (const [name, { min, max }] of Object.entries(LIMITS)) {
        const slider = element(name);
        slider.min = min;
        slider.max = max;
        slider.addEventListener('input', () => {
            element(`${name}Text`).textContent = `${slider.value}%`;
            save({ [name]: Number(slider.value) });
        });
    }
    show(await load());
    const seen = (await chrome.storage.local.get('chessDerbyStatus')).chessDerbyStatus;
    element('seen').textContent = seen ?? 'Not run on a board yet. Open lichess.org or chess.com, then reopen this.';
    for (const name of SWITCHES) element(name).addEventListener('change', () => save({ [name]: element(name).checked }));
    element('reset').addEventListener('click', async () => show(await save(DEFAULTS)));
    element('update').addEventListener('click', update);
    if (window.location.hash === '#update') await updatePage().catch(error => say(`Could not check: ${error.message}`));
}

main();
