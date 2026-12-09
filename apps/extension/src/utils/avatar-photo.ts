import { AVATAR_MAX, type Avatar } from '@watchsesh/shared';

/** Crop locally to a tiny square; only this thumbnail is shared with the room. */
export async function avatarPhoto(file: File): Promise<Avatar> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw new Error('Choose a JPG, PNG or WebP photo.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Choose a photo smaller than 5 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This photo could not be opened. Try another.');
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 64, 64);
    context.drawImage(
      image,
      (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      64,
      64,
    );
    for (const quality of [0.8, 0.65, 0.5]) {
      const photo = canvas.toDataURL('image/jpeg', quality);
      if (photo.length <= AVATAR_MAX) return photo;
    }
    throw new Error('Try a different photo.');
  } catch (error) {
    if (error instanceof Error && error.name !== 'EncodingError') throw error;
    throw new Error('This photo could not be opened. Try another.', { cause: error });
  } finally {
    URL.revokeObjectURL(url);
  }
}
