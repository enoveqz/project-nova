import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, createZip } from '../src/core/zip';

describe('zip writer', () => {
  it('writes a valid stored ZIP', () => {
    const data = new TextEncoder().encode('hello');
    const zip = createZip([{ name: 'a.txt', data }, { name: 'b/c.txt', data: new Uint8Array([1, 2, 3]) }]);
    const v = new DataView(zip.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint32(14, true)).toBe(0x3610a686); // crc32("hello")
    const end = zip.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    const cdOffset = v.getUint32(end + 16, true);
    expect(v.getUint32(cdOffset, true)).toBe(0x02014b50);
    expect(base64ToBytes(bytesToBase64(zip))).toEqual(zip);
  });
});
