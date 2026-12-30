import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const file = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

describe('the page Superior Niko shows to link this app', () => {
  it('is the only page Superior Niko may frame, and can do less than the app', () => {
    const blocks = file('_headers').split(/\n(?=\/)/);
    const framed = blocks.filter((b) => b.includes('frame-ancestors https://app.midnightpoetry.studio'));
    expect(framed.map((b) => b.split('\n')[0])).toEqual(['/niko-link']);
    expect(framed[0]).toContain("default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors https://app.midnightpoetry.studio;");
    // Without these two its frame stays empty.
    expect(framed[0]).toContain('Cross-Origin-Embedder-Policy: require-corp');
    expect(framed[0]).toContain('Cross-Origin-Resource-Policy: same-site');
    expect(blocks.find((b) => /(^|\n)\/\*\n/.test(b))).toContain("frame-ancestors 'none'");
  });

  it('has nothing inline, and tells the code to Superior Niko alone', () => {
    expect(file('niko-link.html')).not.toMatch(/<script(?![^>]*src=)|<style|\sstyle=|\son[a-z]+=/i);
    const js = file('niko-link.js');
    expect(js.match(/postMessage\([^)]*\)/g)).toEqual(['postMessage(what, NIKO)']);
    expect(js).toContain("const NIKO = 'https://app.midnightpoetry.studio';");
  });
});
