export function avatarIdentitySeed(identity: string): number {
  let hash = 0;
  for (let index = 0; index < identity.length; index++) {
    hash = (hash << 5) - hash + identity.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash);
}

/** Two eyes of one size, placed by their centres in the avatar's own view box. */
export interface AvatarEyes {
  readonly width: number;
  readonly height: number;
  readonly leftCx: number;
  readonly rightCx: number;
  readonly cy: number;
}

/** The pair as fully rounded bars, the face every organic and shipped-shape avatar wears. */
export function avatarEyeRects(eyes: AvatarEyes) {
  return [eyes.leftCx, eyes.rightCx].map((cx) => ({
    x: cx - eyes.width / 2,
    y: eyes.cy - eyes.height / 2,
    width: eyes.width,
    height: eyes.height,
    rx: eyes.width / 2,
  }));
}
