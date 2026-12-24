export const TRANSITION_FRAMES = 10;
export const BRIGHT_TRANSITION_FRAMES = 8;

export type SegmentPlacement = {
  effectiveStartFrame: number;
  durationInFrames: number;
  transitionInFrames: number;
};

export type TransitionPlan = {
  placements: SegmentPlacement[];
  totalTransitionOverlap: number;
  effectiveTotalFrames: number;
  transitionStartFrames: number[];
};

export function getThemeTransitionFrames(theme?: string): number {
  return theme === "bright_explainer" ? BRIGHT_TRANSITION_FRAMES : TRANSITION_FRAMES;
}

export function getTransitionFrames(
  prevDuration: number,
  nextDuration: number,
  maxFrames = TRANSITION_FRAMES,
): number {
  return Math.min(
    maxFrames,
    Math.max(0, Math.floor(Math.min(prevDuration, nextDuration) / 2)),
  );
}

export function computeSegmentPlacements(
  segments: ReadonlyArray<{ durationInFrames: number }>,
  maxTransitionFrames = TRANSITION_FRAMES,
): TransitionPlan {
  const placements: SegmentPlacement[] = [];
  let totalTransitionOverlap = 0;

  for (let i = 0; i < segments.length; i += 1) {
    const durationInFrames = Math.max(1, segments[i].durationInFrames);
    if (i === 0) {
      placements.push({
        effectiveStartFrame: 0,
        durationInFrames,
        transitionInFrames: 0,
      });
      continue;
    }

    const prev = placements[i - 1];
    const transitionInFrames = getTransitionFrames(
      prev.durationInFrames,
      durationInFrames,
      maxTransitionFrames,
    );
    totalTransitionOverlap += transitionInFrames;

    placements.push({
      effectiveStartFrame: prev.effectiveStartFrame + prev.durationInFrames - transitionInFrames,
      durationInFrames,
      transitionInFrames,
    });
  }

  const rawTotal = segments.reduce((sum, seg) => sum + Math.max(1, seg.durationInFrames), 0);
  const effectiveTotalFrames = Math.max(1, rawTotal - totalTransitionOverlap);
  const transitionStartFrames = placements.slice(1).map((p) => p.effectiveStartFrame);

  return {
    placements,
    totalTransitionOverlap,
    effectiveTotalFrames,
    transitionStartFrames,
  };
}
