/** Watches how long the frames take while the picture moves, and says when a computer can't keep up. */

/** Milliseconds for one frame. A phone that saves its battery draws every 33, and that is fine. */
const SLOW = 45;
/** At this pace a coarser picture won't help either, once it has gone on for a few frames. */
const HOPELESS = 180;
const A_FEW = 4;
/** One slow frame says little: something else may have been going on. */
const ENOUGH = 12;

export type Verdict = "fine" | "coarser" | "stop";

export function createPace(): (elapsed: number) => Verdict {
  let times: number[] = [];
  return (elapsed) => {
    times.push(elapsed);
    if (times.length >= A_FEW && Math.min(...times.slice(-A_FEW)) > HOPELESS) return "stop";
    if (times.length < ENOUGH) return "fine";
    const mean = (times.reduce((sum, time) => sum + time, 0) - Math.max(...times)) / (ENOUGH - 1);
    times = [];
    return mean > SLOW ? "coarser" : "fine";
  };
}
