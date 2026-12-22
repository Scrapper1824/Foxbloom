import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type Download, type MediaDetail } from '../api';
import { blacklistQuestion, blacklistResult, type BlacklistAnswer } from '../blacklistText';
import Modal from './Modal';
import Spinner from './Spinner';

/** Never grab a release again for its title: it's removed (or its file deleted) and another one is searched for. */
export default function BlacklistDialog({ d: opened, title, onClose }: { d: Download; title: string; onClose: () => void }) {
  const qc = useQueryClient();
  // Refused: the download may have moved on since the dialog opened (finished importing, say), so ask about it as it is now.
  const [refused, setRefused] = useState(false);
  const detail = useQuery({
    queryKey: ['media', 'detail', opened.media_id],
    queryFn: () => api.get<MediaDetail>(`/api/media/${opened.media_id}`),
    enabled: refused,
  });
  const d = (refused && detail.data?.downloads.find((x) => x.id === opened.id)) || opened;
  const imported = d.state === 'imported';

  const blacklist = useMutation({
    // Which wording was on show: the server refuses when an imported file would go without having said so.
    mutationFn: (said: { imported: boolean }) => api.post<BlacklistAnswer>(`/api/queue/${d.id}/blacklist`, said),
    onError: () => setRefused(true),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['queue'] });
      qc.invalidateQueries({ queryKey: ['media'] });
    },
  });
  const result = blacklist.data ? blacklistResult(blacklist.data, d.release_title, title) : null;

  if (result) {
    return (
      <Modal title="Release blocked" onClose={onClose}>
        <div className="stack remove-dialog">
          <p className="muted release-text">{result}</p>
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
    // Not closed while waiting: the answer (or what went wrong) would be lost.
    <Modal title="Blacklist this release?" onClose={() => !blacklist.isPending && onClose()}>
      <div className="stack remove-dialog">
        <p className="muted release-text">{blacklistQuestion(d, title)}</p>
        {blacklist.error && <div className="error-box release-text">{(blacklist.error as Error).message}</div>}
        <div className="row end">
          <button className="btn ghost" onClick={onClose} disabled={blacklist.isPending}>
            Keep it
          </button>
          <button
            className="btn danger-solid"
            disabled={blacklist.isPending}
            onClick={() => blacklist.mutate({ imported }, { onSuccess: (r) => !r.keptFiles && onClose() })}
          >
            {blacklist.isPending && <Spinner />}
            {imported ? 'Blacklist and delete' : 'Blacklist'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
