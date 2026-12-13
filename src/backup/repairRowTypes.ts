import { getPokemonType, sharedTypesWithoutBaseForm } from "../domain/pokesleep/pokemon-names";
import type { BackupBoxEntryV1, CandyBoostPlannerBackupV4 } from "./types";

/** 旧版がフォルムを無視して保存した unknown や通常の姿のタイプを、バックアップのコピー上で直す。 */
export function repairRowTypes(
  entries: readonly BackupBoxEntryV1[],
  slots: CandyBoostPlannerBackupV4["data"]["calculator"]["slots"],
): void {
  const byId = new Map(entries.map(entry => [entry.id, entry.derived]));
  for (const slot of slots) {
    for (const row of slot?.rows ?? []) {
      const individual = row.boxId ? byId.get(row.boxId) : undefined;
      const id = row.pokedexId;
      if (id && individual?.pokedexId === id && individual.form !== 0) {
        const type = getPokemonType(id, individual.form);
        if (type !== "unknown") row.pokemonType = type;
      }
      // リンク切れでも、全サイズ・全フォルム共通のタイプは復元できる。
      if (row.pokemonType === "unknown") {
        const common = id && sharedTypesWithoutBaseForm[id];
        if (common) row.pokemonType = common.type;
        else delete row.pokemonType;
      }
    }
  }
}
