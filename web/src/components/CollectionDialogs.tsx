import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type CollectionDetail, type CollectionSummary, type Media, type MediaType } from '../api';
import { changes, countText } from '../collectionText';
import Icon from './Icon';
import Modal from './Modal';
import Poster from './Poster';
import Spinner from './Spinner';

const KIND: Record<MediaType, string> = { movie: 'Movie', show: 'TV show', anime: 'Anime' };

/** After any change: the list, the hidden ones and the open collection. */
function useCollectionsChanged() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['collections'] });
}

/** Names a new collection, or renames one. An automatic one with its name cleared gets its own name back. */
export function CollectionNameDialog({ collection, onClose, onMade }: { collection?: CollectionSummary; onClose: () => void; onMade?: (id: number) => void }) {
  const [name, setName] = useState(collection?.name ?? '');
  const changed = useCollectionsChanged();
  const save = useMutation({
    mutationFn: (value: string) => (collection ? api.patch<{ id?: number }>(`/api/collections/${collection.id}`, { name: value }) : api.post<{ id?: number }>('/api/collections', { name: value })),
    onSuccess: async (r) => {
      await changed();
      if (r.id) onMade?.(r.id);
      onClose();
    },
  });
  return (
    <Modal title={collection ? 'Rename collection' : 'New collection'} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(name);
        }}
      >
        <input className="input" autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, for example Christmas movies" aria-label="Name" />
        {save.error && <div className="error-box">{(save.error as Error).message}</div>}
        <div className="row end">
          {collection?.renamed && (
            <button type="button" className="btn ghost" disabled={save.isPending} onClick={() => save.mutate('')}>
              Use the original name
            </button>
          )}
          <button type="button" className="btn ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <button className="btn primary" disabled={save.isPending || !name.trim()}>
            {save.isPending && <Spinner />}
            {collection ? 'Rename' : 'Create'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Which titles of the library are in a collection: tick to add, untick to take out. */
export function CollectionTitlesDialog({ collection, onClose }: { collection: CollectionDetail; onClose: () => void }) {
  const [before] = useState(() => new Set(collection.items.map((i) => i.id)));
  const [picked, setPicked] = useState(before);
  const [filter, setFilter] = useState('');
  const changed = useCollectionsChanged();
  const media = useQuery({ queryKey: ['media', 'all'], queryFn: () => api.get<Media[]>('/api/media') });
  // The ones already in it come first, and stay where they are while ticking.
  const sorted = useMemo(() => [...(media.data ?? [])].sort((a, b) => Number(before.has(b.id)) - Number(before.has(a.id))), [media.data, before]);
  const list = sorted.filter((m) => m.title.toLowerCase().includes(filter.trim().toLowerCase()));
  const diff = changes(before, picked);
  const save = useMutation({
    mutationFn: () => api.patch(`/api/collections/${collection.id}`, diff),
    onSuccess: async () => {
      await changed();
      onClose();
    },
  });
  const toggle = (id: number) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  return (
    <Modal title={`Titles in ${collection.name}`} onClose={onClose}>
      <label className="search-field pick-search">
        <Icon name="search" size={17} />
        <input className="input" autoFocus placeholder="Find in your library" aria-label="Find in your library" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </label>
      {media.isLoading && <div className="loading">Loading…</div>}
      {media.error && <div className="error-box">{(media.error as Error).message}</div>}
      {media.data && !list.length && <div className="empty">{filter ? `Nothing matches “${filter}”.` : 'Your library is empty.'}</div>}
      <div className="pick-list">
        {list.map((m) => (
          <label key={m.id} className="pick-row">
            <input type="checkbox" checked={picked.has(m.id)} onChange={() => toggle(m.id)} />
            <span className="pick-poster" aria-hidden>
              <Poster src={m.poster} title={m.title} />
            </span>
            <span>
              {m.title}
              <span className="muted small block">{[KIND[m.type], m.year].filter(Boolean).join(' · ')}</span>
            </span>
          </label>
        ))}
      </div>
      {save.error && <div className="error-box">{(save.error as Error).message}</div>}
      <div className="row end">
        <button className="btn ghost" onClick={onClose} disabled={save.isPending}>
          Cancel
        </button>
        <button className="btn primary" disabled={save.isPending || (!diff.add.length && !diff.remove.length)} onClick={() => save.mutate()}>
          {save.isPending && <Spinner />} Save
        </button>
      </div>
    </Modal>
  );
}

/** From a title's page: which collections it's in, with a new one made on the spot. */
export function AddToCollectionDialog({ id, title, onClose }: { id: number; title: string; onClose: () => void }) {
  const list = useQuery({ queryKey: ['collections'], queryFn: () => api.get<CollectionSummary[]>('/api/collections') });
  const changed = useCollectionsChanged();
  /** Ticks changed here; the rest follow what the server says. */
  const [ticks, setTicks] = useState<Record<number, boolean>>({});
  const [name, setName] = useState('');
  const isIn = (c: CollectionSummary) => c.items.some((i) => i.id === id);
  const todo = (list.data ?? []).filter((c) => ticks[c.id] !== undefined && ticks[c.id] !== isIn(c));
  const save = useMutation({
    mutationFn: async () => {
      if (name.trim()) await api.post('/api/collections', { name, add: [id] });
      for (const c of todo) await api.patch(`/api/collections/${c.id}`, ticks[c.id] ? { add: [id] } : { remove: [id] });
    },
    onSuccess: onClose,
    // Also after an error: some of it may have been saved.
    onSettled: changed,
  });
  return (
    <Modal title={`Add ${title} to a collection`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {list.isLoading && <div className="loading">Loading…</div>}
        {list.error && <div className="error-box">{(list.error as Error).message}</div>}
        {!!list.data?.length && (
          <div className="pick-list">
            {list.data.map((c) => (
              <label key={c.id} className="pick-row">
                <input type="checkbox" checked={ticks[c.id] ?? isIn(c)} onChange={(e) => setTicks({ ...ticks, [c.id]: e.target.checked })} />
                <span className="pick-poster" aria-hidden>
                  <Poster src={c.poster} title={c.name} />
                </span>
                <span>
                  {c.name}
                  <span className="muted small block">{countText(c.items)}</span>
                </span>
              </label>
            ))}
          </div>
        )}
        <label className="field">
          <span className="field-label">New collection</span>
          <input className="input" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, for example Christmas movies" />
        </label>
        {save.error && <div className="error-box">{(save.error as Error).message}</div>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <button className="btn primary" disabled={save.isPending || (!todo.length && !name.trim())}>
            {save.isPending && <Spinner />} Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
