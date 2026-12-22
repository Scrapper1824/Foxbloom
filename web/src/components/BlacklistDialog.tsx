import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type Download } from '../api';
import Modal from './Modal';
import Spinner from './Spinner';

/** Never grab a release again for its title: it's removed (or its file deleted) and another one is searched for. */
export default function BlacklistDialog({ d, title, onClose }: { d: Download; title: string; onClose: () => void }) {
  const qc = useQueryClient();
  const blacklist = useMutation({
    mutationFn: () => api.post<{ ok: true; deletedFiles: number; searching: boolean }>(`/api/queue/${d.id}/blacklist`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['queue'] });
      qc.invalidateQueries({ queryKey: ['media'] });
    },
  });
  const imported = d.state === 'imported';
  // Nothing deleted and nothing searched for: say so instead of closing as if the release had been replaced.
  const onlyBlocked = blacklist.data?.deletedFiles === 0 && !blacklist.data.searching;

  if (onlyBlocked) {
    return (
      <Modal title="Release blocked" onClose={onClose}>
        <div className="stack remove-dialog">
          <p className="muted release-text">
            "{d.release_title}" won't be grabbed again for {title}. No file was deleted, because Foxbloom couldn't tell that the file you have
            now came from this download.
          </p>
          <div className="row end">
            <button className="btn" onClick={onClose}>
              OK
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Blacklist this release?" onClose={onClose}>
      <div className="stack remove-dialog">
        <p className="muted release-text">
          {imported ? (
            <>
              "{d.release_title}" won't be grabbed again for {title}. If it's still the file you have, that file is deleted and Foxbloom looks
              for another release.
            </>
          ) : (
            <>
              "{d.release_title}" will be removed and won't be grabbed again for {title}. Foxbloom will look for another release.
            </>
          )}
        </p>
        {blacklist.error && <div className="error-box">{(blacklist.error as Error).message}</div>}
        <div className="row end">
          <button className="btn ghost" onClick={onClose} disabled={blacklist.isPending}>
            Keep it
          </button>
          <button
            className="btn danger-solid"
            disabled={blacklist.isPending}
            // Passed here, not to useMutation: a dialog closed while waiting must not close the next one.
            onClick={() => blacklist.mutate(undefined, { onSuccess: (r) => (r.deletedFiles || r.searching) && onClose() })}
          >
            {blacklist.isPending && <Spinner />}
            {imported ? 'Blacklist and delete' : 'Blacklist'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
