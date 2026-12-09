import { z } from 'zod';

export const AVATAR_ICONS = [
  { id: 'popcorn', label: 'Popcorn' },
  { id: 'alien', label: 'Alien' },
  { id: 'cat', label: 'Cat' },
  { id: 'fox', label: 'Fox' },
  { id: 'schnauzer', label: 'Black mini schnauzer' },
  { id: 'aussiedoodle', label: 'Marbled Aussiedoodle' },
  { id: 'ghost', label: 'Ghost' },
  { id: 'robot', label: 'Robot' },
  { id: 'rocket', label: 'Rocket' },
  { id: 'star', label: 'Star' },
] as const;

/** A tiny JPEG travels with the profile; no external image URLs or SVGs. */
export const AVATAR_MAX = 6_000;
export const avatarSchema = z.union([
  z.enum(AVATAR_ICONS.map((icon) => icon.id)),
  z
    .string()
    .max(AVATAR_MAX)
    .regex(
      /^data:image\/jpeg;base64,\/9j\/(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/,
    ),
]);
export type Avatar = z.output<typeof avatarSchema>;

/** An uploaded picture rather than one of the built-in icons. */
export function isPhoto(avatar: Avatar | null | undefined): avatar is Avatar {
  return typeof avatar === 'string' && avatar.startsWith('data:');
}

export function avatarIcon(avatar: Avatar | null | undefined) {
  return AVATAR_ICONS.find((icon) => icon.id === avatar);
}

export const AVATAR_COLORS = [
  { value: '#f7d58a', label: 'Butter' },
  { value: '#e7c7db', label: 'Rose' },
  { value: '#c6dce8', label: 'Sky' },
  { value: '#ccdec3', label: 'Sage' },
  { value: '#d2cbe8', label: 'Lilac' },
  { value: '#f2c1a4', label: 'Peach' },
] as const;
export const avatarColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((color) => color.toLowerCase());
export type AvatarColor = z.output<typeof avatarColorSchema>;
