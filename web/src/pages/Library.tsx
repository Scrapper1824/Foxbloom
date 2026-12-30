import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, typeLabel, type Media, type MediaType } from '../api';
import LibraryCard from '../components/LibraryCard';
import LibraryTabs from '../components/LibraryTabs';
import { useWatchTags } from '../watchTags';
import { rememberLibraryType } from '../libraryType';
import Spinner from '../components/Spinner';
import Icon from '../components/Icon';

export function StatusBadge({ m }: { m: Media }) {
  if (m.search?.running)
    return (
      <span className="badge info row-inline">
        <Spinner size={10} /> Searching
      </span>
    );
  if (m.pendingSuggestions) return <span className="badge bundle">Choose bundle</span>;
  if (m.downloading) return <span className="badge info">Downloading</span>;
  if (m.type === 'movie') {
    if (m.has_file) return <span className="badge ok">Downloaded</span>;
    return <span className={`badge ${m.monitored ? 'warn' : 'muted'}`}>{m.monitored ? 'Missing' : 'Unmonitored'}</span>;
  }
  const complete = m.episodeCount > 0 && m.episodeFileCount >= m.episodeCount;
  return (
    <span className={`badge ${complete ? 'ok' : m.episodeFileCount ? 'info' : m.monitored ? 'warn' : 'muted'}`}>
      {m.episodeFileCount}/{m.episodeCount} eps
    </span>
  );
}

export default function Library({ type }: { type: MediaType }) {
  useEffect(() => rememberLibraryType(type), [type]);
  const watchTag = useWatchTags();
  const [filter, setFilter] = useState('');
  const media = useQuery({
    queryKey: ['media', type],
    queryFn: () => api.get<Media[]>(`/api/media?type=${type}`),
    refetchInterval: 15000,
  });
  const list = (media.data ?? []).filter((m) => m.title.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="page">
      <header className="page-header library-header">
        <div>
          <h1>{typeLabel[type]}</h1>
          <LibraryTabs />
          <p className="muted">{media.data ? `${media.data.length} ${media.data.length === 1 ? 'title' : 'titles'}` : ' '}</p>
        </div>
        <div className="row library-tools">
          <label className="search-field">
            <Icon name="search" size={17} />
            <input className="input" placeholder={`Find in ${typeLabel[type].toLowerCase()}`} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={`Find in ${typeLabel[type].toLowerCase()}`} />
          </label>
          <Link to="/discover" className="btn primary">
            Request
          </Link>
        </div>
      </header>

      {media.isLoading && <div className="loading">Loading…</div>}
      {media.data && !media.data.length && (
        <div className="empty-state">
          <h2>No {typeLabel[type].toLowerCase()} yet</h2>
          <p className="muted">Request one from Discover and it shows up here once it's downloaded.</p>
          <Link to="/discover" className="btn primary">
            Go to Discover
          </Link>
        </div>
      )}
      {media.data && media.data.length > 0 && !list.length && <div className="empty">Nothing matches “{filter}”.</div>}

      <div className="grid">
        {list.map((m) => (
          <LibraryCard key={m.id} m={m} watchTag={watchTag} />
        ))}
      </div>
    </div>
  );
}
