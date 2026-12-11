import type { Screen } from '../app';
import type { Session } from '../session';

export interface ReleaseScope {
  mediaId: number;
  /** Shown in the heading: the title, "Title season 2", "Title S1E3". */
  label: string;
  season?: number;
  episodeId?: number;
}

/** Choose a release to download by hand (the full screen arrives in the next task). */
export function releasesScreen(session: Session, scope: ReleaseScope): Screen {
  return { name: 'releases', render: () => <Releases session={session} scope={scope} /> };
}

function Releases({ scope }: { session: Session; scope: ReleaseScope }) {
  return (
    <div class="browse-body list-body">
      <h1>Choose a release · {scope.label}</h1>
    </div>
  );
}
