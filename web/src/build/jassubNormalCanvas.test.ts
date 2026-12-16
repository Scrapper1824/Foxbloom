import { describe, expect, it } from 'vitest';
import { jassubNormalCanvas } from './jassubNormalCanvas';

const run = (code: string, id: string) => {
  const t = jassubNormalCanvas().transform as (code: string, id: string) => { code: string } | null;
  return t(code, id);
};

describe('jassubNormalCanvas', () => {
  it('turns off the low-latency canvas in JASSUB worker files', () => {
    const out = run('getContext("webgl2", { alpha: true, desynchronized: true, stencil: false })', 'C:\\x\\node_modules\\jassub\\dist\\worker\\renderers\\webgl2-renderer.js');
    expect(out?.code).toBe('getContext("webgl2", { alpha: true, desynchronized: false, stencil: false })');
  });

  it('changes every occurrence in the file', () => {
    const out = run('a({desynchronized: true}); b({desynchronized: true})', '/x/node_modules/jassub/dist/worker/renderers/2d-renderer.js');
    expect(out?.code).toBe('a({desynchronized: false}); b({desynchronized: false})');
  });

  it('leaves other files alone', () => {
    expect(run('desynchronized: true', '/x/src/pages/Watch.tsx')).toBeNull();
    expect(run('desynchronized: true', '/x/node_modules/jassub/dist/jassub.js')).toBeNull();
  });
});
