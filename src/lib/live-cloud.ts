import { parseDraft } from "./live-mahjong";
import type { LiveDraft } from "./live-mahjong";

// A dirty snapshot is one immutable CAS request waiting for acknowledgement.
// Keep the previous revision until the server confirms the write.
export type CloudDraftSnapshot = {
  version: 1;
  revision: number;
  draftId: string | null;
  draft: LiveDraft | null;
  writeId: string | null;
  dirty: boolean;
};

export const EMPTY_CLOUD_DRAFT: CloudDraftSnapshot = {
  version: 1, revision: 0, draftId: null, draft: null, writeId: null, dirty: false,
};
const validId = (id: unknown): id is string => typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

// getRandomValues is also usable on a local-network HTTP development page.
export function newCloudId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const h = Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>;
    return "{" + Object.keys(row).filter(k => row[k] !== undefined).sort()
      .map(k => JSON.stringify(k) + ":" + canonical(row[k])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}
export const sameCloudContent = (a: unknown, b: unknown) => canonical(a) === canonical(b);
export const sameCloudDraft = (a: LiveDraft | null, b: LiveDraft | null) => sameCloudContent(a, b);

function validateSnapshot(input: unknown, ids: number[], startPoint: number): CloudDraftSnapshot {
  if (!input || typeof input !== "object") throw new Error("クラウド下書きの形式が不正です。");
  const x = input as CloudDraftSnapshot;
  if (x.version !== 1 || !Number.isSafeInteger(x.revision) || x.revision < 0 ||
      typeof x.dirty !== "boolean" ||
      (x.draftId !== null && !validId(x.draftId)) ||
      (x.writeId !== null && !validId(x.writeId)) ||
      (!x.dirty && (x.draft === null) !== (x.draftId === null)) ||
      (x.dirty && (!x.draftId || !x.writeId)) ||
      (!x.dirty && x.revision > 0 && !x.writeId) ||
      (!x.dirty && x.revision === 0 && (x.draft !== null || x.writeId !== null))) {
    throw new Error("クラウド下書きの保存情報が不正です。");
  }
  const draft = x.draft === null ? null : parseDraft(JSON.stringify(x.draft), ids, startPoint);
  if (x.draft !== null && (!draft || !sameCloudDraft(draft, x.draft))) {
    throw new Error("クラウド下書きが現在の対戦設定と一致しません。対戦設定を確認してください。");
  }
  return { ...x, draft };
}
export function parseCloudCache(raw: string, ids: number[], startPoint: number): CloudDraftSnapshot {
  return validateSnapshot(JSON.parse(raw), ids, startPoint);
}
export function parseCloudRow(row: unknown, ids: number[], startPoint: number): CloudDraftSnapshot {
  if (row === null) return { ...EMPTY_CLOUD_DRAFT };
  if (!row || typeof row !== "object") throw new Error("クラウドの保存結果が不正です。");
  const r = row as Record<string, unknown>;
  return validateSnapshot({
    version: 1, revision: typeof r.revision === "string" ? Number(r.revision) : r.revision,
    draftId: r.draft_id, draft: r.draft, writeId: r.last_write_id, dirty: false,
  }, ids, startPoint);
}

export function prepareCloudWrite(base: CloudDraftSnapshot, draft: LiveDraft | null,
  existingId?: string): CloudDraftSnapshot {
  if (base.dirty) throw new Error("前の記録をクラウドに保存してから操作してください。");
  if (!base.draftId && !draft) throw new Error("破棄する下書きがありません。");
  return { version: 1, revision: base.revision, draftId: base.draftId ?? existingId ?? newCloudId(),
    draft, writeId: newCloudId(), dirty: true };
}

export function acknowledged(write: CloudDraftSnapshot, remote: CloudDraftSnapshot): boolean {
  return write.dirty && !remote.dirty && remote.revision === write.revision + 1 &&
    remote.writeId === write.writeId &&
    remote.draftId === (write.draft ? write.draftId : null) &&
    sameCloudDraft(write.draft, remote.draft);
}

export function resolveCloudResume(local: CloudDraftSnapshot | null, remote: CloudDraftSnapshot):
  { snapshot: CloudDraftSnapshot; conflict: boolean } {
  if (!local) return { snapshot: remote, conflict: false };
  if (local.dirty) {
    if (acknowledged(local, remote)) return { snapshot: remote, conflict: false };
    if (local.revision === remote.revision &&
        (remote.draftId === local.draftId || (!remote.draftId && !!local.draft))) {
      return { snapshot: local, conflict: false };
    }
    return { snapshot: local, conflict: true };
  }
  if (local.revision > remote.revision ||
      (local.revision === remote.revision &&
        (local.draftId !== remote.draftId || !sameCloudDraft(local.draft, remote.draft)))) {
    return { snapshot: local, conflict: true };
  }
  return { snapshot: remote, conflict: false };
}
