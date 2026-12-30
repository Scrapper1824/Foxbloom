import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type CollectionDetail } from '../api';
import { useAmbient } from '../ambient';
import { useIsAdmin } from '../components/AuthGate';
import { CollectionNameDialog, CollectionTitlesDialog } from '../components/CollectionDialogs';
import LibraryCard from '../components/LibraryCard';
import Modal from '../components/Modal';
import { countText } from '../collectionText';
import { useWatchTags } from '../watchTags';

/** One collection: its titles, oldest first. Admins can change it here. */
export default function Collection() {
  const { id } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const watchTag = useWatchTags();
  const [dialog, setDialog] = useState<'name' | 'titles' | 'delete' | null>(null);
  const q = useQuery({ queryKey: ['collections', 'detail', id], queryFn: () => api.get<CollectionDetail>(`/api/collections/${id}`), refetchInterval: 15_000 });
  const changed = () => qc.invalidateQueries({ queryKey: ['collections'] });
  const hide = useMutation({ mutationFn: (hidden: boolean) => api.patch(`/api/collections/${id}`, { hidden }), onSuccess: changed });
  const remove = useMutation({
    mutationFn: () => api.del(`/api/collections/${id}`),
    onSuccess: () => {
      navigate('/collections', { replace: true });
      // This page's own answer is gone too; asking for it again would only fail.
      qc.removeQueries({ queryKey: ['collections', 'detail', id] });
      void qc.invalidateQueries({ queryKey: ['collections'] });
    },
  });
  useAmbient(q.data?.poster);

  const back = (
    <Link to="/collections" className="muted small collection-back">
      ‹ Collections
    </Link>
  );
  if (q.isLoading) return <div className="page loading">Loading…</div>;
  if (!q.data)
    return (
      <div className="page">
        {back}
        <div className="error-box">{(q.error as Error)?.message === 'Not found' ? 'This collection isn’t here any more.' : ((q.error as Error)?.message ?? 'Not found')}</div>
      </div>
    );
  const c = q.data;
  return (
    <div className="page">
      <header className="page-header library-header">
        <div>
          {back}
          <h1>{c.name}</h1>
          <p className="muted">
            {countText(c.items)}
            {isAdmin && (c.auto ? ' · Grouped automatically' : ' · Yours')}
            {c.hidden && ' · Hidden'}
          </p>
        </div>
        {isAdmin && (
          <div className="row collection-actions">
            <button className="btn primary" onClick={() => setDialog('titles')}>
              Add or remove titles
            </button>
            <button className="btn" onClick={() => setDialog('name')}>
              Rename
            </button>
            {c.auto ? (
              <button className="btn" disabled={hide.isPending} onClick={() => hide.mutate(!c.hidden)}>
                {c.hidden ? 'Show again' : 'Hide'}
              </button>
            ) : (
              <button className="btn danger" onClick={() => setDialog('delete')}>
                Delete
              </button>
            )}
          </div>
        )}
      </header>
      {hide.error && <div className="error-box">{(hide.error as Error).message}</div>}
      {c.hidden && <div className="notice collection-note">This collection is hidden from the Library. You can find it at the bottom of Collections.</div>}
      {!c.titles.length && (
        <div className="empty-state">
          <h2>Nothing in it yet</h2>
          <p className="muted">Add titles here, or with “Add to collection” on a title’s page.</p>
        </div>
      )}
      <div className="grid">
        {c.titles.map((m) => (
          <LibraryCard key={m.id} m={m} watchTag={watchTag} />
        ))}
      </div>

      {dialog === 'name' && <CollectionNameDialog collection={c} onClose={() => setDialog(null)} />}
      {dialog === 'titles' && <CollectionTitlesDialog collection={c} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <Modal title={`Delete ${c.name}?`} onClose={() => setDialog(null)}>
          <p className="muted">Only the collection goes. Its titles stay in your library.</p>
          {remove.error && <div className="error-box">{(remove.error as Error).message}</div>}
          <div className="row end">
            <button className="btn ghost" onClick={() => setDialog(null)} disabled={remove.isPending}>
              Cancel
            </button>
            <button className="btn danger-solid" onClick={() => remove.mutate()} disabled={remove.isPending}>
              Delete collection
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
