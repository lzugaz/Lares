import {
  LOGO_BODY_PATH,
  LOGO_HELMET,
  LOGO_AVATAR_LIGHTING as lighting,
  logoAvatarPaint,
} from "@rakazo/core";
import { memo } from "react";

/** Fully vector body. The photographic grain is intentionally simplified. */
export const LogoAvatarBody = memo(function LogoAvatarBody({
  id,
  color,
}: {
  id: string;
  color: string;
}) {
  const paint = logoAvatarPaint(color);
  return (
    <g className="logo-avatar-art">
      <defs>
        <linearGradient id={`body-fill-${id}`} {...lighting.side}>
          <stop stopColor={paint.base} />
          <stop offset=".5" stopColor={paint.base} />
          <stop offset="1" stopColor={paint.shadow} />
        </linearGradient>
        <radialGradient id={`body-light-${id}`} {...lighting.crown}>
          <stop stopColor="white" stopOpacity={lighting.crown.peak} />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d={LOGO_HELMET.crest} fill={paint.crest} />
      <path
        className="logo-avatar-crest-strokes"
        d={LOGO_HELMET.crestStrokes}
        fill="none"
        stroke={paint.crestLight}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      <path d={LOGO_BODY_PATH} fill={`url(#body-fill-${id})`} />
      <path d={LOGO_BODY_PATH} fill={`url(#body-light-${id})`} />
      <path
        d={LOGO_HELMET.brow}
        fill="none"
        stroke={LOGO_HELMET.gold}
        strokeWidth={3.2}
        strokeLinecap="round"
      />
      <path d={LOGO_HELMET.band} fill={LOGO_HELMET.gold} />
      <path d={LOGO_HELMET.visor} fill={paint.visor} />
      <path
        d={LOGO_HELMET.smile}
        fill="none"
        stroke={paint.eye}
        strokeWidth={1.7}
        strokeLinecap="round"
      />
    </g>
  );
});
