import { describe, expect, it } from 'vitest';
import { speakableText } from '../src/ui/voice';
import { rateArg } from '../electron/voice';

describe('read aloud', () => {
  it('turns markdown into speakable text', () => {
    const t = speakableText('## Titel\n- **Eins** mit `code`\n- [Link](https://x.de)\n```js\nconst a = 1;\n```\nFertig.');
    expect(t).toBe('Titel\nEins mit code\nLink\nFertig.');
  });
  it('formats rates for edge-tts', () => {
    expect(rateArg(-5)).toBe('-5%');
    expect(rateArg(10)).toBe('+10%');
    expect(rateArg(500)).toBe('+100%');
  });
});
