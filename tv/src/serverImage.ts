import { useEffect, useState } from 'preact/hooks';

/**
 * True when an <img> for src would be blocked: the Android TV app's page is https, and its browser turns a plain-http
 * picture address into https (which a Foxbloom server on the home network doesn't answer), even with mixed content
 * allowed. Ordinary requests are not changed, so such a picture is fetched and shown from memory instead.
 */
export function needsFetch(src: string, pageProtocol?: string): boolean {
  const page = pageProtocol !== undefined ? pageProtocol : typeof location !== 'undefined' ? location.protocol : '';
  return page === 'https:' && /^http:/i.test(src);
}

/** The address to put in <img src> for a picture on the Foxbloom server: src itself, or a blob: copy when it must be fetched. */
export function useServerImage(src: string | null, pageProtocol?: string): { src: string | null; failed: boolean } {
  const fetchIt = !!src && needsFetch(src, pageProtocol);
  const [got, setGot] = useState<{ for: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!src || !fetchIt) return;
    let live = true;
    let url: string | null = null;
    fetch(src)
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.blob();
      })
      .then(
        (b) => {
          url = URL.createObjectURL(b);
          if (live) setGot({ for: src, url: url });
          else URL.revokeObjectURL(url);
        },
        () => {
          if (live) setGot({ for: src, url: null });
        },
      );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [src, fetchIt]);
  if (!src) return { src: null, failed: false };
  if (!fetchIt) return { src: src, failed: false };
  if (!got || got.for !== src) return { src: null, failed: false };
  return { src: got.url, failed: !got.url };
}
