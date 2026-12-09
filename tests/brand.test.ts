import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';

for (const size of [16, 24, 32, 48, 64, 128]) {
  test(`toolbar symbol at ${size}px has transparent padding, not a square backdrop`, async () => {
    const { data, info } = await sharp(`apps/extension/public/${size}.png`)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(info.width, size);
    assert.equal(info.height, size);
    for (const pixel of [0, size - 1, (size - 1) * size, size * size - 1]) {
      assert.equal(data[pixel * 4 + 3], 0);
    }
    assert.ok(
      data.some((value, index) => index % 4 === 3 && value === 255),
      'The symbol itself must remain opaque',
    );
  });
}
