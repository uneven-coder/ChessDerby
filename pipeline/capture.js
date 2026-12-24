const { fps: FPS, blend: BLEND } = MOTIONS;
const STATES = ['hover', 'drag', 'attack'];
const FACES = { Neutral: 'Base', Smile: 'WaraiA', Happy: 'WaraiB', Laugh: 'WaraiC', Wink: 'WinkL', Surprised: 'OdorokiA', Angry: 'IkariA',
  Sad: 'KanasiA', Smug: 'DoyaA', Shy: 'DereA', Troubled: 'KomariA', 'Eyes closed': 'EyeClose' };

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const libraries = {};

const send = window.fetch.bind(window);
window.fetch = async (url, init) => {
  const repeatable = (init?.method ?? url?.method ?? 'GET') === 'GET' || String(url).includes('/api/load');
  for (let tries = 1; ; tries++) {
    try {
      return await send(url, init);
    } catch (error) {
      if (!repeatable || tries === 4) throw error;
      await sleep(1000 * tries);
    }
  }
};

const smooth = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

async function motionSet({ family, set, cat = 'event' }, chara) {
  libraries[cat] ??= (await (await fetch('/api/library?' + new URLSearchParams({ cat, n: 100000, mirror: '0' }))).json()).items;
  const found = libraries[cat].find(s => s.family === family && s.name === set && (cat === 'event' ? !s.chara : s.chara === chara));
  if (!found) throw new Error(`no motion ${family} ${set} in ${cat}`);
  for (const part of ['Start', 'Loop', 'End']) if (!found.parts.some(p => p[0] === part)) throw new Error(`${family} ${set} has no ${part}`);
  return found;
}

const motionPart = (found, part) => studio.script.libraryClip(found.parts.find(p => p[0] === part)[1]);

function join(clips, speed = 1) {
  const tracks = new Map();
  let offset = 0;
  for (const clip of clips) {
    for (const track of clip.tracks) {
      const width = track.getValueSize();
      const joined = tracks.get(track.name) ?? { Track: track.constructor, times: [], values: [] };
      const add = (time, index) => {
        if (joined.times.length && joined.times.at(-1) >= time - 1e-6) return;
        joined.times.push(time);
        for (let k = 0; k < width; k++) joined.values.push(track.values[index * width + k]);
      };
      if (track.times.length === 1) { add(offset, 0); add(offset + clip.duration, 0); }
      else track.times.forEach((time, i) => add(offset + time, i));
      tracks.set(track.name, joined);
    }
    offset += clip.duration;
  }
  for (const track of tracks.values()) track.times = track.times.map(time => time / speed);
  return { tracks, length: offset / speed };
}

function toClip({ tracks, length }, Clip, pose = null, blend = 0) {
  const total = length + 2 * blend;
  const built = [];
  for (const [name, track] of tracks) {
    const width = track.values.length / track.times.length;
    const times = [];
    const values = [];
    const put = (time, source, index) => { times.push(time); for (let k = 0; k < width; k++) values.push(source[index * width + k]); };
    const edge = pose?.get(name);
    if (edge) { times.push(0); values.push(...edge); }
    track.times.forEach((time, i) => put(time + blend, track.values, i));
    if (edge) {
      if (times.at(-1) < length + blend - 1e-6) put(length + blend, track.values, track.times.length - 1);
      times.push(total);
      values.push(...edge);
    }
    built.push(new track.Track(name, new Float32Array(times), new Float32Array(values)));
  }
  return new Clip('merged', total, built);
}

function readPose(names) {
  const pose = new Map();
  for (const name of names) {
    const dot = name.lastIndexOf('.');
    const value = studio.current.root.getObjectByName(name.slice(0, dot))?.[name.slice(dot + 1)];
    if (value) pose.set(name, value.toArray());
  }
  return pose;
}

function pause() {
  if (document.querySelector('#play').textContent.includes('❚')) document.querySelector('#play').click();
}

function setFace(name) {
  const id = FACES[name] ?? name;
  studio.setFace(id);
  if (studio.current.facePicked !== id) throw new Error(`${studio.current.name} has no expression ${name}`);
  return { ...studio.script.faceState };
}

function weighted(part, weight) {
  return String(part).split('|').map(piece => {
    const [, name, strength] = /^(.*?)(?:__(\d+))?$/.exec(piece);
    return name === 'Base' ? name : `${name}__${Math.round((strength ? strength / 100 : 1) * weight * 100)}`;
  }).join('|');
}

