import { kinds, recordKey, type RecordRef } from "@/features/workspace/lib/record";

export type ReviewedRecipient = { recipient_id: string; recipient_name?: string | null; share_id: string; hidden?: true };
type SharedBundleRef = RecordRef & { recipients: ReviewedRecipient[]; private?: true };
export type Reviewed = RecordRef & {
  blocked: boolean; bundle?: RecordRef[];
  reason?: string;
  link_ids?: string[];
  recipient_id?: string | null; recipient_name?: string | null; share_id?: string | null;
  recipients?: ReviewedRecipient[] | null;
  hidden?: true;
};
export type ReviewHold = RecordRef & { reason: string };

function validId(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

function validRecipients(rows: unknown, min: number): rows is ReviewedRecipient[] {
  return Array.isArray(rows) && rows.length >= min &&
    rows.every((row) => row && validId(row.recipient_id) && validId(row.share_id) &&
      (row.recipient_name == null || typeof row.recipient_name === "string") &&
      (row.hidden === undefined || row.hidden === true)) &&
    new Set(rows.map((row) => row.recipient_id)).size === rows.length &&
    new Set(rows.map((row) => row.share_id)).size === rows.length;
}

export function reviewedRecipients(item: Reviewed): ReviewedRecipient[] {
  if (item.recipients != null) {
    return item.recipient_id == null && item.share_id == null && item.hidden === undefined &&
      validRecipients(item.recipients, 2) ? item.recipients : [];
  }
  return validId(item.recipient_id) && validId(item.share_id) && (item.hidden === undefined || item.hidden === true) ? [{
    recipient_id: item.recipient_id, recipient_name: item.recipient_name, share_id: item.share_id,
    hidden: item.hidden,
  }] : [];
}

export function personalReviewBundle(item: Reviewed) {
  if (item.bundle === undefined && item.link_ids === undefined) return undefined;
  const { bundle, link_ids } = item;
  const isUuid = (value: unknown): value is string => typeof value === "string" &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  if (!Array.isArray(bundle) || bundle.length < 2 || bundle.length > 100 ||
      !Array.isArray(link_ids) || link_ids.length < bundle.length - 1 ||
      !link_ids.every(isUuid) || new Set(link_ids.map(id => id.toLowerCase())).size !== link_ids.length ||
      !bundle.every(ref => ref && Object.hasOwn(kinds, ref.kind) && isUuid(ref.id) &&
        (ref.title === null || typeof ref.title === "string"))) return null;
  if (new Set(bundle.map(ref => recordKey(ref).toLowerCase())).size !== bundle.length ||
      !bundle.some(ref => recordKey(ref) === recordKey(item) && ref.title === item.title)) return null;
  return { bundle: bundle.map(({ kind, id, title }) => ({ kind, id, title })), link_ids };
}

export function sharedReviewBundle(item: Reviewed, audience: ReviewedRecipient[]) {
  if (item.bundle === undefined && item.link_ids === undefined) return undefined;
  const { bundle, link_ids } = item;
  if (!Array.isArray(bundle) || bundle.length < 2 || !Array.isArray(link_ids) ||
      link_ids.length < bundle.length - 1 || !link_ids.every(validId) || new Set(link_ids).size !== link_ids.length ||
      !bundle.every((entry): entry is SharedBundleRef => {
        const ref = entry as SharedBundleRef | null;
        return !!ref && Object.hasOwn(kinds, ref.kind) && validId(ref.id) &&
          (ref.title === null || typeof ref.title === "string") &&
          (ref.private === true ? Array.isArray(ref.recipients) && !ref.recipients.length :
            ref.private === undefined && validRecipients(ref.recipients, 1));
      })) return null;
  const shares = bundle.flatMap((entry) => entry.recipients.map((recipient) => recipient.share_id));
  if (new Set(bundle.map(recordKey)).size !== bundle.length || new Set(shares).size !== shares.length) return null;
  const anchor = bundle.find((ref) => recordKey(ref) === recordKey(item));
  if (!anchor || anchor.private || anchor.title !== item.title || anchor.recipients.length !== audience.length ||
      !audience.every((recipient) => anchor.recipients.some((row) =>
        row.recipient_id === recipient.recipient_id && row.share_id === recipient.share_id &&
        row.hidden === recipient.hidden))) return null;
  return { bundle, link_ids };
}

export function approvedRecipients(rows: ReviewedRecipient[]) {
  return rows.map(({ recipient_id, share_id, hidden }) => ({ recipient_id, share_id, ...(hidden ? { hidden } : {}) }));
}
