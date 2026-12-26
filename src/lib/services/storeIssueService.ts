import { adjustPartStock, sendAppNotification } from '@/lib/services/cmmsService';
import type { SparePart } from '@/types/cmms';

export interface StoreIssueRecord {
  id: string;
  date: string;
  mechanicId: string;
  mechanicName: string;
  targetUnit?: string;
  targetZone?: string;
  targetLine: string;
  targetMachineId?: string;
  partId: string;
  partName: string;
  sku: string;
  quantity: number;
  unit: string;
  oldPartReturned: boolean;
  remarks?: string;
  storekeeper: string;
  receivedByPerson?: string;
  receiverEmpId?: string;
  receiverPhone?: string;
  notificationSent?: boolean;
}

export const STORAGE_STORE_ISSUES = 'cmms_store_issues';
export const STORE_ISSUES_UPDATED_EVENT = 'cmms_store_issues_updated';

const DEMO_STORE_SLIPS = new Map<string, string>([
  ['SLIP-1082', 'MC-OVK-101'],
  ['SLIP-1081', 'MC-SNLS-102'],
  ['SLIP-1079', 'MC-BTN-103'],
]);

export function loadStoreIssueRecords(): StoreIssueRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_STORE_ISSUES);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter(
      (item: StoreIssueRecord) => DEMO_STORE_SLIPS.get(item?.id) !== item?.targetMachineId
    );
    if (cleaned.length !== parsed.length) {
      localStorage.setItem(STORAGE_STORE_ISSUES, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return [];
  }
}

export function saveStoreIssueRecords(records: StoreIssueRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_STORE_ISSUES, JSON.stringify(records));
    window.dispatchEvent(new Event(STORE_ISSUES_UPDATED_EVENT));
  } catch {
    // Ignore storage write failures
  }
}

export interface SubmitStoreIssueInput {
  part: SparePart;
  quantity: number;
  mechanicId: string;
  mechanicName: string;
  receivedByPerson: string;
  receiverEmpId: string;
  receiverPhone?: string;
  targetUnit: string;
  targetZone?: string;
  targetLine: string;
  targetMachineId?: string;
  oldPartReturned: boolean;
  remarks?: string;
  storekeeperName?: string;
}

export async function submitStoreSpareIssue(
  input: SubmitStoreIssueInput
): Promise<StoreIssueRecord> {
  await adjustPartStock(input.part.partId, -input.quantity);

  const locationSummary = [input.targetUnit, input.targetZone, input.targetLine]
    .filter(Boolean)
    .join(' • ');

  const newRecord: StoreIssueRecord = {
    id: `SLIP-${Math.floor(1000 + Math.random() * 9000)}`,
    date: new Date().toISOString(),
    mechanicId: input.mechanicId,
    mechanicName: input.mechanicName,
    targetUnit: input.targetUnit,
    targetZone: input.targetZone || undefined,
    targetLine: input.targetLine,
    targetMachineId: input.targetMachineId?.trim() || undefined,
    partId: input.part.partId,
    partName: input.part.name,
    sku: input.part.sku,
    quantity: input.quantity,
    unit: input.part.unit,
    oldPartReturned: input.oldPartReturned,
    remarks: input.remarks?.trim() || undefined,
    storekeeper: input.storekeeperName
      ? `${input.storekeeperName} (Store In-Charge)`
      : 'Store In-Charge',
    receivedByPerson: input.receivedByPerson,
    receiverEmpId: input.receiverEmpId,
    receiverPhone: input.receiverPhone?.trim() || undefined,
    notificationSent: true,
  };

  const existing = loadStoreIssueRecords();
  saveStoreIssueRecords([newRecord, ...existing]);

  sendAppNotification({
    type: 'SPARE_ISSUE_RECEIPT',
    title: `Spare Parts Issued — ${input.part.name}`,
    message: `${input.quantity} ${input.part.unit} handed over to ${input.receivedByPerson} (${input.receiverEmpId}) for ${locationSummary}${input.targetMachineId ? ` • Machine ${input.targetMachineId}` : ''}. Please confirm receipt.`,
    targetRole: 'MECHANIC',
    targetUserId: input.mechanicName,
    targetUnit: input.targetUnit,
    senderName: input.storekeeperName || 'Store In-Charge',
    meta: {
      slipId: newRecord.id,
      partId: input.part.partId,
      partName: input.part.name,
      quantity: input.quantity,
      unit: input.part.unit,
      targetUnit: input.targetUnit,
      targetZone: input.targetZone,
      targetLine: input.targetLine,
      receivedByPerson: input.receivedByPerson,
      receiverEmpId: input.receiverEmpId,
      mechanicName: input.mechanicName,
      mechanicId: input.mechanicId,
    },
  });

  return newRecord;
}
