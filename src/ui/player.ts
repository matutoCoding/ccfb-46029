/** 播放控制器：RAF 驱动时间推进，按固定纯函数采样时间线并喂给 Stage */
import { Stage } from '../three/Stage';
import { sampleTimeline, type FrameState } from '../core/synth';
import type { CompiledTimeline } from '../core/types';
import { clamp } from '../core/math';

export class Player {
  time = 0;
  playing = false;
  loop = true;
  private raf = 0;
  private last = 0;
  private destroyed = false;
  onTick: ((t: number, f: FrameState) => void) | null = null;
  onEnded: (() => void) | null = null;

  constructor(
    private stage: Stage,
    private getTimeline: () => CompiledTimeline,
  ) {
    const loop = (now: number) => {
      if (this.destroyed) return;
      const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0;
      this.last = now;
      const tl = this.getTimeline();
      if (this.playing) {
        this.time += dt;
        if (this.time >= tl.duration) {
          if (this.loop) this.time = this.time % tl.duration;
          else {
            this.time = tl.duration;
            this.playing = false;
            this.onEnded?.();
          }
        }
      }
      const f = sampleTimeline(tl, clamp(this.time, 0, tl.duration));
      this.stage.renderFrame(f);
      this.onTick?.(this.time, f);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  play() {
    const tl = this.getTimeline();
    if (this.time >= tl.duration - 1e-3) this.time = 0;
    this.playing = true;
  }
  pause() {
    this.playing = false;
  }
  toggle() {
    this.playing ? this.pause() : this.play();
  }
  seek(t: number) {
    const tl = this.getTimeline();
    this.time = clamp(t, 0, tl.duration);
    const f = sampleTimeline(tl, this.time);
    this.stage.renderFrame(f);
    this.onTick?.(this.time, f);
  }
  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
  }
}
