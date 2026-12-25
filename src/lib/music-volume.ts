/** Volume for already supplied audio. Web Audio gain works independently of
 * the iPhone system volume; HTMLMediaElement.volume alone may be ignored. */
export class MusicVolume {
  private context: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private gain: GainNode | null = null;
  private level = 1;
  private disposed = false;

  constructor(private readonly element: HTMLAudioElement) {}

  setVolume(percent: number) {
    this.level = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0)) / 100;
    if (this.gain && this.context) {
      this.gain.gain.cancelScheduledValues(this.context.currentTime);
      this.gain.gain.setTargetAtTime(this.level, this.context.currentTime, 0.015);
    } else {
      try { this.element.volume = this.level; this.element.muted = this.level === 0; } catch { /* browser may ignore element volume */ }
    }
  }

  /** Invoke synchronously inside the actual playback gesture. */
  activate(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error("音楽プレーヤーは終了しました。"));
    if (!this.context) {
      const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) { this.setVolume(this.level * 100); return Promise.resolve(); }
      let context: AudioContext | null = null;
      try {
        context = new Audio();
        const gain = context.createGain();
        gain.gain.value = this.level;
        gain.connect(context.destination);
        const source = context.createMediaElementSource(this.element);
        source.connect(gain);
        this.context = context;
        this.source = source;
        this.gain = gain;
        try { this.element.volume = 1; this.element.muted = false; } catch { /* iOS may ignore element volume */ }
      } catch {
        if (context && context.state !== "closed") void context.close().catch(() => {});
        // Browsers without media routing retain ordinary media control.
        this.setVolume(this.level * 100);
        return Promise.resolve();
      }
    }
    const context = this.context;
    if (!context || context.state === "running") return Promise.resolve();
    // On autoplay-restricted devices resume may remain pending rather than
    // reject. Report that situation so a subsequent explicit tap can retry.
    return new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error("再生ボタンをタップしてください。")), 1600);
      void context.resume().then(() => {
        window.clearTimeout(timeout);
        if (context.state === "running") resolve();
        else reject(new Error("音楽を再生できませんでした。"));
      }, error => { window.clearTimeout(timeout); reject(error); });
    });
  }

  dispose() {
    this.disposed = true;
    this.element.pause();
    this.source?.disconnect();
    this.gain?.disconnect();
    if (this.context && this.context.state !== "closed") void this.context.close().catch(() => {});
    this.context = null; this.source = null; this.gain = null;
  }
}
