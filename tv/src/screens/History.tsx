import { useEffect, useState } from 'preact/hooks';
import { useNav, type Screen } from '../app';
import { ListPage } from '../components/ListPage';
import { ListRow, type BadgeTone } from '../components/ListRow';
import type { Session, SessionInfo } from '../session';
import { timeAgo } from '../time';
import type { HistoryItem } from '../types';
import { LoadError } from './useLoad';
import { usePoll } from './usePoll';
import { titleScreen } from './Title';

const EVENT_TONE: Record<string, BadgeTone> = {
  grabbed: 'info',
  imported: 'ok',
  moved: 'info',
  failed: 'danger',
  added: 'muted',
  removed: 'muted',
  refreshed: 'muted',
  search: 'warn',
};

export function historyScreen(session: Session): Screen {
  return { name: 'history', render: () => <History session={session} /> };
}

/** What Foxbloom has done lately: grabbed, imported, failed, searched. A row with a title opens it. */
function History({ session }: { session: Session }) {
  const nav = useNav();
  // Waits for the same answer as the menu bar, so the page and its icons appear together.
  const [info, setInfo] = useState<SessionInfo | null>(null);
  useEffect(() => {
    let live = true;
    session.info().then((i) => live && setInfo(i), () => {}); // no answer: no extras
    return () => {
      live = false;
    };
  }, [session]);
  const list = usePoll<HistoryItem[]>(session, '/api/history', () => 10000);
  const ready = !!info && (!!list.data || !!list.error);

  let body;
  if (list.error) body = <LoadError message={list.error} onRetry={list.retry} />;
  else if (!list.data || !info) body = <p class="loading">Loading…</p>;
  else if (!list.data.length) body = <p class="note">No activity yet.</p>;
  else
    body = (
      <div>
        {list.data.map((h) => {
          const titled = !!(h.media_id && h.media_title);
          return (
            <ListRow
              key={h.id}
              id={h.id}
              focusKey={'hist:' + h.id}
              title={titled ? h.media_title! : h.message}
              sub={titled ? h.message : undefined}
              wrapSub
              badge={{ text: h.event, tone: EVENT_TONE[h.event] || 'muted' }}
              badgeNote={timeAgo(h.created_at)}
              onOpen={titled ? () => nav.push(titleScreen(session, h.media_id!)) : undefined}
              actions={[]}
            />
          );
        })}
      </div>
    );

  return (
    <ListPage session={session} active="history" ready={ready} title="History">
      {body}
    </ListPage>
  );
}
