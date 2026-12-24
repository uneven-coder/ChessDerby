'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { decodeShare, emptySelection, encodeShare, fromConfig, missingPieces, partnerOf, roleOf, setCharacter, toConfig, PAWN, SLOTS } from '@/lib/core.js';
import { buildPack, characters, download, loadCatalog, matches, outfitChoices, PRESETS, type Catalog, type CatalogUnit, type OutfitChoice, type Selection, type Side } from '@/lib/catalog';
import { Outfits, Thumb, UnitView, useHold } from '@/components/sprite';

const STORE = 'chessderby:build';
const BACK_RANK = ['rookA', 'knightA', 'bishopA', 'queen', 'king', 'bishopB', 'knightB', 'rookB'];
const ROWS: Array<{ side: Side; pawns: boolean } | null> = [
  { side: 'black', pawns: false }, { side: 'black', pawns: true }, null, null, { side: 'white', pawns: true }, { side: 'white', pawns: false }
];
const GLYPH: Record<string, string> = { king: '♚', queen: '♛', rook: '♜', bishop: '♝', knight: '♞', pawn: '♟' };
const STATE_TEXT = { hover: 'Mouse over', drag: 'Picked up', attack: 'Attacked' } as const;

/** The piece being edited. */
interface Picked { side: Side; slot: string }

/** A button on a square that copies the picked piece's character there. */
interface Copy { label: string; onClick: () => void }

const other = (side: Side): Side => (side === 'white' ? 'black' : 'white');
const nameOf = (slot: string) => (slot === PAWN ? 'pawns' : roleOf(slot));

