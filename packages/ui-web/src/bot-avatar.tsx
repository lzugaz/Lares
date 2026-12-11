import type { BotAvatarSet, BotColorDef, LaresAvatarStyle } from "@rakazo/contracts";
import {
  BOT_COLOR_LIST,
  BOT_COLORS,
  isBotAvatarFileUrl,
  parseBotAvatarValue,
} from "@rakazo/contracts";
import {
  avatarIdentitySeed,
  avatarPhaseMs,
  avatarSharedTimeMs,
  botLookStyle,
  DEFAULT_BOT_AVATAR_COLOR,
  isRunWorking,
  laresAvatarArt,
  laresStyleMotion,
  resolvePersonaColorDef,
} from "@rakazo/core";
import type { CSSProperties } from "react";
import { memo, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useAvatarGaze } from "./hooks/use-avatar-gaze.js";
import { useAvatarMotionVisibility } from "./hooks/use-avatar-motion-visibility.js";
import { syncAvatarAnimations } from "./lib/sync-avatar-animations.js";
import { cn } from "./lib/utils.js";
import "./styles.css";

export type { BotColorDef };
export { BOT_COLOR_LIST, BOT_COLORS, DEFAULT_BOT_AVATAR_COLOR, resolvePersonaColorDef };

const VIEWBOX_WIDTH = 128;

export function defaultBotAvatarValue(rawColor: string): string {
  const parsed = parseBotAvatarValue(rawColor);
  if (parsed.kind === "color" || parsed.kind === "lares") return parsed.color;
  return DEFAULT_BOT_AVATAR_COLOR;
}

export interface BotAvatarProps {
  color: string;
  avatarSet?: BotAvatarSet;
  size?: number;
  status?: string;
  identity?: string;
  className?: string;
}

export const BotAvatar = memo(function BotAvatar({
  color,
  avatarSet,
  size = 36,
  status,
  identity = "",
  className,
}: BotAvatarProps) {
  const isWorking = isRunWorking(status);
  const [failedImage, setFailedImage] = useState<string>();

  const parsed = useMemo(() => parseBotAvatarValue(color), [color]);
  const imageUrl =
    parsed.kind === "image" &&
    (parsed.imageUrl.startsWith("data:image/") || isBotAvatarFileUrl(parsed.imageUrl))
      ? parsed.imageUrl
      : undefined;
  const avatarColor = parsed.kind === "color" || parsed.kind === "lares" ? parsed.color : undefined;
  const effectiveId = identity || avatarColor || "agent";
  const colorDef = useMemo(
    () => resolvePersonaColorDef(effectiveId, avatarColor),
    [effectiveId, avatarColor],
  );

  if (imageUrl && imageUrl !== failedImage) {
    return (
      <div
        className={cn("rakazo-bot-avatar relative shrink-0 select-none", className)}
        data-working={isWorking}
        style={{ width: size, height: size }}
      >
        <div className="rakazo-bot-avatar-picture relative flex h-full w-full items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
          <img
            src={imageUrl}
            alt=""
            className="h-full w-full object-cover"
            onError={() => setFailedImage(imageUrl)}
          />
        </div>
        {isWorking ? (
          <svg
            className="rakazo-bot-avatar-ring rakazo-bot-avatar-ring-working absolute pointer-events-none"
            style={{
              inset: -4,
              width: size + 8,
              height: size + 8,
            }}
            viewBox="0 0 48 48"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="24"
              cy="24"
              r="22"
              className="stroke-status-working"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeDasharray="45 80"
            />
          </svg>
        ) : null}
      </div>
    );
  }

  return (
    <LaresAvatar
      color={colorDef.hex}
      style={botLookStyle(color, effectiveId, avatarSet)}
      seed={avatarIdentitySeed(effectiveId)}
      size={size}
      isWorking={isWorking}
      className={className}
    />
  );
});

