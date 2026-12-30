import { randomBytes } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { unpack } from './unpack.ts';

const pack = (bytes: Buffer) => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(bytes.length);
  return Buffer.concat([size, deflateRawSync(bytes, { level: 9 })]).toString('base64');
};

it('gives back what was packed', () => {
  const words = Array.from({ length: 40_000 }, (_, i) => `${(i * 7919) % 1000} of ${i % 13}`).join(' ');
  for (const text of [words, words.slice(0, 5_000), 'ab'.repeat(3_000) + words]) expect(Buffer.from(unpack(pack(Buffer.from(text)))).toString()).toBe(text);
});

it('refuses anything else', () => {
  expect(() => unpack(pack(randomBytes(500)))).toThrow('not a packed binary');
  expect(() => unpack('not base64!')).toThrow();
});
