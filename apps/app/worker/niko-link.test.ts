import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const file = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

describe('the page Superior Niko shows to link this app', () => {
  it('may be framed by Superior Niko alone, and can do less than the app', () => {
    const blocks = file('_headers').replace(/^#.*\n/gm, '').split(/\n(?=\/)/);
    const framed = blocks.filter((b) => b.startsWith('/niko-link\n'));
    expect(framed[0]).toContain("default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors https://app.midnightpoetry.studio;");
    expect(framed[0]).toContain('Cross-Origin-Embedder-Policy: require-corp');
    expect(framed[0]).toContain('Cross-Origin-Resource-Policy: same-site');
  });

  it('has nothing inline, and tells the code to Superior Niko alone', () => {
    expect(file('niko-link.html')).not.toMatch(/<script(?![^>]*src=)|<style|\sstyle=|\son[a-z]+=/i);
    const js = file('niko-link.js');
    expect(js.match(/postMessage\([^)]*\)/g)).toEqual(['postMessage(what, NIKO)']);
    expect(js).toContain("const NIKO = 'https://app.midnightpoetry.studio';");
  });

  it('opens inside Superior Niko alone, and says only which page is open', () => {
    const all = file('_headers').replace(/^#.*\n/gm, '').split(/\n(?=\/)/).find((b) => b.startsWith('/*\n'));
    expect(all).toContain('frame-ancestors https://app.midnightpoetry.studio;');
    const js = file('niko-frame.js');
    expect(js.match(/postMessage\([^)]*\)/g)).toEqual(['postMessage(what, NIKO)']);
    expect(js).toContain("const NIKO = 'https://app.midnightpoetry.studio';");
    expect(js).toContain('e.origin !== NIKO || e.source !== window.parent');
    expect(js).not.toMatch(/location\.(href|search|hash)/);
  });
});