function Cell({ side, slot, dark, row, unit, width, picked, copy, onPick, onDropId }: {
  side: Side;
  slot: string;
  dark: boolean;
  row: number;
  unit: CatalogUnit | null;
  width: number;
  picked: boolean;
  copy?: Copy;
  onPick: () => void;
  onDropId: (id: string) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`sq ${dark ? 'dark' : 'light'}${picked ? ' picked' : ''}${over ? ' over' : ''}`}
      style={{ zIndex: copy ? 40 : row }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onDragOver={event => { event.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={event => {
        event.preventDefault();
        setOver(false);
        const id = event.dataTransfer.getData('text/plain');
        if (id) onDropId(id);
      }}
    >
      <button type="button" className="cell-hit" aria-label={`${side} ${roleOf(slot)}${unit?.chara ? `: ${unit.name}` : ''}`} aria-pressed={picked} onClick={onPick} />
      {unit
        ? <span className="piece-box" style={{ width }}><UnitView asset={unit.unit} poster={unit} side={side} piece={roleOf(slot)} width={width} target={hovered ? 'hover' : 'idle'} /></span>
        : <span className="glyph" aria-hidden="true">{GLYPH[roleOf(slot)]}</span>}
      {copy ? (
        <button type="button" className="cell-badge" aria-label={copy.label} title={copy.label} onClick={copy.onClick}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M7 9.667A2.667 2.667 0 0 1 9.667 7h8.666A2.667 2.667 0 0 1 21 9.667v8.666A2.667 2.667 0 0 1 18.333 21H9.667A2.667 2.667 0 0 1 7 18.333zM4 16.7A2 2 0 0 1 3 15V5a2 2 0 0 1 2-2h10c.75 0 1.16.38 1.5 1" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

function Board({ unitAt, picked, copies, onPick, onDropUnit }: {
  unitAt: (side: Side, slot: string) => CatalogUnit | null;
  picked: Picked | null;
  copies: Record<string, Copy>;
  onPick: (side: Side, slot: string) => void;
  onDropUnit: (side: Side, slot: string, id: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [square, setSquare] = useState(64);

  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    const watch = new ResizeObserver(() => setSquare(Math.max(24, element.getBoundingClientRect().width / 8)));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  return (
    <div className="board-wrap" style={{ ['--sq' as string]: `${square}px` }}>
      <div className="board" role="group" aria-label="Your set on a board" ref={grid}>
        {ROWS.map((row, y) => Array.from({ length: 8 }, (_, x) => {
          const dark = (x + y) % 2 === 1;
          if (!row) return <div key={`${x}-${y}`} className={`sq ${dark ? 'dark' : 'light'}`} style={{ zIndex: y }} />;
          const slot = row.pawns ? PAWN : BACK_RANK[x];
          return (
            <Cell
              key={`${x}-${y}`}
              side={row.side}
              slot={slot}
              dark={dark}
              row={y}
              unit={unitAt(row.side, slot)}
              width={square * 0.9875 * (row.pawns ? 0.7 : 1)}
              picked={picked?.side === row.side && picked.slot === slot}
              copy={row.pawns && x !== 0 ? undefined : copies[`${row.side}:${slot}`]}
              onPick={() => onPick(row.side, slot)}
              onDropId={id => onDropUnit(row.side, slot, id)}
            />
          );
        }))}
      </div>
    </div>
  );
}

function Detail({ unit, side, piece, outfits, onOutfit }: { unit: CatalogUnit; side: Side; piece?: string; outfits: OutfitChoice[]; onOutfit: (id: string) => void }) {
  const [target, hold] = useHold();
  return (
    <section className="detail" aria-label={`${unit.name} animations`}>
      <div className="gcard foil">
        <div className="art"><UnitView key={unit.id} asset={unit.unit} poster={unit} side={side} piece={piece} width={110} target={target} prepare /></div>
        <div className="plate">{unit.name}</div>
      </div>
      <div className="detail-body">
        <h2>{unit.name}</h2>
        <Outfits choices={outfits} onPick={onOutfit} />
        <div className="states" role="group" aria-label="Press and hold to see it move">
          {(Object.keys(STATE_TEXT) as Array<keyof typeof STATE_TEXT>).map(state => <button key={state} type="button" className="btn" {...hold(state)}>{STATE_TEXT[state]}</button>)}
        </div>
      </div>
    </section>
  );
}

export default function Home() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(() => emptySelection() as Selection);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [looking, setLooking] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [shareText, setShareText] = useState('');
  const [ready, setReady] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [pendingPreset, setPendingPreset] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const upload = useRef<HTMLInputElement>(null);
  const boardCard = useRef<HTMLElement>(null);

  useEffect(() => { loadCatalog().then(setCatalog).catch(problem => setFailure(problem.message)); }, []);

  useEffect(() => {
    try {
      const query = new URLSearchParams(window.location.search);
      const code = query.get('update') ?? query.get('s');
      if (code) {
        setSelection(decodeShare(code) as Selection);
        setUpdating(query.has('update'));
        window.history.replaceState(null, '', window.location.pathname);
      } else {
        const saved = JSON.parse(window.localStorage.getItem(STORE) ?? 'null');
        if (saved?.selection) setSelection(fromConfig({ name: saved.selection.name, pieces: saved.selection }) as Selection);
        if (typeof saved?.auto === 'boolean') setAuto(saved.auto);
      }
    } catch (problem) {
      setMessage((problem as Error).message);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try { window.localStorage.setItem(STORE, JSON.stringify({ selection, auto })); } catch {}
  }, [ready, selection, auto]);

  useEffect(() => {
    const away = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.isConnected && !target.closest('button, a, input, label, .side, .board-actions')) setPicked(null);
    };
    document.addEventListener('click', away);
    return () => document.removeEventListener('click', away);
  }, []);

  useEffect(() => {
    if (picked && window.matchMedia('(max-width: 900px)').matches) boardCard.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [picked]);

  const roster = useMemo(() => (catalog ? characters(catalog) : []), [catalog]);
  const shown = useMemo(() => roster.filter(unit => matches(unit, search)), [roster, search]);
  const lacking = useMemo(() => (catalog ? missingPieces(selection, (id: string) => id in catalog.units).length : 0), [catalog, selection]);
  const onBoard = useMemo(() => new Set(Object.values(selection.white).concat(Object.values(selection.black)).map(id => id?.split('-')[0])), [selection]);

  if (failure) return <><title>ChessDerby</title><p className="error" role="alert">{failure}</p></>;
  if (!catalog) return <><title>ChessDerby</title><p className="muted loading">Loading…</p></>;

  const unitAt = (side: Side, slot: string): CatalogUnit | null => {
    const id = selection[side][slot];
    return id ? catalog.units[id === PAWN ? `pawn-${side}` : id] ?? null : null;
  };
  const sel: Picked = picked ?? { side: 'white', slot: 'king' };
  const flash = (text: string) => { setMessage(text); window.setTimeout(() => setMessage(null), 6000); };
  const assign = (side: Side, slot: string, id: string | null, mirror = false) => setSelection(current => {
    const next = setCharacter(current, side, slot, id) as Selection;
    return mirror ? setCharacter(next, other(side), slot, id) as Selection : next;
  });

  const use = (id: string) => {
    const viewed = looking ? catalog.units[looking] : null;
    const chosen = viewed && viewed.chara === catalog.units[id]?.chara ? viewed.id : id;
    setLooking(chosen);
    if (picked) assign(sel.side, sel.slot, chosen, auto);
  };

  const outfit = (id: string) => {
    const onPiece = picked ? selection[sel.side][sel.slot] : null;
    setLooking(id);
    if (picked && onPiece && catalog.units[onPiece]?.chara === catalog.units[id]?.chara) assign(sel.side, sel.slot, id, auto);
  };

  const copies: Record<string, Copy> = {};
  if (picked && selection[sel.side][sel.slot]) {
    const give = (side: Side, slot: string, label: string) => {
      copies[`${side}:${slot}`] = { label, onClick: () => assign(side, slot, selection[sel.side][sel.slot], auto) };
    };
    const partner = partnerOf(sel.slot);
    give(other(sel.side), sel.slot, `Use this character for the ${other(sel.side)} ${nameOf(sel.slot)} too`);
    if (partner) give(sel.side, partner, `Use this character for the other ${sel.side} ${roleOf(sel.slot)} too`);
  }

  const applyPreset = (id: string) => {
    const preset = PRESETS.find(entry => entry.id === id);
    if (!preset) return;
    const used = Object.values(selection.white).concat(Object.values(selection.black)).some(value => value && value !== PAWN);
    if (used && pendingPreset !== id) {
      setPendingPreset(id);
      window.setTimeout(() => setPendingPreset(current => (current === id ? null : current)), 3500);
      return;
    }
    setPendingPreset(null);
    const next = emptySelection() as Selection;
    const known = (character?: string) => (character && character in catalog.units ? character : null);
    for (const slot of SLOTS.filter(name => name !== PAWN)) {
      next.white[slot] = known(preset.white[slot]);
      next.black[slot] = known(preset.black?.[slot] ?? preset.white[slot]);
    }
    setSelection(next);
    setPicked(null);
    setLooking(null);
  };

  const clearAll = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3500);
      return;
    }
    setConfirmClear(false);
    setSelection(current => ({ ...(emptySelection() as Selection), name: current.name }));
    setPicked(null);
    setLooking(null);
    setShareText('');
  };

  const share = () => {
    const url = `${window.location.origin}${window.location.pathname}?s=${encodeShare(selection)}`;
    setShareText(url);
    navigator.clipboard?.writeText(url).then(() => flash('Link copied'), () => flash('Copy the link below'));
  };

  const readConfig = async (file: File | undefined) => {
    if (!file) return;
    try {
      setSelection(fromConfig(JSON.parse(await file.text())) as Selection);
      flash('Config loaded');
    } catch (problem) {
      flash((problem as Error).message);
    }
  };

  const make = async () => {
    setProgress(0);
    try {
      download('chessderby-extension.zip', await buildPack(catalog, selection, setProgress), 'application/zip');
      flash(updating ? 'Unzip over your extension folder, then press Reload in the extension' : 'Unzip it into Documents, then in Extensions turn on Developer mode and Load unpacked');
    } catch (problem) {
      flash((problem as Error).message);
    } finally {
      setProgress(null);
    }
  };

  const watched = looking ? catalog.units[looking] : picked ? unitAt(sel.side, sel.slot) : null;
  const watchedSide = watched?.id.startsWith('pawn-') ? (watched.id.slice(5) as Side) : sel.side;
  const filled = selection[sel.side][sel.slot];
  const canClear = filled && !(sel.slot === PAWN && filled === PAWN);
  const busy = lacking > 0 || progress !== null;

  return (
    <div className={`builder${picked ? ' picking' : ''}`}>
      <title>ChessDerby</title>
      <div className="stack">
        {updating ? (
          <section className="card banner" role="status">
            <p><strong>Your set is loaded.</strong> Download it, unzip over your extension folder, then press Reload in the extension.</p>
            <button type="button" className="btn primary" disabled={busy} onClick={make}>Download update</button>
          </section>
        ) : null}
        <section className="card set" aria-label="Your set" ref={boardCard}>
          <Board
            unitAt={unitAt}
            picked={picked}
            copies={copies}
            onPick={(side, slot) => { setPicked(picked?.side === side && picked.slot === slot ? null : { side, slot }); setLooking(null); }}
            onDropUnit={(side, slot, id) => {
              if (!(id in catalog.units)) return;
              assign(side, slot, id, auto);
              setPicked({ side, slot });
              setLooking(id);
            }}
          />
          <div className="board-actions">
            <strong>{picked ? `${sel.side} ${nameOf(sel.slot)}` : 'Choose a piece'}</strong>
            <label><input type="checkbox" checked={auto} onChange={event => setAuto(event.target.checked)} /> Set both sides</label>
            {picked && canClear ? (
              <button type="button" className="btn small" onClick={() => assign(sel.side, sel.slot, sel.slot === PAWN ? PAWN : null)}>{sel.slot === PAWN ? 'Horse ears' : 'Clear piece'}</button>
            ) : null}
          </div>
        </section>

        <section className="card" aria-label="Your extension">
          <div className="preset-row" role="group" aria-label="Start from a preset">
            <span className="label">Presets</span>
            {PRESETS.map(preset => (
              <button key={preset.id} type="button" className={`btn small${pendingPreset === preset.id ? ' danger' : ''}`} onClick={() => applyPreset(preset.id)}>
                {pendingPreset === preset.id ? 'Replace current set?' : preset.name}
              </button>
            ))}
          </div>
          <div className="actions">
            <button type="button" className="btn primary" disabled={busy} onClick={make} title={lacking ? `${lacking} pieces still need a character` : undefined}>Build extension</button>
            <button type="button" className="btn" onClick={share} disabled={lacking > 0}>Share</button>
            <button type="button" className="btn" disabled={lacking > 0} onClick={() => download('chessderby-config.json', JSON.stringify(toConfig(selection), null, 2) + '\n', 'application/json')}>Save config</button>
            <button type="button" className="btn" onClick={() => upload.current?.click()}>Load config</button>
            <button type="button" className={`btn${confirmClear ? ' danger' : ''}`} onClick={clearAll}>{confirmClear ? 'Press again to clear' : 'Clear all'}</button>
            <input ref={upload} type="file" accept="application/json,.json" hidden onChange={event => { void readConfig(event.target.files?.[0]); event.target.value = ''; }} />
          </div>
          {progress !== null ? <div className="progress" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}><div style={{ transform: `scaleX(${progress})` }} /></div> : null}
          {shareText ? <div className="share"><input type="text" readOnly value={shareText} onFocus={event => event.currentTarget.select()} aria-label="Share link" /></div> : null}
          <p role="status" className="muted note">{message}</p>
        </section>
      </div>

      <div className={`side${picked ? ' open' : ''}`}>
        <button type="button" className="btn primary sheet-close" onClick={() => setPicked(null)}>Done</button>
        <div className="card selected">
          {watched ? <Detail unit={watched} side={watchedSide} piece={picked ? roleOf(sel.slot) : undefined} outfits={outfitChoices(catalog, watched)} onOutfit={outfit} /> : <p className="muted hint">Pick a piece, then a character</p>}
        </div>
        <section className="card" aria-label="Characters">
          <input type="search" placeholder={`Search ${roster.length} characters`} value={search} onChange={event => setSearch(event.target.value)} aria-label="Search characters" />
          <div className="roster">
            {shown.map(unit => (
              <button
                key={unit.id}
                type="button"
                draggable
                className="pick"
                onDragStart={event => { event.dataTransfer.setData('text/plain', unit.id); event.dataTransfer.effectAllowed = 'copy'; setLooking(unit.id); }}
                onClick={() => use(unit.id)}
                title={`${unit.name}, ${unit.outfit ?? ''}`}
              >
                {onBoard.has(String(unit.chara)) ? <span className="used" title="On your board" /> : null}
                <span className={`gcard${looking && catalog.units[looking]?.chara === unit.chara ? ' foil' : ''}`}>
                  <span className="art"><Thumb unit={unit} /></span>
                  <span className="plate">{unit.name}</span>
                </span>
              </button>
            ))}
            {shown.length === 0 ? <p className="muted">No one by that name</p> : null}
          </div>
        </section>
      </div>
    </div>
  );
}
