import { check, files, view } from './engine.js';
import { fromFiles, fromGitHub, fromHandle, fromZip, SourceError } from './sources.js';
import { sample } from './sample.js';

const READERS = {
  handle: (s, p) => fromHandle(s.handle, p),
  files: (s, p) => fromFiles(s.name, s.list, p),
  zip: (s, p) => fromZip(s.file, p),
  github: (s, p) => fromGitHub(s.repo, p),
  sample: (s) => sample(s.lang),
};

self.addEventListener('message', async ({ data }) => {
  const { id, type } = data;
  const reply = (message) => self.postMessage({ id, ...message });
  try {
    if (type === 'check') {
      const source = await READERS[data.source.kind](data.source, (done, total) => reply({ step: 'read', done, total }));
      if (source.files.size === 0) throw new SourceError('empty');
      reply({ step: 'check', done: 0, total: source.files.size });
      const result = await check(source, { lang: data.lang, offline: data.offline, onProgress: (done, total) => reply({ step: done >= total - 25 ? 'packages' : 'check', done, total }) });
      reply({ result });
    } else if (type === 'view') reply({ result: view(new Set(data.dismissed)) });
    else if (type === 'files') reply({ files: files(new Set(data.dismissed)) });
  } catch (err) {
    reply({ error: err instanceof SourceError ? err.code : 'unknown', detail: err instanceof Error ? err.message : String(err) });
  }
});
