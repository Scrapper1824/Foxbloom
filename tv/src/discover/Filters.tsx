import { useEffect, useRef, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { Segmented } from '../components/Segmented';
import { ToggleChip } from '../components/ToggleChip';
import { TopBar } from '../components/TopBar';
import { useFocusWhenReady } from '../screens/useFocus';
import { useLoad } from '../screens/useLoad';
import type { Session } from '../session';
import type { MediaType } from '../types';
import { AUDIO, DECADES, emptyFilters, FORMATS, LANGUAGES, RATINGS, SEASONS, SORTS, STATUSES, type Filters } from './data';

interface Genre {
  id: string;
  name: string;
  group?: 'genre' | 'theme';
}

function toggled(list: string[], v: string): string[] {
  const i = list.indexOf(v);
  return i >= 0 ? list.slice(0, i).concat(list.slice(i + 1)) : list.concat([v]);
}

function Field({ label, children }: { label: string; children: any }) {
  return (
    <div class="filter-field">
      <h2 class="filter-label">{label}</h2>
      {children}
    </div>
  );
}

function Chips({ id, options, on, onToggle }: { id: string; options: [string, string][]; on: string[]; onToggle: (v: string) => void }) {
  return (
    <div class="chip-wrap">
      {options.map(([v, label]) => (
        <ToggleChip key={v} dataKey={id + ':' + v} on={on.indexOf(v) >= 0} onToggle={() => onToggle(v)}>
          {label}
        </ToggleChip>
      ))}
    </div>
  );
}

function FiltersScreen({ session, type }: { session: Session; type: MediaType }) {
  const nav = useNav();
  const [f, setF] = useState<Filters>(session.discoverFilters[type]);
  const genres = useLoad<Genre[]>(session, '/api/discover/genres?type=' + type);
  // Focus the first control one render after mounting: App focuses a new screen's first button (the menu bar) after the
  // children's own layout effects, so asking on the first render would be overridden.
  const body = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  useFocusWhenReady(body, ready);
  const set = (patch: Partial<Filters>) => {
    const next = { ...session.discoverFilters[type], ...patch };
    session.discoverFilters[type] = next;
    setF(next);
  };
  const decade = DECADES.filter((d) => d[0] === f.yearFrom && d[1] === f.yearTo)[0];
  const decadeValue = decade ? decade[2] : '';
  return (
    <div class="browse" data-type={type}>
      <TopBar session={session} />
      <div class="browse-body filters-body" data-scroll-area ref={body}>
        <div class="filter-actions">
          <button data-focusable data-key="filters:show" class="btn btn-play" onClick={() => nav.pop()}>
            Show results
          </button>
          <button data-focusable data-key="filters:clear" class="btn" onClick={() => set(emptyFilters())}>
            Clear all
          </button>
        </div>
        <Field label="Sort">
          <Segmented id="fsort" options={SORTS[type]} value={f.sort} onPick={(v) => set({ sort: v })} />
        </Field>
        <Field label="Status">
          <Segmented id="fstatus" options={STATUSES[type]} value={f.status} onPick={(v) => set({ status: v })} />
        </Field>
        <Field label="Rating">
          <Segmented id="frating" options={RATINGS} value={f.minRating} onPick={(v) => set({ minRating: v })} />
        </Field>
        <Field label="Years">
          <Segmented
            id="fyears"
            options={DECADES.map((d) => [d[2], d[2]] as [string, string])}
            value={decadeValue}
            onPick={(label) => {
              const d = DECADES.filter((x) => x[2] === label)[0];
              if (d) set({ yearFrom: d[0], yearTo: d[1] });
            }}
          />
        </Field>
        {type === 'anime' ? (
          <div>
            <Field label="Audio">
              <Segmented id="faudio" options={AUDIO} value={f.audio} onPick={(v) => set({ audio: v })} />
            </Field>
            <Field label="Format">
              <Chips id="format" options={FORMATS} on={f.formats} onToggle={(v) => set({ formats: toggled(f.formats, v) })} />
            </Field>
            <Field label="Season">
              <Segmented id="fseason" options={SEASONS} value={f.season} onPick={(v) => set({ season: v })} />
            </Field>
          </div>
        ) : (
          <Field label="Language">
            <Segmented id="flang" options={LANGUAGES} value={f.language} onPick={(v) => set({ language: v })} />
          </Field>
        )}
        <Field label="Genres">
          {genres.error ? (
            <p class="note">Couldn't load the genres.</p>
          ) : !genres.data ? (
            <p class="note">Loading…</p>
          ) : (
            <Chips id="genre" options={genres.data.map((g) => [g.id, g.name] as [string, string])} on={f.genres} onToggle={(v) => set({ genres: toggled(f.genres, v) })} />
          )}
        </Field>
      </div>
    </div>
  );
}

/** Filters for one Discover tab. Changes go straight to the session, so Discover shows them on Back. */
export function filtersScreen(session: Session, type: MediaType): Screen {
  return { name: 'filters', render: () => <FiltersScreen session={session} type={type} /> };
}
