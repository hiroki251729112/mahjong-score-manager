import type { MusicSettings } from "@/lib/riichi-music";

export type SaveStatus = "saved" | "saving" | "error";
function equal(a: MusicSettings, b: MusicSettings) {
  return a.enabled === b.enabled && a.volume === b.volume && a.priority === b.priority;
}

/** Only one write in flight; while the slider is moving, retain the newest
 * complete snapshot rather than issuing out-of-order requests. */
export class MusicSettingsAutosave {
  private saved: MusicSettings;
  private desired: MusicSettings;
  private running: Promise<boolean> | null = null;
  private uncertain = false;
  constructor(initial: MusicSettings, private readonly write: (value: MusicSettings) => Promise<void>,
    private readonly notify: (status: SaveStatus) => void) {
    this.saved = { ...initial };
    this.desired = { ...initial };
  }

  get value() { return { ...this.desired }; }
  get pending() { return !!this.running || this.uncertain || !equal(this.saved, this.desired); }

  change(patch: Partial<MusicSettings>) {
    this.desired = { ...this.desired, ...patch };
    void this.flush();
    return this.value;
  }

  flush(): Promise<boolean> {
    if (this.running) return this.running;
    if (!this.uncertain && equal(this.saved, this.desired)) {
      this.notify("saved");
      return Promise.resolve(true);
    }
    this.notify("saving");
    // Promise microtask sets running before the first write can finish.
    const task = Promise.resolve().then(async () => {
      try {
        while (this.uncertain || !equal(this.saved, this.desired)) {
          const next = { ...this.desired };
          await this.write(next);
          this.saved = next;
          this.uncertain = false;
        }
        this.notify("saved");
        return true;
      } catch {
        this.uncertain = true;
        this.notify("error");
        return false;
      } finally {
        this.running = null;
      }
    });
    this.running = task;
    return task;
  }
}
