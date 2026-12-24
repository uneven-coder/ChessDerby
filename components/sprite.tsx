'use client';

import { useEffect, useRef, useState } from 'react';
import { advance, cellLayout, clipsOfState, dress, pickFrame, timingOf, PAWN_REST } from '@/lib/core.js';
import { CELL_ASPECT, loadUnit, openSprite, thumbUrl, STATES, type CatalogUnit, type Clip, type OutfitChoice, type Side, type State, type UnitFile } from '@/lib/catalog';

/** A decoded sheet; `done` runs from 0 to 1 while it downloads. */
interface Sheet { users: number; done: number; image: Promise<ImageBitmap> }

/** Told how much of a reaction has downloaded, or nothing once there is nothing to wait for. */
type Progress = (state: State, done?: number) => void;

/** Decoded sheets shared by every player showing the same clip at the same size; closed when no player holds them. */
const sheets = new Map<string, Sheet>();

async function decode(clip: Clip, unit: UnitFile, side: Side, piece: string | undefined, canvasWidth: number, report?: (done: number) => void): Promise<ImageBitmap> {
  const layout = cellLayout(unit.crop, unit.cell, canvasWidth);
  const rows = Math.ceil(clip.frames / clip.cols);
  const blob = new Blob([await openSprite(clip.file, undefined, report)], { type: 'image/webp' });
  const sheet = await createImageBitmap(blob, { resizeWidth: clip.cols * layout.width, resizeHeight: rows * layout.height, resizeQuality: 'high' });
  const dressed = dress(sheet, { ...layout, cols: clip.cols, rows, cellWidth: unit.cell[0], plinth: unit.plinth, side, piece });
  if (dressed === sheet) return sheet;
  const bitmap = await createImageBitmap(dressed);
  sheet.close();
  return bitmap;
}

/** Plays one unit on a canvas with the extension's own state machine. */
class UnitPlayer {
  target: State | 'idle' = 'idle';
  private entry = { state: 'idle', phase: null as string | null, start: 0, until: 0, spent: null as string | null };
  private offset = Math.random() * 8000;
  private frame = 0;
  private held = new Map<string, ImageBitmap | null>();
  private drawn = '';
  private reported: Partial<Record<State, number>> = {};

  constructor(private canvas: HTMLCanvasElement, private unit: UnitFile, private side: Side, private cssWidth: number, private piece?: string, private progress?: Progress) {
    this.resize();
  }

  private resize() {
    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.cssWidth * ratio);
    this.canvas.height = Math.round(this.cssWidth * CELL_ASPECT * ratio);
    this.drawn = '';
    this.load([].concat(this.unit.clips.idle));
  }

  reconfigure(side: Side, cssWidth: number, piece?: string) {
    if (side === this.side && cssWidth === this.cssWidth && piece === this.piece) return;
    this.release();
    this.side = side;
    this.cssWidth = cssWidth;
    this.piece = piece;
    this.resize();
  }

  private key(clip: Clip) {
    return `${clip.file}:${this.canvas.width}:${this.side}:${this.piece}`;
  }

  private load(clips: Clip[]) {
    for (const clip of clips) {
      const key = this.key(clip);
      if (this.held.has(key)) continue;
      this.held.set(key, null);
      let entry = sheets.get(key);
      if (!entry) {
        const made: Sheet = { users: 0, done: 0, image: decode(clip, this.unit, this.side, this.piece, this.canvas.width, this.progress && (done => { made.done = done * 0.95; })) };
        sheets.set(key, entry = made);
      }
      entry.users++;
      entry.image.then(image => { if (this.held.has(key)) this.held.set(key, image); }, () => sheets.delete(key));
    }
  }

  private release() {
    for (const key of this.held.keys()) {
      const entry = sheets.get(key);
      if (!entry || --entry.users > 0) continue;
      sheets.delete(key);
      entry.image.then(image => image.close(), () => {});
    }
    this.held.clear();
  }

  prepare(state: State) {
    this.load(clipsOfState(this.unit.clips[state]) as Clip[]);
  }

  private track() {
    for (const state of STATES) {
      const clips = clipsOfState(this.unit.clips[state]) as Clip[];
      const waiting = clips.some(clip => sheets.has(this.key(clip)) && this.held.get(this.key(clip)) === null);
      const done = waiting ? clips.reduce((sum, clip) => sum + (this.held.get(this.key(clip)) ? 1 : sheets.get(this.key(clip))?.done ?? 0), 0) / clips.length : undefined;
      if (done !== this.reported[state]) this.progress?.(state, this.reported[state] = done);
    }
  }

  start() {
    const run = (now: number) => {
      this.draw(now);
      this.track();
      this.frame = requestAnimationFrame(run);
    };
    this.frame = requestAnimationFrame(run);
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.release();
  }

  private draw(now: number) {
    let wanted = this.target;
    if (wanted !== 'idle' && !(clipsOfState(this.unit.clips[wanted]) as Clip[]).every(clip => this.held.get(this.key(clip)))) {
      this.prepare(wanted);
      wanted = 'idle';
    }
    advance(this.entry, wanted, now, (state: State) => timingOf(this.unit.clips, state, this.unit.fps));
    const { clip, index } = pickFrame(this.entry, this.unit.clips, now, 1000 / this.unit.fps, this.offset, 0, this.unit.id.startsWith('pawn-') ? PAWN_REST : 0) as { clip: Clip; index: number };
    const image = this.held.get(this.key(clip));
    const mark = `${this.key(clip)}:${index}`;
    if (!image || mark === this.drawn) return;
    this.drawn = mark;
    this.canvas.style.backgroundImage = '';
    this.canvas.dataset.drawn = '';
    const layout = cellLayout(this.unit.crop, this.unit.cell, this.canvas.width);
    const context = this.canvas.getContext('2d')!;
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    context.drawImage(image, (index % clip.cols) * layout.width, Math.floor(index / clip.cols) * layout.height, layout.width, layout.height, layout.x, layout.y, layout.width, layout.height);
  }
}

