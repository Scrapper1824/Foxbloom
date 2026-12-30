import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api, type CollectionSummary } from '../api';
import { useIsAdmin } from '../components/AuthGate';
import { CollectionNameDialog } from '../components/CollectionDialogs';
import Icon from '../components/Icon';
import LibraryTabs from '../components/LibraryTabs';
import Poster from '../components/Poster';
import { countText } from '../collectionText';
import { rememberLibraryType } from '../libraryType';

function CollectionCard({ c, mine }: { c: CollectionSummary; mine: boolean }) {
  return (
    <Link to={`/collections/${c.id}`} className="card link-card collection-card">
      <Poster src={c.poster} title={c.name} />
      <div className="card-body">
        <div className="card-title" title={c.name}>
          {c.name}
        </div>
        <div className="muted small">{countText(c.items)}{mine ? ' · Yours' : ''}</div>
      </div>
    </Link>
  );
}

/** Library → Collections: titles that belong together, grouped by Foxbloom or by an admin. */
export default function Collections() {
  useEffect(() => rememberLibraryType('collections'), []);
  const isAdmin = useIsAdmin();
  const navigate = useNavigate();
  const [filter, setFilter] = useState('');
  const [making, setMaking] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const all = useQuery({ queryKey: ['collections'], queryFn: () => api.get<CollectionSummary[]>('/api/collections'), refetchInterval: 30_000 });
  const hidden = useQuery({ queryKey: ['collections', 'hidden'], queryFn: () => api.get<CollectionSummary[]>('/api/collections?hidden=true'), enabled: isAdmin });
  const list = (all.data ?? []).filter((c) => c.name.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <div className="page">
      <header className="page-header library-header">
        <div>
          <h1>Collections</h1>
          <LibraryTabs />
          <p className="muted">{all.data ? `${all.data.length} ${all.data.length === 1 ? 'collection' : 'collections'}` : ' '}</p>
        </div>
        <div className="row library-tools">
          <label className="search-field">
            <Icon name="search" size={17} />
            <input className="input" placeholder="Find in collections" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find in collections" />
          </label>
          {isAdmin && (
            <button className="btn primary" onClick={() => setMaking(true)}>
              New collection
            </button>
          )}
        </div>
      </header>

      {all.isLoading && <div className="loading">Loading…</div>}
      {all.error && !all.data && <div className="error-box">{(all.error as Error).message}</div>}
      {all.data && !all.data.length && (
        <div className="empty-state">
          <h2>No collections yet</h2>
          <p className="muted">
            Movies and shows that belong together are grouped here once there are two or more of them.{isAdmin ? ' You can also make your own.' : ''}
          </p>
        </div>
      )}
      {!!all.data?.length && !list.length && <div className="empty">Nothing matches “{filter}”.</div>}

      <div className="grid">
        {list.map((c) => (
          <CollectionCard key={c.id} c={c} mine={isAdmin && !c.auto} />
        ))}
      </div>

      {isAdmin && !!hidden.data?.length && (
        <section className="collections-hidden">
          <button className="btn small ghost" aria-expanded={showHidden} onClick={() => setShowHidden(!showHidden)}>
            {showHidden ? 'Close hidden collections' : `Hidden collections (${hidden.data.length})`}
          </button>
          {showHidden && (
            <div className="grid">
              {hidden.data.map((c) => (
                <CollectionCard key={c.id} c={c} mine={false} />
              ))}
            </div>
          )}
        </section>
      )}
      {making && <CollectionNameDialog onClose={() => setMaking(false)} onMade={(id) => navigate(`/collections/${id}`)} />}
    </div>
  );
}
