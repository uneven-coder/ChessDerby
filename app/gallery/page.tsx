'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { characters, loadCatalog, matches, outfitChoices, STATES, type Catalog, type CatalogUnit, type Side, type State } from '@/lib/catalog';
import { Outfits, UnitView, useHold } from '@/components/sprite';

const STATE_TEXT = { hover: 'Hover', drag: 'Drag', attack: 'Attack' } as const;

function Tile({ first, catalog, side }: { first: CatalogUnit; catalog: Catalog; side: Side }) {
  const [shownId, setShownId] = useState(first.id);
  const [near, setNear] = useState(false);
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState<Partial<Record<State, number>>>({});
  const [target, hold] = useHold();
  const holder = useRef<HTMLDivElement>(null);
  const unit = catalog.units[shownId] ?? first;

  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const watch = new IntersectionObserver(entries => setNear(entries.some(entry => entry.isIntersecting)), { rootMargin: '200px' });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  return (
    <article
      className="card tile"
      aria-label={unit.name}
      onPointerMove={event => { if (event.pointerType === 'mouse') setLive(true); }}
      onPointerLeave={event => { if (event.pointerType === 'mouse') setLive(false); }}
      onClick={() => setLive(true)}
      onFocus={() => setLive(true)}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) setLive(false); }}
    >
      <div className="holder" ref={holder}>
        {near ? <UnitView asset={unit.unit} poster={unit} side={side} width={150} target={target} live={live} onProgress={(state, done) => setLoading(now => ({ ...now, [state]: done }))} /> : null}
      </div>
      <h2>{unit.name}</h2>
      <p className="muted">{unit.outfit}</p>
      <Outfits choices={outfitChoices(catalog, unit)} onPick={setShownId} />
      <div className="states" role="group" aria-label="Press and hold to see it react" onPointerDown={() => setLive(true)}>
        {STATES.map(state => (
          <button
            key={state}
            type="button"
            className={`btn small${loading[state] === undefined ? '' : ' fetching'}`}
            style={{ '--done': loading[state] } as React.CSSProperties}
            aria-busy={loading[state] !== undefined}
            {...hold(state)}
          >{STATE_TEXT[state]}</button>
        ))}
      </div>
    </article>
  );
}

export default function GalleryPage() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [side, setSide] = useState<Side>('white');
  const [search, setSearch] = useState('');

  useEffect(() => { loadCatalog().then(setCatalog).catch(problem => setFailure(problem.message)); }, []);
  const units = useMemo(() => (catalog ? characters(catalog) : []), [catalog]);
  const shown = useMemo(() => units.filter(unit => matches(unit, search)), [units, search]);

  return (
    <>
      <title>Gallery · ChessDerby</title>
      <h1>Gallery</h1>
      {failure ? <p className="error" role="alert">{failure}</p> : null}
      {!catalog && !failure ? <p className="muted">Loading…</p> : null}
      {catalog ? (
        <>
          <p className="muted">All {units.length} characters. Point at or tap one to see it move, and press and hold a button to see how it reacts on a board.</p>
          <div className="gallery-tools">
            <input type="search" placeholder="Search by name or outfit" value={search} onChange={event => setSearch(event.target.value)} aria-label="Search" />
            <div className="seg" role="group" aria-label="Side">
              {(['white', 'black'] as Side[]).map(value => <button key={value} type="button" className={side === value ? 'on' : ''} aria-pressed={side === value} onClick={() => setSide(value)}>{value}</button>)}
            </div>
          </div>
          <div className="gallery">{shown.map(unit => <Tile key={unit.id} first={unit} catalog={catalog} side={side} />)}</div>
          {shown.length === 0 ? <p className="muted">No one by that name</p> : null}
        </>
      ) : null}
    </>
  );
}
