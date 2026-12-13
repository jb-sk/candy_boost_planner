import type { DeepReadonly } from "vue";
import type { BoxCustomTag, PokemonBoxEntryV1, SleepSettings } from "../domain/types";
import type { CalcSaveSlotV1 } from "../persistence/calc";
import type { CandyInventoryV2 } from "../persistence/candy";
import { repairRowTypes } from "./repairRowTypes";
import { BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, type BackupBoxEntryV1, type CandyBoostPlannerBackupV4 } from "./types";

export type BackupSnapshotSources = {
  boxEntries: ReadonlyArray<DeepReadonly<PokemonBoxEntryV1>>;
  customTags?: readonly BoxCustomTag[];
  totalShards: number;
  sleepSettings: SleepSettings;
  candyInventory: CandyInventoryV2;
  /** 既定のアメブ目標Lv。`null` は未設定（＝目標Lvと同じ）。 */
  defaultBoostReachLevel: number | null;
  minimizeBoost: boolean;
  calculator: {
    activeSlotIndex: 0 | 1 | 2;
    slots: [CalcSaveSlotV1 | null, CalcSaveSlotV1 | null, CalcSaveSlotV1 | null];
  };
};

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => clone(item)) as T;
  if (value && typeof value === "object") {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) copy[key] = clone(item);
    }
    return copy as T;
  }
  return value;
}

function toBackupBoxEntry(entry: DeepReadonly<PokemonBoxEntryV1>): BackupBoxEntryV1 {
  const copy = clone(entry) as unknown as Record<string, unknown>;
  delete copy.source;
  return copy as BackupBoxEntryV1;
}

export function createBackup(sources: BackupSnapshotSources, now = new Date()): CandyBoostPlannerBackupV4 {
  const entries = sources.boxEntries.map(toBackupBoxEntry);
  const calculator = clone(sources.calculator);
  repairRowTypes(entries, calculator.slots);
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    data: {
      box: {
        entries,
        tags: (sources.customTags ?? []).map((tag) => ({ ...tag })),
      },
      globalSettings: {
        totalShards: sources.totalShards,
        sleepSettings: clone(sources.sleepSettings),
        candyInventory: clone(sources.candyInventory),
        defaultBoostReachLevel: sources.defaultBoostReachLevel,
        minimizeBoost: sources.minimizeBoost,
      },
      calculator,
    },
  };
}