/** An animated character. `prepare` loads every reaction up front so a press answers at once; `poster` is the thumbnail shown until the first frame, and all that is shown (and downloaded) while not `live`. */
export function UnitView({ asset, side = 'white', piece, width = 140, target = 'idle', prepare = false, live = true, poster, onProgress }: {
  asset: string;
  poster?: CatalogUnit;
  side?: Side;
  piece?: string;
  width?: number;
  target?: State | 'idle';
  prepare?: boolean;
  live?: boolean;
  onProgress?: Progress;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<UnitPlayer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ side, piece, width, target, onProgress });
  latest.current = { side, piece, width, target, onProgress };

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    let made: UnitPlayer | null = null;
    setError(null);
    loadUnit(asset).then(file => {
      if (cancelled || !canvas.current) return;
      made = new UnitPlayer(canvas.current, file, latest.current.side, latest.current.width, latest.current.piece, latest.current.onProgress && ((state, done) => latest.current.onProgress?.(state, done)));
      made.target = latest.current.target;
      player.current = made;
      if (prepare) STATES.forEach(state => made!.prepare(state));
      made.start();
    }).catch(problem => setError(problem.message));
    return () => {
      cancelled = true;
      made?.stop();
      player.current = null;
      STATES.forEach(state => latest.current.onProgress?.(state));
    };
  }, [asset, prepare, live]);

  useEffect(() => {
    let cancelled = false;
    const shown = canvas.current;
    if (!live && shown) {
      shown.getContext('2d')!.clearRect(0, 0, shown.width, shown.height);
      delete shown.dataset.drawn;
    }
    if (poster?.thumb) thumbUrl(poster, piece, side).then(url => {
      const element = canvas.current;
      if (cancelled || !element || 'drawn' in element.dataset) return;
      element.style.backgroundImage = `url(${url})`;
    }, () => {});
    return () => { cancelled = true; };
  }, [poster, side, piece, live]);

  useEffect(() => { player.current?.reconfigure(side, width, piece); }, [side, width, piece]);
  useEffect(() => { if (player.current) player.current.target = target; }, [target]);

  if (error) return <div className="unit-error" style={{ width }} title={error} />;
  return <canvas ref={canvas} className="unit-canvas" style={{ width, height: width * CELL_ASPECT }} aria-hidden="true" />;
}

export function Thumb({ unit }: { unit: CatalogUnit }) {
  const image = useRef<HTMLImageElement>(null);
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    const element = image.current;
    if (!element || !unit.thumb) return;
    const watch = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      watch.disconnect();
      thumbUrl(unit).then(setUrl, () => {});
    }, { rootMargin: '200px' });
    watch.observe(element);
    return () => watch.disconnect();
  }, [unit]);

  return <img ref={image} src={url} alt="" draggable={false} style={url ? undefined : { visibility: 'hidden' }} />;
}

export function Outfits({ choices, onPick }: { choices: OutfitChoice[]; onPick: (id: string) => void }) {
  if (!choices.length) return null;
  return (
    <div className="outfits" role="group" aria-label="Outfit">
      {choices.map(choice => (
        <button
          key={choice.id}
          type="button"
          className={`chip${choice.current ? ' on' : ''}`}
          aria-pressed={choice.current}
          disabled={!choice.available}
          title={choice.available ? choice.name : `${choice.name} is not available yet`}
          onClick={() => onPick(choice.id)}
        >{choice.name}</button>
      ))}
    </div>
  );
}

export function useHold() {
  const [target, setTarget] = useState<State | 'idle'>('idle');
  const release = () => setTarget('idle');
  const hold = (state: State) => {
    const drop = () => setTarget(current => (current === state ? 'idle' : current));
    return {
      onPointerDown: () => setTarget(state),
      onPointerUp: release,
      onPointerCancel: release,
      onPointerLeave: drop,
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        setTarget(state);
      },
      onKeyUp: release,
      onBlur: drop
    };
  };
  return [target, hold] as const;
}
