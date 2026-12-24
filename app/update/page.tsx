'use client';

import { useEffect } from 'react';
import { loadCatalog, packFiles, type Selection } from '@/lib/catalog';
import { decodeShare } from '@/lib/core.js';

/** Framed by an installed extension's update tab: builds its set with the newest code and characters and hands the files back. */
export default function UpdatePage() {
  useEffect(() => {
    const query = new URLSearchParams(window.location.hash.slice(1));
    const to = query.get('to') ?? '';
    window.history.replaceState(null, '', window.location.pathname);
    if (window.parent === window || !to.startsWith('chrome-extension://')) return;
    const send = (message: object) => window.parent.postMessage(message, to);
    (async () => {
      const selection = { ...(decodeShare(query.get('share') ?? '') as Selection), name: query.get('name') ?? 'My ChessDerby set' };
      send({ files: await packFiles(await loadCatalog(), selection, progress => send({ progress })) });
    })().catch(problem => send({ error: problem.message }));
  }, []);

  return (
    <>
      <title>Update · ChessDerby</title>
      <p>Updates start from the extension: open it and press Update.</p>
    </>
  );
}