async function show(name) {
  await studio.script.playClip(await studio.script.ownClip(name), name, true, name, false);
  await sleep(700);
}

async function stand(chara, dress) {
  const who = studio.charas.find(c => c.id === chara);
  const status = document.querySelector('#statusMsg');
  for (let tries = 1; ; tries++) {
    status.textContent = '';
    status.className = '';
    await studio.chooseUma(who, dress);
    const failed = status.classList.contains('bad') ? status.textContent : '';
    if (!failed && studio.current?.name === who.name && studio.current.dressId === dress) break;
    if (tries === 3) throw new Error(failed || `UmaStudio did not load ${who.name}`);
    await sleep(2000 * tries);
  }
  await sleep(900);
  const names = studio.current.manifest.motions.map(motion => motion.name);
  const loop = names.find(name => /idle01_loop$/i.test(name));
  if (!loop) throw new Error(`${who.name} has no idle`);
  await show(names.find(name => /idle01_pose$/i.test(name)) ?? loop);
  return loop;
}

async function frameUp(size) {
  const follow = document.querySelector('#follow');
  follow.value = 'off';
  follow.dispatchEvent(new Event('change'));
  studio.shot.size = size;
  studio.setCamera('full');
  await sleep(300);
  const target = studio.controls.target;
  studio.camera.position.sub(target).multiplyScalar(1.2).add(target);
  studio.controls.update();
  await sleep(300);
}

async function record(title, clip, face, ramp = null, props = []) {
  const target = setFace(face);
  const dress = weight => {
    for (const part of Object.keys(target)) studio.script.faceState[part] = weighted(target[part], weight);
    for (const prop of props) prop.holder.scale.setScalar(Math.max(0.001, weight));
  };
  dress(ramp ? ramp(0, 1) : 1);
  await studio.script.playClip(clip, title, false, title, false);
  pause();
  Object.assign(studio.video, { fmt: 'png', fps: FPS, len: 'loop' });
  const text = document.querySelector('#recText');
  const watcher = new MutationObserver(() => {
    const found = /(\d+) \/ (\d+)/.exec(text.textContent);
    if (ramp && found) dress(ramp(Number(found[1]), Number(found[2])));
  });
  watcher.observe(text, { childList: true, characterData: true, subtree: true });
  const status = document.querySelector('#statusMsg');
  status.textContent = '';
  try { await studio.recordVideo(); } finally { watcher.disconnect(); }
  if (!status.textContent.startsWith('Saved')) throw new Error(status.textContent || 'UmaStudio recorded nothing');
}

async function captureState(id, state, piece, idle) {
  const motion = piece[state];
  const end = motion.end ?? MOTIONS.ends[state];
  const speed = motion.speed ?? MOTIONS.speed;
  const found = await motionSet(motion, piece.chara);
  const [start, loop, last] = [await motionPart(found, 'Start'), await motionPart(found, 'Loop'), await motionPart(found, 'End')];
  const joined = join(end === 'hold' ? [start, last] : [start, loop, loop, last], speed);
  await studio.script.playClip(idle, 'idle', false, 'pose', false);
  studio.current.action.time = 0;
  studio.current.mixer.update(0);
  const clip = toClip(joined, idle.constructor, readPose(joined.tracks.keys()), BLEND);
  const frames = seconds => Math.round(seconds * FPS);
  const [entering, looping, leaving] = [frames(BLEND + start.duration / speed), end === 'hold' ? 0 : frames(loop.duration / speed), frames(last.duration / speed + BLEND)];
  const ramp = (i, count) => (i < entering ? smooth(i / (entering * 0.75)) : i >= count - leaving ? 1 - smooth((i - (count - leaving)) / (leaving * 0.8)) : 1);
  const props = [];
  try {
    for (const prop of motion.props ?? []) {
      await studio.props.add('game', prop, true);
      props.push(studio.props.list.at(-1));
    }
    await record(`${id}__${state}_${entering}_${looping}_${leaving}`, clip, motion.face, ramp, props);
  } finally {
    for (const prop of props) studio.props.remove(prop);
  }
}

async function captureOne(id) {
  const piece = MOTIONS.pieces[id];
  const loop = await stand(piece.chara, piece.dress);
  setFace('Neutral');
  pause();
  await frameUp(MOTIONS.frame);
  await show(loop);
  const idle = studio.current.action.getClip();
  await record(`${id}__idle_0_${Math.round(idle.duration * FPS)}_0`, toClip(join([idle, idle]), idle.constructor), 'Neutral');
  for (const state of STATES) await captureState(id, state, piece, idle);
}