/** A Lares character that moves while its bot works; the seed picks the eye loop. */
function LaresAvatar({
  color,
  style,
  seed,
  size,
  isWorking,
  className,
}: {
  color: string;
  style: LaresAvatarStyle;
  seed: number;
  size: number;
  isWorking: boolean;
  className?: string;
}) {
  const reducedMotion = useSyncExternalStore(
    subscribeToReducedMotion,
    reducedMotionSnapshot,
    () => false,
  );
  const { ref, visible } = useAvatarMotionVisibility(!reducedMotion);
  // An avatar too small to read as a face stays still.
  useAvatarGaze(ref, size >= 24 && !isWorking && visible && !reducedMotion, VIEWBOX_WIDTH);
  const phaseMs = avatarPhaseMs(seed);
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    // Every copy of a bot's avatar moves together, however long each has been on screen.
    syncAvatarAnimations(svg, phaseMs);
    if (!visible) {
      svg.pauseAnimations?.();
      return;
    }
    svg.unpauseAnimations?.();
  }, [ref, visible, isWorking, reducedMotion, phaseMs]);
  const art = useMemo(() => laresAvatarArt(style, color), [style, color]);
  const unit = VIEWBOX_WIDTH / 120;
  const eyeOrigin = `${art.eyeOrigin.x}px ${art.eyeOrigin.y}px`;

  return (
    <svg
      ref={ref}
      viewBox={art.viewBox}
      aria-hidden="true"
      className={cn(
        "rakazo-mascot-avatar rakazo-lares-avatar overflow-visible select-none",
        className,
      )}
      data-working={isWorking}
      data-paused={!visible}
      data-lares-style={style}
      data-shape-family={laresStyleMotion(style)}
      data-eye-pattern={seed % 4}
      // Inline size so a parent's icon sizing (Button sizes bare SVGs) cannot shrink it.
      style={
        {
          width: size,
          height: size,
          flex: "none",
          "--rakazo-mascot-unit": `${unit}px`,
        } as CSSProperties
      }
    >
      {(["idle", "working"] as const).map((mode) => (
        <g
          key={mode}
          className={`rakazo-mascot-avatar-body rakazo-mascot-avatar-body-${mode}`}
          data-avatar-gaze={mode === "idle" ? "head" : undefined}
          style={{
            filter:
              mode === "working"
                ? `drop-shadow(0 0 ${Math.round(size * 0.16 * unit)}px ${color})`
                : "drop-shadow(0 calc(2 * var(--rakazo-mascot-unit)) calc(3 * var(--rakazo-mascot-unit)) rgba(0,0,0,.28))",
          }}
        >
          <ArtLayers layers={art.under} />
          <ArtLayers layers={art.over} />
        </g>
      ))}
      <g
        className="rakazo-mascot-avatar-gaze"
        data-avatar-gaze="eyes"
        style={{ transformOrigin: eyeOrigin }}
      >
        <g transform={`rotate(${art.eyeTilt} ${art.eyeOrigin.x} ${art.eyeOrigin.y})`}>
          {(["idle", "working"] as const).map((mode) => (
            <g
              key={mode}
              className={`rakazo-mascot-avatar-eyes rakazo-mascot-avatar-eyes-${mode}`}
              style={{ transformOrigin: eyeOrigin }}
            >
              {art.eyes.map((eye) => (
                <rect
                  key={eye.x}
                  {...eye}
                  fill={art.eyeFill}
                  stroke={art.eyeStroke}
                  strokeWidth={art.eyeStrokeWidth}
                />
              ))}
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}

function ArtLayers({ layers }: { layers: ReturnType<typeof laresAvatarArt>["under"] }) {
  return layers.map((layer, index) => (
    <path
      key={index}
      d={layer.d}
      fill={layer.fill}
      stroke={layer.stroke}
      strokeWidth={layer.strokeWidth}
      strokeLinejoin="round"
      strokeLinecap={layer.linecap}
      strokeDasharray={layer.dash}
      opacity={layer.opacity === 1 ? undefined : layer.opacity}
    />
  ));
}

const reducedMotionMedia = "(prefers-reduced-motion: reduce)";

function reducedMotionSnapshot(): boolean {
  return window.matchMedia(reducedMotionMedia).matches;
}

function subscribeToReducedMotion(onChange: () => void): () => void {
  const media = window.matchMedia(reducedMotionMedia);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function BotStylePreview({
  style,
  label,
  color,
  selected,
  onClick,
}: {
  style: LaresAvatarStyle;
  label: string;
  color: string;
  selected?: boolean;
  onClick?: () => void;
}) {
  const colorDef = resolvePersonaColorDef("preview", color);
  const art = laresAvatarArt(style, colorDef.hex);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={selected ?? false}
      className={cn(
        "relative flex size-11 items-center justify-center rounded-xl transition-transform hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover",
        selected
          ? "ring-2 ring-primary ring-offset-2 ring-offset-popover bg-white/10"
          : "hover:bg-white/5",
      )}
      data-lares-style={style}
    >
      <svg viewBox={art.viewBox} className="size-8 overflow-visible" aria-hidden="true">
        <ArtLayers layers={art.under} />
        <g transform={`rotate(${art.eyeTilt} ${art.eyeOrigin.x} ${art.eyeOrigin.y})`}>
          {art.eyes.map((eye) => (
            <rect
              key={eye.x}
              {...eye}
              fill={art.eyeFill}
              stroke={art.eyeStroke}
              strokeWidth={art.eyeStrokeWidth}
            />
          ))}
        </g>
        <ArtLayers layers={art.over} />
      </svg>
    </button>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <div className="flex h-11 w-11 items-center justify-center gap-1.5 rounded-full bg-card">
        <span className="h-4 w-[7px] rounded-full bg-primary" />
        <span className="h-4 w-[7px] rounded-full bg-primary" />
      </div>
      {/* off-scale: wordmark sized to the 44px logo mark */}
      <span className="font-[Aeonik,ui-sans-serif] text-[28px] tracking-tight text-foreground">
        Lares
      </span>
    </div>
  );
}
