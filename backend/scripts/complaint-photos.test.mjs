import test from 'node:test';
import assert from 'node:assert/strict';
import { detectComplaintImageKind } from '../utils/complaintPhotos.js';

test('detectComplaintImageKind accepts PNG, JPEG, and WebP magic bytes and rejects non-images', () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
  const jpg = Buffer.from([255, 216, 255, 224, 0, 16]);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]);
  const pdf = Buffer.from('%PDF-1.7');

  assert.deepEqual(detectComplaintImageKind(png), ['png', 'image/png']);
  assert.deepEqual(detectComplaintImageKind(jpg), ['jpg', 'image/jpeg']);
  assert.deepEqual(detectComplaintImageKind(webp), ['webp', 'image/webp']);
  assert.equal(detectComplaintImageKind(pdf), null);
  assert.equal(detectComplaintImageKind(Buffer.alloc(0)), null);
});
