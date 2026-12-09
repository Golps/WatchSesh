import type { AVATAR_ICONS } from '@watchsesh/shared';
import popcorn from '../assets/avatars/popcorn.svg?url';
import alien from '../assets/avatars/alien.svg?url';
import cat from '../assets/avatars/cat.svg?url';
import fox from '../assets/avatars/fox.svg?url';
import schnauzer from '../assets/avatars/schnauzer.svg?url';
import aussiedoodle from '../assets/avatars/aussiedoodle.svg?url';
import ghost from '../assets/avatars/ghost.svg?url';
import robot from '../assets/avatars/robot.svg?url';
import rocket from '../assets/avatars/rocket.svg?url';
import star from '../assets/avatars/star.svg?url';

// Both the extension and website demo resolve these exact bundled assets.
export const avatarArt = {
  popcorn,
  alien,
  cat,
  fox,
  schnauzer,
  aussiedoodle,
  ghost,
  robot,
  rocket,
  star,
} satisfies Record<(typeof AVATAR_ICONS)[number]['id'], string>;
