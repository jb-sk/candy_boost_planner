<template>
  <section id="neo-box" class="panel panel--box" data-scroll-anchor="panel:box">
    <div class="panel__head">
      <h2 class="panel__title">{{ t("box.title") }}</h2>
    </div>

    <div class="boxGrid">
      <details class="boxDisclosure" data-testid="box-add-panel" @toggle="onBoxAddToggle">
        <summary class="boxDisclosure__head" data-testid="box-add-summary">
          <span class="boxDisclosure__title">{{ t("box.addNew") }}</span>
        </summary>
        <div v-if="boxAddMounted" class="boxCard boxDisclosure__inner">
          <p class="boxDisclosure__note">
            {{ t("box.addNewDesc") }}
          </p>
          <div class="boxAddGrid">
            <label class="field field--name">
              <span class="field__label">
                {{ t("box.add.nameDex") }}
                <span style="color: var(--danger)">{{ t("common.required") }}</span>
              </span>
              <div class="suggest">
                <input
                  v-model="addName"
                  class="field__input"
                  data-testid="box-add-name-input"
                  :placeholder="t('box.add.nameDexPh')"
                  @focus="box.onAddNameFocus"
                  @blur="box.onAddNameBlur"
                  @input="box.onAddNameInput"
                  @keydown.esc.prevent="box.closeAddNameSuggest"
                  @compositionstart="isComposing = true"
                  @compositionend="isComposing = false"
                />
                <div v-if="showAddNameSuggest" class="suggest__panel" data-testid="box-add-suggest-panel" role="listbox">
                  <button
                    v-for="n in addNameSuggestList"
                    :key="n.nameJa"
                    type="button"
                    class="suggest__item"
                    data-testid="box-add-suggest-item"
                    role="option"
                    @mousedown.prevent="box.pickAddName(n.nameJa)"
                  >
                    {{ n.display }}
                  </button>
                </div>
              </div>
              <span class="field__sub" v-if="addLookup">
                {{
                  t("box.add.detected", {
                    name: getPokemonNameLocalized(addLookup.pokedexId, addLookup.form, locale),
                    id: addLookup.pokedexId,
                    expType: addLookup.expType,
                  })
                }}
              </span>
              <span class="field__sub" v-else>{{ t("box.add.noMatch") }}</span>
            </label>
            <label class="field field--name">
              <span class="field__label">{{ t("box.add.labelOpt") }}</span>
              <input v-model="addLabel" class="field__input" :placeholder="t('box.add.labelOptPh')" />
            </label>
            <div class="field" data-testid="box-add-level-field">
              <span class="field__label">{{ t("box.detail.level") }}</span>
              <LevelPicker v-model="addLevel" keypad :label="`${t('box.add.level')}: Lv${addLevel}`" :max="MAX_LEVEL" />
            </div>
            <label class="field">
              <span class="field__label">{{ t("calc.row.expRemaining") }}</span>
              <input
                v-model="addExpRemaining"
                type="number"
                min="0"
                class="field__input"
                data-testid="box-add-exp-remaining-input"
                v-keypad="t('calc.row.expRemaining')"
                :placeholder="t('calc.row.expRemainingPh')"
                @blur="box.onAddExpRemainingCommit()"
                @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
              />
            </label>
            <label class="field" data-testid="box-add-nature-field">
              <span class="field__label">{{ t("box.add.nature") }}</span>
              <NatureSelect
                v-model="addNature"
                :label="t('box.add.nature')"
                :label-normal="t('calc.row.natureNormal')"
                :label-up="t('calc.row.natureUp')"
                :label-down="t('calc.row.natureDown')"
              />
            </label>
            <label class="field">
              <span class="field__label">{{ t("calc.row.speciesCandy") }}</span>
              <input
                v-model="addSpeciesCandy"
                type="number"
                min="0"
                class="field__input"
                data-testid="box-add-species-candy"
                v-keypad="t('calc.row.speciesCandy')"
              />
            </label>
            <label class="field">
              <span class="field__label">{{ t("box.add.specialtyOpt") }}</span>
              <select v-model="addSpecialty" class="field__input" data-testid="box-add-specialty-select" :disabled="!!addLookup" @change="box.onAddSpecialtyChanged">
                <option value="">{{ t("box.add.specialtyUnknown") }}</option>
                <option value="Berries">{{ gt("きのみ") }}</option>
                <option value="Ingredients">{{ gt("食材") }}</option>
                <option value="Skills">{{ gt("スキル") }}</option>
                <option value="All">{{ gt("オール") }}</option>
              </select>
            </label>
            <label class="field">
              <span class="field__label">{{ t("box.add.expType") }}</span>
              <select v-model.number="addExpType" class="field__input" data-testid="box-add-exptype-select" :disabled="!!addLookup" @change="box.onAddExpTypeChanged">
                <option :value="600">600{{ !addLookup ? t("box.add.expType600Hint") : '' }}</option>
                <option :value="900">900</option>
                <option :value="1080">1080</option>
                <option :value="1320">1320</option>
              </select>
            </label>
            <label class="field">
              <span class="field__label">{{ t("box.add.ingredientType") }}</span>
              <select
                v-model="addIngredientType"
                class="field__input"
                data-testid="box-add-ingredient-select"
                @change="box.onAddIngredientTypeChanged"
              >
                <option value="">{{ t("box.add.ingredientTypeNone") }}</option>
                <template v-if="addLookup">
                  <option v-for="x in ingredientTypeOptions" :key="x.type" :value="x.type">
                    {{ x.type }} - {{ x.preview }}
                  </option>
                </template>
                <template v-else>
                  <option value="AAA">AAA</option>
                  <option value="AAB">AAB</option>
                  <option value="AAC">AAC</option>
                  <option value="ABA">ABA</option>
                  <option value="ABB">ABB</option>
                  <option value="ABC">ABC</option>
                </template>
              </select>
            </label>

            <label class="field">
              <span class="field__label">{{ t("box.detail.sleepHours") }}</span>
              <input
                v-model="box.addSleepHours.value"
                type="number"
                min="0"
                step="1"
                class="field__input"
                data-testid="box-add-sleep-hours"
                v-keypad="t('box.detail.sleepHours')"
                placeholder=""
              />
            </label>

            <div class="field field--wide">
              <span class="field__label">{{ t("box.add.subSkills") }}</span>
              <div class="subGrid" data-testid="box-add-subskills">
                <label class="subField">
                  <span class="subField__k">Lv10</span>
                  <select
                    v-model="addSubLv10"
                    class="field__input"
                    :class="{ 'field__input--error': !!addSubErrors['10'] }"
                  >
                    <option value=""></option>
                    <option v-for="label in subSkillOptionLabels" :key="label" :value="label">{{ label }}</option>
                  </select>
                  <span v-if="addSubErrors['10']" class="field__error">{{ addSubErrors["10"] }}</span>
                </label>
                <label class="subField">
                  <span class="subField__k">Lv25</span>
                  <select
                    v-model="addSubLv25"
                    class="field__input"
                    :class="{ 'field__input--error': !!addSubErrors['25'] }"
                  >
                    <option value=""></option>
                    <option v-for="label in subSkillOptionLabels" :key="label" :value="label">{{ label }}</option>
                  </select>
                  <span v-if="addSubErrors['25']" class="field__error">{{ addSubErrors["25"] }}</span>
                </label>
                <label class="subField">
                  <span class="subField__k">Lv50</span>
                  <select
                    v-model="addSubLv50"
                    class="field__input"
                    :class="{ 'field__input--error': !!addSubErrors['50'] }"
                  >
                    <option value=""></option>
                    <option v-for="label in subSkillOptionLabels" :key="label" :value="label">{{ label }}</option>
                  </select>
                  <span v-if="addSubErrors['50']" class="field__error">{{ addSubErrors["50"] }}</span>
                </label>
                <label class="subField">
                  <span class="subField__k">Lv70</span>
                  <select
                    v-model="addSubLv70"
                    class="field__input"
                    :class="{ 'field__input--error': !!addSubErrors['70'] }"
                  >
                    <option value=""></option>
                    <option v-for="label in subSkillOptionLabels" :key="label" :value="label">{{ label }}</option>
                  </select>
                  <span v-if="addSubErrors['70']" class="field__error">{{ addSubErrors["70"] }}</span>
                </label>
                <label class="subField">
                  <span class="subField__k">Lv80</span>
                  <select
                    v-model="addSubLv80"
                    class="field__input"
                    :class="{ 'field__input--error': !!addSubErrors['80'] }"
                  >
                    <option value=""></option>
                    <option v-for="label in subSkillOptionLabels" :key="label" :value="label">{{ label }}</option>
                  </select>
                  <span v-if="addSubErrors['80']" class="field__error">{{ addSubErrors["80"] }}</span>
                </label>
              </div>
            </div>
            <div class="boxAddOptions">
              <label class="boxAddFav">
                <input type="checkbox" v-model="box.addFavorite.value" />
                {{ t("box.add.addFavorite") }}
              </label>
              <label class="boxAddCalcCheck">
                <input type="checkbox" v-model="addToCalcChecked" data-testid="box-add-to-calc-checkbox" />
                {{ t("box.add.addToCalc") }}
              </label>
            </div>
            <section class="boxAddTags" data-testid="box-add-tags" :aria-label="t('box.tags.label')">
              <span class="field__label">{{ t("box.tags.label") }}</span>
              <div v-if="customTags.length" class="boxAddTags__choices">
                <button
                  v-for="tag in customTags"
                  :key="tag.id"
                  class="chipBtn"
                  :class="{ 'chipBtn--on': boxAddSelectedTagIds.includes(tag.id) }"
                  type="button"
                  :data-testid="`box-add-tag-${tag.id}`"
                  :aria-pressed="boxAddSelectedTagIds.includes(tag.id)"
                  @click="toggleBoxAddTag(tag.id)"
                >
                  <span class="chipBtn__text">{{ tag.name }}</span>
                </button>
              </div>
              <form class="boxAddTags__create" @submit.prevent="addAndSelectBoxAddTag">
                <input
                  v-model="boxAddNewTagName"
                  class="field__input"
                  data-testid="box-add-tag-name-input"
                  :maxlength="box.maxCustomTagNameLength"
                  :placeholder="t('box.tags.namePlaceholder')"
                  :aria-label="t('box.tags.namePlaceholder')"
                />
                <button
                  class="btn btn--ghost btn--sm"
                  type="submit"
                  data-testid="box-add-tag-add"
                  :disabled="!boxAddNewTagName.trim() || customTags.length >= box.maxCustomTags"
                >{{ t("box.tags.add") }}</button>
              </form>
              <p v-if="boxAddTagError" class="field__error boxAddTags__error" role="alert">{{ boxAddTagError }}</p>
            </section>
            <div class="boxAddActions">
              <button class="btn btn--primary" type="button" data-testid="box-add-submit" @click="onCreateToBox()">
                {{ t("box.add.toBox") }}
              </button>
            </div>
          </div>
        </div>
      </details>

      <details class="boxDisclosure" data-testid="box-import-panel" @toggle="onBoxImportToggle">
        <summary class="boxDisclosure__head" data-testid="box-import-summary">
          <span class="boxDisclosure__title">{{ t("box.import.title") }}</span>
        </summary>
        <div v-if="boxImportMounted" class="boxCard boxDisclosure__inner">
          <p class="boxDisclosure__note">
            {{ t("box.import.desc") }}
          </p>
          <textarea
            ref="textareaRef"
            :value="importText"
            class="boxTextarea"
            data-testid="box-import-textarea"
            rows="7"
            :placeholder="t('box.import.ph')"
            @input="importText = ($event.target as HTMLTextAreaElement).value"
            @paste="onPasteEvent"
          ></textarea>
          <label class="boxImport__favCheck">
            <input type="checkbox" v-model="importFavorite" />
            {{ t("box.import.addAllFavorite") }}
          </label>
          <div class="boxCard__actions boxCard__actions--row">
            <button
              class="btn btn--primary"
              :class="{ 'btn--done': importBtnFlash }"
              type="button"
              data-testid="box-import-submit"
              @click="onImportWithFlash"
            >
              {{ importBtnFlash ? importBtnLabel : t("box.import.run") }}
            </button>
            <button class="btn btn--ghost" type="button" data-testid="box-import-paste" @click="onPasteImport">
              {{ t("box.import.paste") }}
            </button>
            <label class="btn btn--ghost boxImport__fileLabel">
              {{ t("box.import.fileSelect") }}
              <input
                type="file"
                accept=".txt,text/plain"
                class="boxImport__fileInput"
                data-testid="box-import-file-input"
                @change="onFileSelect"
              />
            </label>
            <button class="btn btn--ghost" type="button" data-testid="box-import-clear" @click="importText = ''">
              {{ t("common.clear") }}
            </button>
          </div>
          <div class="boxCard__hints">
            <span class="boxCard__status--hint" aria-hidden="true">{{ t("box.import.pasteHelp") }}</span>
          </div>
        </div>
      </details>

      <div class="boxCard">
        <div class="boxCard__head">
          <h3 class="boxCard__title">{{ t("box.list.title") }}</h3>
        </div>

        <!-- 検索 -->
        <div class="boxSearchRow">
          <input v-model="boxFilter" class="boxSearch field__input" data-testid="box-search-input" :placeholder="t('box.list.searchPh')" />
          <button class="btn btn--ghost btn--sm" type="button" data-testid="box-search-clear" @click="boxFilter = ''" :disabled="!boxFilter.trim()">
            {{ t("box.list.clearSearch") }}
          </button>
        </div>

        <!-- お気に入り＆とくいフィルタ -->
        <div class="boxFilterRow">
          <button
            class="chipBtn"
            :class="{ 'chipBtn--on': favoritesOnly }"
            type="button"
            data-testid="box-filter-favorite"
            @click="favoritesOnly = !favoritesOnly"
            :title="t('box.list.favoritesOnlyTitle')"
            :aria-label="t('box.list.favoritesOnlyAria')"
          >
            <span class="chipBtn__icon" v-html="iconStarSvg" aria-hidden="true"></span>
            <span class="chipBtn__text">{{ t("box.list.favorites") }}</span>
          </button>
          <button
            class="chipBtn"
            :class="{ 'chipBtn--on': selectedSpecialties.includes('Berries') }"
            type="button"
            data-testid="box-filter-berry"
            @click="box.toggleSpecialty('Berries')"
            :aria-label="t('box.list.specialtyAria', { name: gt('きのみ') })"
          >
            <span class="chipBtn__icon" v-html="iconBerrySvg" aria-hidden="true"></span>
            <span class="chipBtn__text">{{ gt("きのみ") }}</span>
          </button>
          <button
            class="chipBtn"
            :class="{ 'chipBtn--on': selectedSpecialties.includes('Ingredients') }"
            type="button"
            data-testid="box-filter-ingredient"
            @click="box.toggleSpecialty('Ingredients')"
            :aria-label="t('box.list.specialtyAria', { name: gt('食材') })"
          >
            <span class="chipBtn__icon" v-html="iconIngredientsSvg" aria-hidden="true"></span>
            <span class="chipBtn__text">{{ gt("食材") }}</span>
          </button>
          <button
            class="chipBtn"
            :class="{ 'chipBtn--on': selectedSpecialties.includes('Skills') }"
            type="button"
            data-testid="box-filter-skill"
            @click="box.toggleSpecialty('Skills')"
            :aria-label="t('box.list.specialtyAria', { name: gt('スキル') })"
          >
            <span class="chipBtn__icon" v-html="iconSkillsSvg" aria-hidden="true"></span>
            <span class="chipBtn__text">{{ gt("スキル") }}</span>
          </button>
          <button
            class="chipBtn"
            :class="{ 'chipBtn--on': selectedSpecialties.includes('All') }"
            type="button"
            data-testid="box-filter-all"
            @click="box.toggleSpecialty('All')"
            :aria-label="t('box.list.specialtyAria', { name: gt('オール') })"
          >
            <span class="chipBtn__icon" v-html="iconAllSvg" aria-hidden="true"></span>
            <span class="chipBtn__text">{{ gt("オール") }}</span>
          </button>
          <button
            class="chipBtn"
            :class="{ 'chipBtn--on': inCalculatorOnly }"
            type="button"
            data-testid="box-filter-calculating"
            @click="inCalculatorOnly = !inCalculatorOnly"
            :title="t('box.list.inCalculatorOnlyTitle')"
            :aria-label="t('box.list.inCalculatorOnlyAria')"
          >
            <span class="chipBtn__icon" v-html="iconCheckSvg" aria-hidden="true"></span>
            <span class="chipBtn__text">{{ t("box.list.calculating") }}</span>
          </button>
        </div>

        <div class="boxCustomTagFilters" data-testid="box-custom-tag-filters">
          <span v-if="customTags.length" class="boxCustomTagFilters__label">{{ t("box.tags.label") }}</span>
          <button
            v-for="tag in customTags"
            :key="tag.id"
            class="chipBtn"
            :class="{ 'chipBtn--on': selectedCustomTagIds.includes(tag.id) }"
            type="button"
            :data-testid="`box-filter-tag-${tag.id}`"
            :aria-pressed="selectedCustomTagIds.includes(tag.id)"
            @click="box.toggleCustomTagFilter(tag.id)"
          >
            <span class="chipBtn__text">{{ tag.name }}</span>
          </button>
          <button
            v-if="customTags.length"
            class="chipBtn"
            :class="{ 'chipBtn--on': untaggedOnly }"
            type="button"
            data-testid="box-filter-untagged"
            :aria-pressed="untaggedOnly"
            @click="box.toggleUntaggedFilter()"
          >
            <span class="chipBtn__text">{{ t("box.tags.untagged") }}</span>
          </button>
          <button
            class="chipBtn boxCustomTagFilters__manage"
            :class="{ 'boxCustomTagFilters__manage--open': bulkTagOpen }"
            type="button"
            data-testid="box-tag-bulk-toggle"
            :aria-expanded="bulkTagOpen"
            @click="toggleBulkTagPanel"
          >
            <span class="chipBtn__text">{{ t("box.tags.bulkOpen") }}</span>
          </button>
          <button
            class="chipBtn boxCustomTagFilters__manage"
            :class="{ 'boxCustomTagFilters__manage--open': tagManagerOpen }"
            type="button"
            data-testid="box-tag-manager-toggle"
            :aria-expanded="tagManagerOpen"
            @click="toggleTagManager"
          >
            <span class="chipBtn__text">{{ t("box.tags.manage") }}</span>
          </button>
        </div>

        <section v-if="bulkTagOpen" class="boxTagBulk" data-testid="box-tag-bulk">
          <span class="boxTagBulk__title">{{ t("box.tags.bulkTitle", { count: sortedBoxEntries.length }) }}</span>
          <!-- 2行で1つのグリッドにして、上下の入力欄とボタンの幅をそろえる。
               入力欄で Enter を押したとき（送信）は「追加して登録」になる。 -->
          <form class="boxTagBulk__controls" @submit.prevent="addAndAssignBulkTag">
            <template v-if="customTags.length">
              <select
                v-model="bulkTagId"
                class="field__input"
                data-testid="box-tag-bulk-select"
                :aria-label="t('box.tags.bulkTitle', { count: sortedBoxEntries.length })"
                @change="bulkTagStatus = ''"
              >
                <option v-for="tag in customTags" :key="tag.id" :value="tag.id">{{ tag.name }}</option>
              </select>
              <button
                class="btn btn--primary btn--sm"
                type="button"
                data-testid="box-tag-bulk-apply"
                :disabled="!bulkTagId || bulkAssignableCount === 0"
                @click="assignTagToFiltered"
              >{{ t("box.tags.bulkApply") }}</button>
            </template>
            <input
              v-model="bulkNewTagName"
              class="field__input"
              data-testid="box-tag-bulk-name-input"
              :maxlength="box.maxCustomTagNameLength"
              :placeholder="t('box.tags.namePlaceholder')"
              :aria-label="t('box.tags.namePlaceholder')"
              @input="bulkTagError = ''"
            />
            <button
              class="btn btn--primary btn--sm"
              type="submit"
              data-testid="box-tag-bulk-add"
              :disabled="!bulkNewTagName.trim() || customTags.length >= box.maxCustomTags || sortedBoxEntries.length === 0"
            >{{ t("box.tags.bulkAddApply") }}</button>
          </form>
          <p v-if="bulkTagError" class="field__error boxTagBulk__error" role="alert">{{ bulkTagError }}</p>
          <p v-if="bulkTagStatus" class="boxTagBulk__status" role="status">{{ bulkTagStatus }}</p>
        </section>

        <section v-if="tagManagerOpen" ref="tagManagerRef" class="boxTagManager" data-testid="box-tag-manager" :aria-label="t('box.tags.manageTitle')">
          <form class="boxTagManager__add" @submit.prevent="addCustomTag">
            <input
              v-model="newTagName"
              class="field__input"
              data-testid="box-tag-name-input"
              :maxlength="box.maxCustomTagNameLength"
              :placeholder="t('box.tags.namePlaceholder')"
              :aria-label="t('box.tags.namePlaceholder')"
            />
            <button class="btn btn--primary btn--sm" type="submit" data-testid="box-tag-add" :disabled="!newTagName.trim() || customTags.length >= box.maxCustomTags">
              {{ t("box.tags.add") }}
            </button>
          </form>
          <p v-if="tagManagerError" class="field__error boxTagManager__error" role="alert">{{ tagManagerError }}</p>
          <div v-if="customTags.length" class="boxTagManager__list">
            <div
              v-for="tag in tagManagerTags"
              :key="tag.id"
              class="boxTagManager__item"
              :class="{ 'boxTagManager__item--dragging': tagDrag?.id === tag.id }"
              :data-tag-id="tag.id"
            >
              <!-- 取っ手でドラッグして並べ替える（計算機の行と同じアイコン）。上下キーでも動かせる。
                   名前の変更中も出したままにする（消えると行の左端がずれる）。 -->
              <button
                class="boxTagManager__handle"
                type="button"
                :data-testid="`box-tag-handle-${tag.id}`"
                :aria-label="t('box.tags.reorderAria', { name: tag.name })"
                @pointerdown="onTagHandlePress(tag.id, $event)"
                @touchstart="onTagHandlePress(tag.id, $event)"
                @mousedown="onTagHandlePress(tag.id, $event)"
                @keydown.up.prevent="moveTagByKey(tag.id, -1)"
                @keydown.down.prevent="moveTagByKey(tag.id, 1)"
              >
                <svg class="boxTagManager__handleIcon" aria-hidden="true" viewBox="0 0 16 17" width="14" height="15"><path d="M4.5 5.5L8 2 11.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 11.5L8 15 11.5 11.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
              <template v-if="editingTagId === tag.id">
                <form class="boxTagManager__edit" @submit.prevent="saveTagName(tag.id)">
                  <input
                    v-model="editingTagName"
                    class="field__input"
                    :data-testid="`box-tag-edit-input-${tag.id}`"
                    :maxlength="box.maxCustomTagNameLength"
                    :aria-label="t('box.tags.renameAria', { name: tag.name })"
                    @keydown.escape.prevent="cancelTagRename"
                  />
                  <button class="btn btn--primary btn--sm" type="submit" :disabled="!editingTagName.trim()">{{ t("box.tags.save") }}</button>
                  <button class="btn btn--neutral btn--sm" type="button" @click="cancelTagRename">{{ t("common.cancel") }}</button>
                </form>
              </template>
              <template v-else>
                <button
                  class="field__input boxTagManager__name"
                  type="button"
                  :data-testid="`box-tag-rename-${tag.id}`"
                  @click="startTagRename(tag.id, tag.name)"
                >
                  <span class="boxTagManager__nameText">{{ tag.name }}</span>
                  <span class="boxTagManager__usage">{{ t("box.tags.usageCount", { count: box.customTagUsageCount(tag.id) }) }}</span>
                </button>
                <button
                  class="boxTagManager__delete"
                  type="button"
                  :data-testid="`box-tag-delete-${tag.id}`"
                  :aria-label="t('box.tags.deleteAria', { name: tag.name })"
                  @click="pendingDeleteTagId = pendingDeleteTagId === tag.id ? null : tag.id"
                >×</button>
              </template>
              <div
                v-if="pendingDeleteTagId === tag.id"
                class="inlineConfirm boxTagManager__confirm"
                role="group"
                :aria-label="t('box.tags.deleteConfirm', { count: box.customTagUsageCount(tag.id) })"
                :data-testid="`box-tag-delete-confirm-${tag.id}`"
              >
                <p class="inlineConfirm__question">{{ t("box.tags.deleteConfirm", { count: box.customTagUsageCount(tag.id) }) }}</p>
                <p class="inlineConfirm__note">{{ t("box.tags.deleteUndoNote") }}</p>
                <div class="inlineConfirm__actions">
                  <button class="btn btn--danger btn--sm" type="button" @click="confirmDeleteTag(tag.id)">{{ t("box.tags.delete") }}</button>
                  <button class="btn btn--neutral btn--sm" type="button" @click="pendingDeleteTagId = null">{{ t("common.cancel") }}</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- 詳細設定 -->
        <details class="boxAdvanced" data-testid="box-advanced-panel" @toggle="onBoxAdvancedToggle">
          <summary class="boxAdvanced__summary" data-testid="box-advanced-summary">
            <span>{{ t("box.list.advancedSettings") }}</span>
          </summary>
          <div v-if="boxAdvancedMounted" class="boxAdvanced__content">
            <div class="boxAdvanced__row">
              <span class="boxAdvanced__label">{{ t("box.list.join") }}</span>
              <select v-model="filterJoinMode" class="field__input boxAdvanced__select" data-testid="box-filter-join-select" :aria-label="t('box.list.join')">
                <option value="and">{{ t("box.list.joinAnd") }}</option>
                <option value="or">{{ t("box.list.joinOr") }}</option>
              </select>
            </div>
            <div class="boxAdvanced__row">
              <span class="boxAdvanced__label">{{ t("box.list.tagJoin") }}</span>
              <select v-model="tagJoinMode" class="field__input boxAdvanced__select" data-testid="box-tag-join-select" :aria-label="t('box.list.tagJoin')">
                <option value="or">{{ t("box.list.tagJoinOr") }}</option>
                <option value="and">{{ t("box.list.tagJoinAnd") }}</option>
              </select>
            </div>
            <div class="boxAdvanced__section">

              <div class="boxAdvanced__row">
                <span class="boxAdvanced__label">{{ t("box.list.subskillJoin") }}</span>
                <select v-model="subSkillJoinMode" class="field__input boxAdvanced__select" data-testid="box-subskill-join-select" :aria-label="t('box.list.subskillJoin')">
                  <option value="or">{{ t("box.list.subskillJoinOr") }}</option>
                  <option value="and">{{ t("box.list.subskillJoinAnd") }}</option>
                </select>
              </div>
              <button
                class="btn btn--ghost btn--sm"
                type="button"
                data-testid="box-subskill-clear"
                @click="selectedSubSkillEns = []"
                :disabled="!selectedSubSkillEns.length"
              >
                {{ t("box.list.subskillClear") }}
              </button>
              <div class="boxAdvanced__list" data-testid="box-subskill-filter-list">
                <label v-for="s in availableSubSkills" :key="s.nameEn" class="boxAdvanced__item">
                  <input type="checkbox" class="boxAdvanced__check" :data-testid="'box-subskill-filter-' + s.nameEn" :value="s.nameEn" v-model="selectedSubSkillEns" />
                  <span class="boxAdvanced__itemLabel">{{ box.subSkillLabel(s) }}</span>
                </label>
              </div>
            </div>
          </div>
        </details>

        <div class="boxSortRow">
          <div class="boxSort">
            <span class="boxSort__label">{{ t("box.list.sortTitle") }}</span>
            <select v-model="boxSortKey" class="field__input boxSort__select" :aria-label="t('box.list.sortKeyAria')">
              <option value="labelFav">{{ t("box.list.sortLabelFav") }}</option>
              <option value="levelFav">{{ t("box.list.sortLevelFav") }}</option>
              <option value="dexFav">{{ t("box.list.sortDexFav") }}</option>
              <option value="sleepFav">{{ t("box.list.sortSleepFav") }}</option>
              <option value="label">{{ t("box.list.sortLabel") }}</option>
              <option value="level">{{ t("box.list.sortLevel") }}</option>
              <option value="dex">{{ t("box.list.sortDex") }}</option>
              <option value="sleep">{{ t("box.list.sortSleep") }}</option>
            </select>
            <button
              class="btn"
              :class="boxSortDir === 'asc' ? 'btn--primary' : 'btn--ghost'"
              type="button"
              @click="box.applySort('asc')"
            >
              {{ t("box.list.sortAsc") }}
            </button>
            <button
              class="btn"
              :class="boxSortDir === 'desc' ? 'btn--primary' : 'btn--ghost'"
              type="button"
              @click="box.applySort('desc')"
            >
              {{ t("box.list.sortDesc") }}
            </button>
          </div>
          <div class="boxSortRow__actions">
            <button
              ref="calcVisibleButtonRef"
              class="btn btn--sm"
              :class="calcVisibleFlash ? 'btn--done' : 'btn--ghost'"
              type="button"
              data-testid="box-calc-visible"
              :disabled="!visibleNotInCalcIds.length || calcVisibleConfirmRef?.isOpen"
              @click="onCalcVisibleRequest($event.currentTarget)"
            >
              {{ calcVisibleFlash ? calcVisibleLabel : t("box.list.calcVisible") }}
            </button>
            <button ref="clearAllButtonRef" class="btn btn--ghost btn--sm" type="button" data-testid="box-clear-all" @click="openClearConfirm($event.currentTarget)" :disabled="!boxEntries.length || clearConfirmRef?.isOpen">
              {{ t("box.clearAll") }}
            </button>
          </div>
        </div>

        <InlineConfirm
          ref="clearConfirmRef"
          id-prefix="box-clear-confirm"
          container-class="boxClearConfirm"
          :question="t('confirm.clearBox', { n: boxEntries.length })"
          :note="linkedCalcRowCountForAllBox > 0
            ? t('confirm.clearLinkedBoxNote', { count: linkedCalcRowCountForAllBox })
            : t('confirm.clearBoxNote')"
          :confirm-label="t('box.clearAllConfirmAction')"
          :cancel-label="t('common.cancel')"
          test-id="box-clear-confirm"
          confirm-test-id="box-clear-confirm-yes"
          cancel-test-id="box-clear-confirm-no"
          :disabled="!boxEntries.length"
          close-when-disabled
          :confirm-focus-target="historyUndoButton"
          @confirm="onClearBoxWithCalc"
        />

        <InlineConfirm
          ref="calcVisibleConfirmRef"
          id-prefix="box-calc-visible-confirm"
          container-class="boxClearConfirm"
          :question="t('box.list.calcVisibleWarn', { total: calcRowCountAfterAddAll })"
          :note="t(calcVisibleRoomUnderLimit > 0 ? 'box.list.calcVisibleWarnNote' : 'box.list.calcVisibleWarnNoteFull', { limit: CALC_ROW_SOFT_LIMIT })"
          :confirm-label="t('box.list.calcVisibleAll', { count: visibleNotInCalcIds.length })"
          confirm-variant="primary"
          :alt-label="calcVisibleRoomUnderLimit > 0
            ? t('box.list.calcVisibleUpToLimit', { limit: CALC_ROW_SOFT_LIMIT, count: calcVisibleRoomUnderLimit })
            : ''"
          :cancel-label="t('common.cancel')"
          test-id="box-calc-visible-confirm"
          confirm-test-id="box-calc-visible-confirm-all"
          alt-test-id="box-calc-visible-confirm-limit"
          cancel-test-id="box-calc-visible-confirm-no"
          :disabled="!visibleNotInCalcIds.length"
          close-when-disabled
          :confirm-focus-target="visibleNotInCalcIds.length ? calcVisibleButtonRef : clearAllButtonRef"
          @confirm="addVisibleToCalc(visibleNotInCalcIds)"
          @alt="addVisibleToCalc(visibleNotInCalcIds.slice(0, calcVisibleRoomUnderLimit))"
        />

        <div class="boxList" ref="boxListRef" v-if="sortedBoxEntries.length">
          <template v-for="(e, idx) in sortedBoxEntries" :key="e.id">
            <div
              class="boxTile"
              :class="[boxTileClassById.get(e.id) ?? 'boxTile--type-unknown', { 'boxTile--active': e.id === selectedBoxId, 'boxTile--hover': hoveredTileId === e.id || e.id === selectedBoxId, 'boxTile--pressing': shouldShowTilePressFeedback(e.id) }]"
              :data-type="e.derived ? getPokemonType(e.derived.pokedexId, e.derived.form) : 'unknown'"
              @mouseenter="onTileMouseEnter(e.id)"
              @mouseleave="onTileMouseLeave"
              @pointerdown="onTilePress($event, e.id)"
              @touchstart.passive="onTilePress($event, e.id)"
              @mousedown="onTilePress($event, e.id)"
            >
              <button
                type="button"
                class="boxTile__select"
                data-testid="box-tile"
                :title="calcLinkedBoxIds.has(e.id) ? t('box.list.longPressRemoveCalc') : t('box.list.longPressAddCalc')"
                @click="onTileSelectClick($event, e.id)"
              >
                <div class="boxTile__topRow">
                  <span class="boxTile__lv">Lv{{ individualById.get(e.id)?.level }}</span>
                  <!-- 未設定・0h は表示しない。aria-label は付けない（付けるとタイル名から時間が消える） -->
                  <span v-if="individualById.get(e.id)?.sleepHours" class="boxTile__sleep" :title="t('box.detail.sleepHours')">{{ individualById.get(e.id)?.sleepHours }}h</span>
                  <div class="boxTile__iconRow">
                    <span v-if="calcLinkedBoxIds.has(e.id)" class="boxTile__calcMark" :aria-label="t('box.list.inCalculator')" :title="t('box.list.inCalculator')" v-html="iconCheckSvg"></span>
                    <span v-if="e.favorite" class="boxTile__fav" :aria-label="t('box.list.favorite')" :title="t('box.list.favorite')" v-html="iconStarSvg"></span>
                  </div>
                </div>
                <span class="boxTile__name">{{ boxDisplayTitleById.get(e.id) ?? box.displayBoxTitle(e) }}</span>
              </button>
              <button
                type="button"
                class="boxTile__favZone"
                data-testid="box-tile-fav-zone"
                :aria-label="t('box.list.favorite')"
                :aria-pressed="!!e.favorite"
                :title="t('box.list.favorite')"
                @click="onTileFavoriteClick($event, e.id)"
              ></button>
            </div>

            <div v-if="idx === detailInsertAfterIndex && selectedBox && selectedDetail" class="boxDetail boxDetail--inline" data-testid="box-detail-panel">
              <div class="boxDetail__head">
                <h4 class="boxDetail__title">{{ t("box.list.selected", { name: boxDisplayTitleById.get(selectedBox.id) ?? box.displayBoxTitle(selectedBox) }) }}</h4>
                <div class="boxDetail__actions">
                  <button
                    class="btn btn--primary"
                    :class="{ 'btn--done': calcBtnFlash }"
                    type="button"
                    data-testid="box-detail-calc"
                    @click="onApplyToCalcWithFlash()"
                  >
                    {{ calcBtnFlash ? calcBtnLabel : calcLinkedBoxIds.has(selectedBox.id) ? t("box.add.removeFromCalc") : t("box.add.toCalc") }}
                  </button>
                  <button
                    class="btn btn--danger"
                    type="button"
                    data-testid="box-detail-delete"
                    @click="onDeleteSelectedRequest($event.currentTarget)"
                  >
                    {{ t("box.deleteFromBox") }}
                  </button>
                </div>
              </div>

              <InlineConfirm
                :ref="setDeleteConfirmRef"
                id-prefix="box-delete-linked-confirm"
                container-class="boxDetail__deleteConfirm"
                :question="t('confirm.deleteLinkedBox', { name: boxDisplayTitleById.get(selectedBox.id) ?? box.displayBoxTitle(selectedBox) })"
                :note="t('confirm.deleteLinkedBoxNote', { count: selectedLinkedCalcRowCount })"
                :confirm-label="t('box.deleteFromBox')"
                :cancel-label="t('common.cancel')"
                test-id="box-delete-linked-confirm"
                confirm-test-id="box-delete-linked-confirm-yes"
                cancel-test-id="box-delete-linked-confirm-no"
                :disabled="selectedLinkedCalcRowCount === 0"
                close-when-disabled
                @confirm="onDeleteSelectedWithCalc"
              />

              <div class="boxDetail__grid">
                <div class="boxDetail__col">
                  <div class="boxDetail__kv boxDetail__kv--wide">
                    <div class="boxDetail__v">
                      <div>
                        <span class="boxDetail__strong">{{ box.displayPokemonName(selectedBox) ?? t("box.detail.unlinked") }}</span>
                        <span class="boxDetail__minor" v-if="selectedBox.derived?.pokedexId">
                          {{ t("box.detail.dexNo", { id: selectedBox.derived.pokedexId }) }}
                        </span>
                        <span class="boxDetail__minor" v-else>{{ t("box.detail.relinkHint") }}</span>
                      </div>

                      <div class="relinkRow suggest">
                        <input
                          v-model="relinkName"
                          class="field__input"
                          data-testid="box-detail-relink-input"
                          :placeholder="t('box.detail.relinkPh')"
                          @focus="relinkOpen = true"
                          @blur="box.onRelinkBlur"
                          @input="box.onRelinkInput"
                        />
                        <button class="btn btn--ghost" type="button" data-testid="box-detail-relink-button" @click="box.onRelinkApply" :disabled="!relinkName.trim()">
                          {{ t("box.detail.relinkButton") }}
                        </button>
                        <div class="boxDetail__minor" v-if="relinkFound">
                          {{
                            t("box.detail.relinkCandidate", {
                              name: getPokemonNameLocalized(relinkFound.pokedexId, relinkFound.form, locale),
                              id: relinkFound.pokedexId,
                              expType: relinkFound.expType,
                            })
                          }}
                        </div>
                        <div class="boxDetail__minor" v-else-if="relinkName.trim()">{{ t("box.detail.relinkNoCandidate") }}</div>
                        <div v-if="showRelinkSuggest" class="suggest__panel" data-testid="box-detail-relink-suggest-panel" role="listbox">
                          <button
                            v-for="n in relinkSuggestList"
                            :key="n.nameJa"
                            type="button"
                            class="suggest__item"
                            role="option"
                            @mousedown.prevent="box.pickRelinkName(n.nameJa)"
                          >
                            {{ n.display }}
                          </button>
                        </div>
                      </div>

                      <div class="boxDetail__minor" v-if="relinkStatus">{{ relinkStatus }}</div>
                    </div>
                  </div>

                  <div class="boxDetail__kv boxDetail__kv--wide">
                    <div class="boxDetail__k">{{ t("box.detail.nickname") }}</div>
                    <div class="boxDetail__v">
                      <div class="boxDetail__nickRow">
                        <div class="boxDetail__nickInput">
                          <input
                            class="field__input"
                            data-testid="box-detail-nickname-input"
                            :value="selectedBox.label ?? ''"
                            :placeholder="box.displayPokemonName(selectedBox) ?? t('common.optional')"
                            @change="box.onEditSelectedLabel(($event.target as HTMLInputElement).value)"
                          />
                          <div class="boxDetail__minor">{{ t("box.detail.nicknameClearHint") }}</div>
                        </div>
                        <button
                          class="boxDetail__favBtn"
                          :class="{ 'boxDetail__favBtn--on': !!selectedBox.favorite }"
                          type="button"
                          data-testid="box-detail-favorite"
                          @click="box.toggleSelectedFavorite"
                          :aria-pressed="!!selectedBox.favorite"
                          :aria-label="t('box.list.favorite')"
                          :title="t('box.list.favorite')"
                          v-html="iconStarSvg"
                        ></button>
                      </div>
                    </div>
                  </div>

                  <div class="boxDetail__kv boxDetail__kv--wide">
                    <div class="boxDetail__k">{{ t("box.tags.label") }}</div>
                    <div v-if="customTags.length" class="boxDetail__tagList" data-testid="box-detail-tags">
                      <button
                        v-for="tag in customTags"
                        :key="tag.id"
                        class="chipBtn"
                        :class="{ 'chipBtn--on': selectedBox.tagIds?.includes(tag.id) }"
                        type="button"
                        :data-testid="`box-detail-tag-${tag.id}`"
                        :aria-pressed="selectedBox.tagIds?.includes(tag.id) ?? false"
                        @click="box.toggleSelectedCustomTag(tag.id)"
                      >
                        <span class="chipBtn__text">{{ tag.name }}</span>
                      </button>
                    </div>
                    <p v-else class="boxDetail__minor boxDetail__tagEmpty">{{ t("box.tags.emptyHint") }}</p>
                  </div>

                  <div class="boxDetail__specs">
                  <div class="boxDetail__kv">
                    <div class="boxDetail__k">{{ t("box.detail.level") }}</div>
                    <div class="boxDetail__v">
                      <LevelPicker
                        :model-value="selectedDetail?.level ?? 1"
                        @update:model-value="(lv, coalesce) => box.setBoxLevel(lv, coalesce)"
                        keypad
                        :label="`${t('box.add.level')}: Lv${selectedDetail?.level ?? 1}`"
                        :max="MAX_LEVEL"
                      />
                    </div>
                  </div>

                  <div class="boxDetail__kv">
                    <div class="boxDetail__k">{{ t("calc.row.expRemaining") }}</div>
                    <div class="boxDetail__v">
                      <input
                        type="number"
                        min="0"
                        class="field__input"
                        data-testid="box-detail-exp-remaining-input"
                        v-keypad="t('calc.row.expRemaining')"
                        :value="boxExpRemainingInputValue"
                        @focus="onBoxExpRemainingFocus"
                        @input="boxExpRemainingDraft = ($event.target as HTMLInputElement).value"
                        @blur="onBoxExpRemainingBlur"
                        @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
                        :placeholder="t('common.optional')"
                      />
                    </div>
                  </div>

                  <div class="boxDetail__kv">
                    <div class="boxDetail__k">
                      {{ t("calc.row.nature") }}
                      <button
                        v-if="selectedDetail?.decoded?.natureName"
                        type="button"
                        class="hintIcon hintIcon--pill"
                        @click.stop="showHint($event, localizeNature(selectedDetail.decoded.natureName, locale))"
                      ><svg viewBox="0 0 24 24" width="12" height="12"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" fill="currentColor" fill-opacity="0.16"/><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
                    </div>
                    <div class="boxDetail__v">
                      <NatureSelect
                        v-model="selectedNature"
                        @update:model-value="box.onBoxItemNatureChange"
                        :label="t('calc.row.nature')"
                        :label-normal="t('calc.row.natureNormal')"
                        :label-up="t('calc.row.natureUp')"
                        :label-down="t('calc.row.natureDown')"
                      />
                    </div>
                  </div>

                  <div class="boxDetail__kv">
                    <div class="boxDetail__k">{{ t("box.list.specialty") }}</div>
                    <div class="boxDetail__v">
                      <div
                        v-if="(selectedDetail?.pokedexId ?? 0) > 0"
                        class="field__input field__input--static"
                        data-testid="box-detail-specialty-display"
                        :title="t('calc.row.specialtyFixedHint')"
                      >
                        {{
                          selectedDetail?.specialty === 'Berries'
                            ? gt('きのみ')
                            : selectedDetail?.specialty === 'Ingredients'
                              ? gt('食材')
                              : selectedDetail?.specialty === 'Skills'
                                ? gt('スキル')
                                : selectedDetail?.specialty === 'All'
                                  ? gt('オール')
                                  : t('box.detail.unknown')
                        }}
                      </div>
                      <select
                        v-else
                        class="field__input"
                        :value="selectedSpecialtySelectValue"
                        @change="box.onEditSelectedSpecialty(($event.target as HTMLSelectElement).value)"
                      >
                        <option value="">{{ t("box.detail.unknownAuto") }}</option>
                        <option value="Berries">{{ gt("きのみ") }}</option>
                        <option value="Ingredients">{{ gt("食材") }}</option>
                        <option value="Skills">{{ gt("スキル") }}</option>
                        <option value="All">{{ gt("オール") }}</option>
                      </select>
                    </div>
                  </div>

                  <div class="boxDetail__kv">
                    <div class="boxDetail__k">{{ t("calc.row.expType") }}</div>
                    <div class="boxDetail__v">
                      <div
                        v-if="(selectedDetail?.pokedexId ?? 0) > 0"
                        class="field__input field__input--static"
                        data-testid="box-detail-exptype-display"
                        :title="t('calc.row.expTypeFixedHint')"
                      >
                        {{ selectedDetail?.expType ?? 600 }}
                      </div>
                      <select
                        v-else
                        class="field__input"
                        :value="String(selectedDetail?.expType ?? 600)"
                        @change="box.onEditSelectedExpType(($event.target as HTMLSelectElement).value)"
                      >
                        <option value="600">600</option>
                        <option value="900">900</option>
                        <option value="1080">1080</option>
                        <option value="1320">1320</option>
                      </select>
                      <span class="boxDetail__minor" v-if="(selectedDetail?.pokedexId ?? 0) <= 0">
                        {{ t("box.detail.speciesUnknownHint") }}
                      </span>
                    </div>
                  </div>

                  <div class="boxDetail__kv">
                    <div class="boxDetail__k">
                      {{ t("box.detail.ingredients") }}
                      <button
                        v-if="selectedDetail.ingredientSlots"
                        type="button"
                        class="hintIcon hintIcon--pill"
                        @click.stop="showHint($event, selectedDetail.ingredientSlots.map(box.toIngredientLabel).join(' / '))"
                        v-html="iconIngredientsSvg"
                      ></button>
                    </div>
                    <div class="boxDetail__v">
                      <select
                        class="field__input"
                        data-testid="box-detail-ingredient-select"
                        :value="selectedDetail.ingredientType ?? ''"
                        @change="box.onEditSelectedIngredientType(($event.target as HTMLSelectElement).value)"
                      >
                        <option value="">{{ t("box.detail.unknownAuto") }}</option>
                        <option v-for="tt in IngredientTypes" :key="tt" :value="tt">{{ tt }}</option>
                      </select>
                    </div>
                  </div>

                  <div class="boxDetail__kv">
                    <div class="boxDetail__k">{{ t("box.detail.sleepHours") }}</div>
                    <div class="boxDetail__v sleepHoursRow">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        class="field__input"
                        :value="sleepHoursText"
                        data-testid="box-detail-sleep-hours-input"
                        v-keypad="t('box.detail.sleepHours')"
                        placeholder=""
                        @focus="onSleepHoursFocus"
                        @input="onSleepHoursInput(($event.target as HTMLInputElement).value)"
                        @blur="onSleepHoursBlur"
                        @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
                      />
                      <button
                        type="button"
                        class="btn btn--sleepCalc"
                        data-testid="box-detail-sleep-calc-toggle"
                        :class="{ 'btn--sleepCalc--open': showSleepCalc }"
                        :aria-expanded="showSleepCalc"
                        :aria-label="t('box.detail.sleepCalcButton')"
                        :title="t('box.detail.sleepCalcButton')"
                        @click="toggleSleepCalc"
                      >
                        <span v-if="showSleepCalc" class="btn--sleepCalc__chevron" aria-hidden="true">
                          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">
                            <path d="M18 15L12 9L6 15" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
                          </svg>
                        </span>
                        <span v-else v-html="iconCalculatorSvg" aria-hidden="true"></span>
                      </button>
                    </div>
                  </div>

                  <div v-if="showSleepCalc" class="sleepCalcPanel" :class="{ 'sleepCalcPanel--enter': sleepCalcAnimating }" data-testid="box-detail-sleep-calc" @animationend="onSleepCalcAnimEnd">
                    <div class="sleepCalcPanel__daily">
                      <label class="sleepCalcPanel__label">
                        {{ t("box.detail.sleepCalcDaily") }}
                        <span class="sleepCalcPanel__unit">{{ t("box.detail.sleepCalcDailyUnit") }}</span>
                        <button
                          type="button"
                          class="hintIcon"
                          data-testid="box-sleep-daily-hint"
                          style="margin-left: 4px;"
                          @click.stop="showHint($event, { kind: 'sleepDaily' })"
                        >?</button>
                      </label>
                      <input
                        v-model.number="tempDailySleepHours"
                        type="number"
                        min="1"
                        max="13"
                        step="0.5"
                        class="field__input sleepCalcPanel__input"
                        data-testid="box-sleep-daily-input"
                        v-keypad="{ label: t('box.detail.sleepCalcDaily'), decimal: true }"
                        @blur="onDailySleepBlur"
                      />
                    </div>
                    <div class="sleepTimeline">
                      <div class="sleepTimeline__axis">
                        <div :ref="setSleepTrackRowRef" class="sleepTimeline__trackRow" :class="[`sleepTimeline__trackRow--${locale}`, { 'sleepTimeline__trackRow--hasOffset': should500hOffset }]">
                          <div class="sleepTimeline__track">
                            <div class="sleepTimeline__progress" :style="{ width: progressPct + '%' }"></div>
                          </div>
                          <div
                            v-for="ms in sleepMilestones"
                            :key="ms.hours"
                            class="sleepTimeline__milestone"
                            :class="[nodeClass(ms), { 'sleepTimeline__milestone--offset': ms.hours === 500 && should500hOffset }]"
                            :data-milestone="ms.hours"
                            :style="{ left: milestoneLeftPct(ms.hours) + '%' }"
                          >
                            <div class="sleepTimeline__dot">
                              <span v-if="ms.achieved" class="sleepTimeline__dotMark">✓</span>
                              <span v-else class="sleepTimeline__dotMark">{{ ms.index }}</span>
                            </div>
                            <div class="sleepTimeline__label">{{ ms.hours }}h</div>
                            <div class="sleepTimeline__status">
                              <template v-if="ms.achieved">{{ t("box.detail.sleepMilestoneAchieved") }}</template>
                              <template v-else>
                                <div class="sleepTimeline__days">
                                  {{ t("box.detail.sleepMilestoneDaysLeft", { days: ms.remainingDays }) }}
                                </div>
                                <div class="sleepTimeline__date">{{ ms.estimatedDate }}</div>
                              </template>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  </div>
                </div>

                <div class="boxDetail__col">
                  <div class="boxDetail__kv boxDetail__kv--wide">
                    <div class="boxDetail__k">{{ t("box.detail.subSkills") }}</div>
                    <div class="boxDetail__v">
                      <div class="boxDetail__subEdit" data-testid="box-detail-subskills">
                        <div v-for="lv in [10, 25, 50, 70, 80]" :key="lv" class="subField">
                          <span class="subField__k">Lv{{ lv }}</span>
                          <select
                            :value="boxEditSubInputs[String(lv)] ?? ''"
                            class="field__input"
                            :class="{ 'field__input--error': !!boxEditSubErrors[String(lv)] }"
                            @change="box.onBoxEditSubInput(lv, ($event.target as HTMLSelectElement).value); box.onBoxEditSubBlur(lv)"
                          >
                            <option value=""></option>
                            <option v-for="label in subSkillOptionLabels" :key="label" :value="label">{{ label }}</option>
                          </select>
                          <span v-if="boxEditSubErrors[String(lv)]" class="field__error">{{ boxEditSubErrors[String(lv)] }}</span>
                        </div>
                      </div>
                    </div>
                  </div>


                </div>
              </div>
            </div>
          </template>
        </div>
        <p class="boxEmpty" v-else>{{ t("box.empty") }}</p>
      </div>
    </div>

    <!-- ツールチップ（ヒント） -->
    <Teleport to="body">
      <div v-if="hintState.visible" class="hintOverlay" data-testid="box-hint-overlay" @click.stop="closeHint"></div>
      <div
        v-if="hintState.visible"
        ref="hintPopoverRef"
        class="hintPopover hintPopover--anchored"
        data-testid="box-hint-popover"
        :style="{ left: hintState.left + 'px', top: hintState.top + 'px' }"
        @click.stop
      >
        <template v-if="hintState.content.kind === 'text'">
          {{ hintState.content.text }}
        </template>
        <template v-else>
          {{ t('box.detail.sleepCalcDailyHintPrefix') }}<button type="button" class="link-settings" data-testid="box-sleep-hint-settings" @click="openSettingsFromHint">{{ t('box.detail.sleepCalcDailyHintSettings') }}</button>{{ t('box.detail.sleepCalcDailyHintSuffix') }}
        </template>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { ref, watch, nextTick, computed, onBeforeUnmount, inject } from "vue";
import type { ComponentPublicInstance, Ref } from "vue";
import { useI18n } from "vue-i18n";
import { localizeNature } from "../i18n/terms";
import { IngredientTypes } from "../domain/box/nitoyon";
import { getPokemonType } from "../domain/pokesleep/pokemon-names";
import { getPokemonNameLocalized } from "../domain/pokesleep/pokemon-name-localize";
import NatureSelect from "./NatureSelect.vue";
import { useDismissOnScroll } from "../composables/useDismissOnScroll";
import { useDraftField } from "../composables/useDraftField";
import { placeNearAnchor } from "../utils/anchoredPlacement";
import InlineConfirm from "./InlineConfirm.vue";
import { HISTORY_UNDO_BUTTON_KEY } from "../composables/historyUndoButton";

import type { BoxStore } from "../composables/useBoxStore";
import type { CalcStore } from "../composables/useCalcStore";
import { useCandyStore } from "../composables/useCandyStore";
import { maxLevel as MAX_LEVEL } from "../domain/pokesleep/tables";

import iconBerrySvg from "../assets/icons/berry.svg?raw";
import iconIngredientsSvg from "../assets/icons/ingredients.svg?raw";
import iconSkillsSvg from "../assets/icons/skills.svg?raw";
import iconAllSvg from "../assets/icons/all.svg?raw";
import iconStarSvg from "../assets/icons/star.svg?raw";
import iconCalculatorSvg from "../assets/icons/calculator.svg?raw";
import iconCheckSvg from "../assets/icons/check.svg?raw";
import {
  calcSleepMilestones,
  normalizeDailySleepInput,
  normalizeSleepHoursValue,
  normalizeSleepHoursInput,
  type SleepMilestoneResult,
} from "../domain/box/sleep-milestones";

const props = defineProps<{
  box: BoxStore;
  calc: CalcStore;
  gt: (s: string) => string;
}>();
const emit = defineEmits<{
  (e: "apply-to-calc", boxId: string): void;
  (e: "toggle-calc", boxId: string): void;
  (e: "add-many-to-calc", boxIds: string[]): void;
  (e: "open-settings"): void;
}>();

const { t, locale } = useI18n();
const box = props.box;
const calc = props.calc;
const gt = props.gt;

// 全消去やタグ削除のあとは、すぐ戻せるよう「元に戻す」へフォーカスを移す
const historyUndoButton = inject(HISTORY_UNDO_BUTTON_KEY, ref(null));
const clearConfirmRef = ref<InstanceType<typeof InlineConfirm> | null>(null);
const calcVisibleConfirmRef = ref<InstanceType<typeof InlineConfirm> | null>(null);
// 「表示中のポケモンを計算する」の確認を閉じたあとのフォーカス先。
// 全員追加してボタンが押せなくなったら、同じ列の隣（全消去）へ移す。
const calcVisibleButtonRef = ref<HTMLButtonElement | null>(null);
const clearAllButtonRef = ref<HTMLButtonElement | null>(null);
const deleteConfirmRef = ref<InstanceType<typeof InlineConfirm> | null>(null);
const tagManagerRef = ref<HTMLElement | null>(null);

// Aliases for v-model so the template compiler updates `.value` correctly.
const boxEntries = box.boxEntries;
const individualById = box.individualById;
const selectedBoxId = box.selectedBoxId;
const addLookup = box.addLookup;
const addNameSuggestList = box.addNameSuggestList;
const showAddNameSuggest = box.showAddNameSuggest;
const ingredientTypeOptions = box.ingredientTypeOptions;
const addSubErrors = box.addSubErrors;
const subSkillOptionLabels = box.subSkillOptionLabels;
const sortedBoxEntries = box.sortedBoxEntries;
const detailInsertAfterIndex = box.detailInsertAfterIndex;
const selectedBox = box.selectedBox;
const selectedDetail = box.selectedDetail;
const selectedSpecialtySelectValue = box.selectedSpecialtySelectValue;
const availableSubSkills = box.availableSubSkills;
const boxSortDir = box.boxSortDir;
const selectedSpecialties = box.selectedSpecialties;
const customTags = box.customTags;
const selectedCustomTagIds = box.selectedCustomTagIds;
const untaggedOnly = box.untaggedOnly;
const relinkFound = box.relinkFound;
const relinkSuggestList = box.relinkSuggestList;
const showRelinkSuggest = box.showRelinkSuggest;
const relinkStatus = box.relinkStatus;
const boxEditSubInputs = box.boxEditSubInputs;
const boxEditSubErrors = box.boxEditSubErrors;
const selectedLinkedCalcRowCount = computed(() => {
  const id = selectedBox.value?.id;
  return id ? calc.countRowsByBoxIds([id]) : 0;
});
const linkedCalcRowCountForAllBox = computed(() =>
  calc.countRowsByBoxIds(boxEntries.value.map((entry) => entry.id)),
);

// 詳細パネルはタイルの v-for 内にあるため、通常の template ref は配列になる。
function setDeleteConfirmRef(instance: Element | ComponentPublicInstance | null): void {
  deleteConfirmRef.value = instance as InstanceType<typeof InlineConfirm> | null;
}

/* ===== Custom tags ===== */
const tagManagerOpen = ref(false);
const bulkTagOpen = ref(false);
const newTagName = ref("");
const editingTagId = ref<string | null>(null);
const editingTagName = ref("");
const pendingDeleteTagId = ref<string | null>(null);
const tagManagerError = ref("");
const boxAddSelectedTagIds = ref<string[]>([]);
const boxAddNewTagName = ref("");
const boxAddTagError = ref("");
const bulkTagId = ref("");
const bulkTagStatus = ref("");
const bulkNewTagName = ref("");
const bulkTagError = ref("");

const bulkAssignableCount = computed(() => {
  const id = bulkTagId.value;
  if (!id) return 0;
  return sortedBoxEntries.value.filter((entry) => !entry.tagIds?.includes(id)).length;
});

function duplicateTagName(name: string, exceptId?: string): boolean {
  const normalized = name.trim().toLocaleLowerCase();
  return customTags.value.some((tag) => tag.id !== exceptId && tag.name.toLocaleLowerCase() === normalized);
}

function toggleBoxAddTag(id: string): void {
  const next = new Set(boxAddSelectedTagIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  boxAddSelectedTagIds.value = [...next];
}

/** 入力欄の名前でタグを作る。作れないときはエラー文言を error に入れて null を返す。 */
function createCustomTag(nameRef: Ref<string>, error: Ref<string>): string | null {
  const name = nameRef.value.trim();
  error.value = "";
  if (customTags.value.length >= box.maxCustomTags) {
    error.value = t("box.tags.limit", { count: box.maxCustomTags });
    return null;
  }
  if (duplicateTagName(name)) {
    error.value = t("box.tags.duplicate");
    return null;
  }
  const id = box.addCustomTag(name);
  if (id) nameRef.value = "";
  return id;
}

function addAndSelectBoxAddTag(): void {
  const id = createCustomTag(boxAddNewTagName, boxAddTagError);
  if (id) boxAddSelectedTagIds.value = [...boxAddSelectedTagIds.value, id];
}

/** 新しいタグを作り、表示中の個体へそのまま一括登録する。Undo はタグ作成と登録の2回に分かれる。 */
function addAndAssignBulkTag(): void {
  bulkTagStatus.value = "";
  if (!sortedBoxEntries.value.length) return;
  const id = createCustomTag(bulkNewTagName, bulkTagError);
  if (!id) return;
  bulkTagId.value = id;
  assignTagToFiltered();
}

watch(customTags, (tags) => {
  const validIds = new Set(tags.map((tag) => tag.id));
  boxAddSelectedTagIds.value = boxAddSelectedTagIds.value.filter((id) => validIds.has(id));
  if (!validIds.has(bulkTagId.value)) bulkTagId.value = tags[0]?.id ?? "";
}, { immediate: true });

function assignTagToFiltered(): void {
  const count = box.assignCustomTagToFiltered(bulkTagId.value);
  bulkTagStatus.value = count > 0
    ? t("box.tags.bulkDone", { count })
    : t("box.tags.bulkAlready");
}

function toggleTagManager(): void {
  tagManagerOpen.value = !tagManagerOpen.value;
  if (tagManagerOpen.value) bulkTagOpen.value = false;
}

function toggleBulkTagPanel(): void {
  bulkTagOpen.value = !bulkTagOpen.value;
  bulkTagStatus.value = "";
  bulkTagError.value = "";
  if (bulkTagOpen.value) tagManagerOpen.value = false;
}

watch(
  () => sortedBoxEntries.value.map((entry) => entry.id).join("\u0000"),
  () => { bulkTagStatus.value = ""; },
  { flush: "sync" },
);

function addCustomTag(): void {
  createCustomTag(newTagName, tagManagerError);
}

function startTagRename(id: string, name: string): void {
  pendingDeleteTagId.value = null;
  tagManagerError.value = "";
  editingTagId.value = id;
  editingTagName.value = name;
  // 1回のタップで入力できるよう、変更欄に切り替えたらすぐ入力欄にフォーカスする。
  // iOS はタップの処理の中で focus() しないとキーボードを出さないので、
  // setTimeout などで遅らせない（nextTick はタップの処理の中で実行される）。
  nextTick(() => tagManagerRef.value?.querySelector<HTMLInputElement>(`[data-testid="box-tag-edit-input-${id}"]`)?.focus());
}

function cancelTagRename(): void {
  editingTagId.value = null;
  editingTagName.value = "";
  tagManagerError.value = "";
}

function saveTagName(id: string): void {
  const name = editingTagName.value.trim();
  const current = customTags.value.find((tag) => tag.id === id);
  tagManagerError.value = "";
  if (!current || !name) return;
  if (name === current.name) {
    cancelTagRename();
    return;
  }
  if (duplicateTagName(name, id)) {
    tagManagerError.value = t("box.tags.duplicate");
    return;
  }
  if (box.renameCustomTag(id, name)) cancelTagRename();
}

function confirmDeleteTag(id: string): void {
  box.deleteCustomTag(id);
  pendingDeleteTagId.value = null;
  if (editingTagId.value === id) cancelTagRename();
  nextTick(() => historyUndoButton.value?.focus());
}

/* ===== Custom tags: 並べ替え ===== */
/**
 * ドラッグ中の状態。thresholds は、つかんだ行以外の各行について、指がそのYを越えたら
 * その行より下に入る境目（ドラッグ開始時に決め、並び替え表示中もそのまま使う）。
 */
type TagDrag = {
  id: string;
  thresholds: number[];
  toIndex: number;
};
const tagDrag = ref<TagDrag | null>(null);

/** ドラッグ中は、離したときの並びをその場で見せる。 */
const tagManagerTags = computed(() => {
  const drag = tagDrag.value;
  if (!drag) return customTags.value;
  const rest = customTags.value.filter((tag) => tag.id !== drag.id);
  const moving = customTags.value.find((tag) => tag.id === drag.id);
  if (!moving) return customTags.value;
  rest.splice(drag.toIndex, 0, moving);
  return rest;
});

/** つかんでいる指・ポインターの追跡（入力のまとめは trackPress.ts）。 */
let tagPress: Press | null = null;

/** 取っ手を押したらドラッグを始める。指での並べ替え中はページをスクロールさせない。 */
function onTagHandlePress(id: string, ev: Event): void {
  // ドラッグ中は新しく始めない（別の指で重ならないように）
  if (tagDrag.value) return;
  const press = trackPress(ev, {
    move: ({ y }) => {
      moveTagDrag(y);
      return true;
    },
    end: (commit) => (commit ? dropTagDrag() : endTagDrag()),
  });
  if (!press) return;
  if (!startTagDrag(id, press.y)) {
    press.stop();
    return;
  }
  tagPress = press;
  ev.preventDefault();
}

function startTagDrag(id: string, clientY: number): boolean {
  const items = [...(tagManagerRef.value?.querySelectorAll<HTMLElement>(".boxTagManager__item") ?? [])];
  const fromIndex = customTags.value.findIndex((tag) => tag.id === id);
  if (fromIndex < 0 || items.length !== customTags.value.length) return false;
  // つかんだ行の中心が隣の行に差し掛かったら入れ替える（上の行は下端、下の行は上端が境目）。
  // 指のYで比べられるよう、つかんだ位置から行の中心までの差を引いておく。
  const rects = items.map((el) => el.getBoundingClientRect());
  const own = rects[fromIndex]!;
  const offset = own.top + own.height / 2 - clientY;
  tagDrag.value = {
    id,
    thresholds: rects
      .filter((_, index) => index !== fromIndex)
      .map((rect, index) => (index < fromIndex ? rect.bottom : rect.top) - offset),
    toIndex: fromIndex,
  };
  return true;
}

function moveTagDrag(clientY: number): void {
  const drag = tagDrag.value;
  if (!drag) return;
  // 越えた境目の数＝入る位置
  const toIndex = drag.thresholds.filter((y) => y < clientY).length;
  if (toIndex !== drag.toIndex) tagDrag.value = { ...drag, toIndex };
}

function dropTagDrag(): void {
  const drag = tagDrag.value;
  endTagDrag();
  if (drag) box.moveCustomTag(drag.id, drag.toIndex);
}

function endTagDrag(): void {
  tagDrag.value = null;
  tagPress?.stop();
  tagPress = null;
}

function moveTagByKey(id: string, delta: number): void {
  const index = customTags.value.findIndex((tag) => tag.id === id);
  if (index < 0 || !box.moveCustomTag(id, index + delta)) return;
  // 行が入れ替わっても同じタグの取っ手にフォーカスを残す（続けて押せるように）
  nextTick(() => tagManagerRef.value?.querySelector<HTMLElement>(`[data-testid="box-tag-handle-${id}"]`)?.focus());
}

onBeforeUnmount(endTagDrag);

watch(tagManagerOpen, (open) => {
  if (open) return;
  endTagDrag();
  cancelTagRename();
  pendingDeleteTagId.value = null;
  tagManagerError.value = "";
});
/**
 * あとEXP: フォーカス中のみ編集中の文字列を保持し、フォーカスアウト／Enter でストアへ確定する。
 * 1文字ごとに確定させると "1500" の途中の "1" が上限クランプに巻き込まれて戻せなくなるため、
 * CalcPanel の各入力欄（expRemainingDraftByRowId）と同じ方式に揃えている。
 */
const boxExpRemainingDraft = ref<string | null>(null);

const boxExpRemainingInputValue = computed(() =>
  boxExpRemainingDraft.value ?? String(selectedDetail.value?.expRemaining ?? 0),
);

function onBoxExpRemainingFocus() {
  boxExpRemainingDraft.value = String(selectedDetail.value?.expRemaining ?? 0);
}

function onBoxExpRemainingBlur() {
  const draft = boxExpRemainingDraft.value;
  boxExpRemainingDraft.value = null;
  if (draft === null) return;
  box.onEditSelectedExpRemaining(draft);
}

/* ===== Sleep milestone calc (local state) ===== */
const showSleepCalc = ref(false);
const tempDailySleepHours = ref<number | null>(null);

function onDailySleepBlur() {
  if (normalizeDailySleepInput(tempDailySleepHours.value) == null) {
    tempDailySleepHours.value = calc.sleepSettings.value.dailySleepHours;
  }
}

// 累計睡眠時間: 確定（blur）で書き込む。保存値を直接読むので、計算機での編集や Undo にも追従する。
// 不正値（空欄・負数・数値以外）は blur で捨てて保存値の表示に戻す。
const {
  text: sleepHoursText,
  focus: onSleepHoursFocus,
  input: onSleepHoursInput,
  blur: onSleepHoursBlur,
} = useDraftField(
  () => {
    const raw = selectedDetail.value?.sleepHours;
    return normalizeSleepHoursInput(String(raw ?? "")) != null ? String(Math.floor(raw!)) : "";
  },
  (v) => {
    if (normalizeSleepHoursInput(v) === undefined) return;
    box.setBoxSleepHours(v);
  },
);

const effectiveDailySleep = computed(() =>
  normalizeDailySleepInput(tempDailySleepHours.value) ?? calc.sleepSettings.value.dailySleepHours
);

const currentSleepHours = computed(() => normalizeSleepHoursValue(selectedDetail.value?.sleepHours));
const progressPct = computed(() => Math.min(100, (currentSleepHours.value / 2000) * 100));

const sleepMilestones = computed<SleepMilestoneResult[]>(() =>
  calcSleepMilestones({
    currentSleepHours: currentSleepHours.value,
    dailySleepHours: effectiveDailySleep.value,
    startGameDate: calc.currentGameDate.value,
  })
);

const nextMilestoneHours = computed(() => {
  const next = sleepMilestones.value.find((x) => !x.achieved);
  return next?.hours ?? null;
});

const sleepCalcAnimating = ref(false);

function toggleSleepCalc() {
  const opening = !showSleepCalc.value;
  showSleepCalc.value = opening;
  if (opening) {
    sleepCalcAnimating.value = true;
  }
}

function onSleepCalcAnimEnd() {
  sleepCalcAnimating.value = false;
}

function milestoneLeftPct(hours: number) {
  return (hours / 2000) * 100;
}

function nodeClass(ms: SleepMilestoneResult) {
  if (ms.achieved) return "sleepTimeline__milestone--done";
  if (nextMilestoneHours.value === ms.hours) return "sleepTimeline__milestone--next";
  return "sleepTimeline__milestone--future";
}

/**
 * 200h/500h マイルストーンの水平干渉を検出し、500h を下方オフセットするか判定。
 * コンテナ幅 × パーセント位置 + offsetWidth で計算するため、オフセット状態に依存しない。
 * ResizeObserver でコンテナ幅の変化を追従し、sleepMilestones の変更でも再判定する。
 */
const sleepTrackRowRef = ref<HTMLElement | null>(null);
const should500hOffset = ref(false);
let _sleepTrackRO: ResizeObserver | null = null;

function checkMilestoneCollision() {
  const container = sleepTrackRowRef.value;
  if (!container) { should500hOffset.value = false; return; }

  // 両方達成済みならオフセット不要（短い「達成!」ラベルは干渉しない）
  const ms200 = sleepMilestones.value.find((x) => x.hours === 200);
  const ms500 = sleepMilestones.value.find((x) => x.hours === 500);
  if (ms200?.achieved && ms500?.achieved) { should500hOffset.value = false; return; }

  const el200 = container.querySelector('[data-milestone="200"]') as HTMLElement | null;
  const el500 = container.querySelector('[data-milestone="500"]') as HTMLElement | null;
  if (!el200 || !el500) { should500hOffset.value = false; return; }

  const w = container.clientWidth;
  const right200 = w * 0.10 + el200.offsetWidth / 2;
  const left500 = w * 0.25 - el500.offsetWidth / 2;
  should500hOffset.value = right200 > left500 - 4;
}

function disconnectSleepTrackObserver() {
  _sleepTrackRO?.disconnect();
  _sleepTrackRO = null;
}

function attachSleepTrackObserver(el: HTMLElement) {
  disconnectSleepTrackObserver();
  nextTick(() => {
    if (sleepTrackRowRef.value !== el) return;
    checkMilestoneCollision();
    // ResizeObserver（iOS 13.4・Chrome 64 から）が無い端末では、初回の判定だけにする
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => checkMilestoneCollision());
    ro.observe(el);
    _sleepTrackRO = ro;
  });
}

/** function ref: クラスのみの再パッチ（同一要素）では observer を維持する */
function setSleepTrackRowRef(el: Element | ComponentPublicInstance | null) {
  const nextEl = el instanceof HTMLElement ? el : null;
  if (nextEl && nextEl === sleepTrackRowRef.value) return;
  sleepTrackRowRef.value = nextEl;
  if (nextEl) { attachSleepTrackObserver(nextEl); } else { disconnectSleepTrackObserver(); }
}

onBeforeUnmount(disconnectSleepTrackObserver);

// マイルストーンデータ変更時にも再判定（ラベル幅が変わりうる）
watch(sleepMilestones, () => checkMilestoneCollision(), { deep: true, flush: "post" });

/** 展開時に 1日の睡眠時間へ設定のデフォルトを表示（空欄にしない）。閉じたらオフセットをリセット */
watch(showSleepCalc, (open) => {
  if (open) {
    tempDailySleepHours.value = calc.sleepSettings.value.dailySleepHours;
  } else {
    should500hOffset.value = false;
  }
});

/** タイル行ごとに1回だけ displayBoxTitle / boxTileTypeClass を評価（ソート済み一覧の再描画コスト削減） */
const boxTileClassById = computed(() => {
  const m = new Map<string, string>();
  for (const e of sortedBoxEntries.value) {
    m.set(e.id, box.boxTileTypeClass(e));
  }
  return m;
});
const boxDisplayTitleById = computed(() => {
  const m = new Map<string, string>();
  for (const e of sortedBoxEntries.value) {
    m.set(e.id, box.displayBoxTitle(e));
  }
  return m;
});
/** 計算機（表示中スロット）に登録されているboxIdの集合。ボックス一覧タイルの強調表示に使う */
const calcLinkedBoxIds = computed(() => {
  const s = new Set<string>();
  for (const r of calc.rows.value) {
    if (r.boxId) s.add(r.boxId);
  }
  return s;
});

watch(calcLinkedBoxIds, (boxIds) => box.setCalculatorBoxIds(boxIds), { immediate: true });

/* ===== 表示中のポケモンを計算する ===== */
/** これを超えると計算が重くなりやすいので、追加前に確認する行数。 */
const CALC_ROW_SOFT_LIMIT = 10;
const calcVisibleFlash = ref(false);
const calcVisibleLabel = ref("");
/** 表示順のまま、計算機（表示中スロット）にまだ無い個体。 */
const visibleNotInCalcIds = computed(() =>
  sortedBoxEntries.value.filter((entry) => !calcLinkedBoxIds.value.has(entry.id)).map((entry) => entry.id),
);
const calcRowCountAfterAddAll = computed(() => calc.rows.value.length + visibleNotInCalcIds.value.length);
/** 上限まで追加するときに足せる数。既に上限以上なら 0。 */
const calcVisibleRoomUnderLimit = computed(() =>
  Math.min(visibleNotInCalcIds.value.length, Math.max(0, CALC_ROW_SOFT_LIMIT - calc.rows.value.length)),
);

function openClearConfirm(trigger: EventTarget | null): void {
  calcVisibleConfirmRef.value?.close();
  clearConfirmRef.value?.open(trigger);
}

function onCalcVisibleRequest(trigger: EventTarget | null): void {
  if (calcRowCountAfterAddAll.value > CALC_ROW_SOFT_LIMIT) {
    clearConfirmRef.value?.close();
    calcVisibleConfirmRef.value?.open(trigger);
    return;
  }
  addVisibleToCalc(visibleNotInCalcIds.value);
}

function addVisibleToCalc(boxIds: string[]): void {
  if (!boxIds.length) return;
  // 確認を開いている間に計算機側が変わると、渡した数と実際に足された数がずれる。
  // 親の処理は同期なので、行数の差で実際の数を数える。
  const before = calc.rows.value.length;
  emit("add-many-to-calc", boxIds);
  const added = calc.rows.value.length - before;
  if (added > 0) flashBtn(calcVisibleFlash, calcVisibleLabel, `✓ ${t("box.list.calcVisibleDone", { count: added })}`, 1500);
}

const importText = box.importText;
const importStatus = box.importStatus;
const boxFilter = box.boxFilter;
const filterJoinMode = box.filterJoinMode;
const tagJoinMode = box.tagJoinMode;
const favoritesOnly = box.favoritesOnly;
const inCalculatorOnly = box.inCalculatorOnly;
const subSkillJoinMode = box.subSkillJoinMode;
const selectedSubSkillEns = box.selectedSubSkillEns;
const boxSortKey = box.boxSortKey;
const addName = box.addName;
const isComposing = box.isComposing;
const addLabel = box.addLabel;
const addLevel = box.addLevel;
const addExpRemaining = box.addExpRemaining;
const addNature = box.addNature;
const addSpecialty = box.addSpecialty;
const addExpType = box.addExpType;
const addIngredientType = box.addIngredientType;
const addSubLv10 = box.addSubLv10;
const addSubLv25 = box.addSubLv25;
const addSubLv50 = box.addSubLv50;
const addSubLv70 = box.addSubLv70;
const addSubLv80 = box.addSubLv80;
const relinkName = box.relinkName;
const relinkOpen = box.relinkOpen;
const selectedNature = box.selectedNature;
import LevelPicker from "./LevelPicker.vue";
import { vKeypad } from "../composables/useNumericKeypad";
import { trackPress, type Press } from "../utils/trackPress";
const candyStore = useCandyStore();
const addSpeciesCandy = ref<string>("");
const addToCalcChecked = ref(true);
const boxAddMounted = ref(false);
const boxImportMounted = ref(false);
const boxAdvancedMounted = ref(false);

function mountDisclosureContent(event: Event, mounted: { value: boolean }) {
  const details = event.target as HTMLDetailsElement | null;
  if (details?.open) {
    mounted.value = true;
  }
}

function onBoxAddToggle(event: Event) {
  mountDisclosureContent(event, boxAddMounted);
}

function onBoxImportToggle(event: Event) {
  mountDisclosureContent(event, boxImportMounted);
}

function onBoxAdvancedToggle(event: Event) {
  mountDisclosureContent(event, boxAdvancedMounted);
}

// Pre-fill species candy stock when a Pokémon is identified
watch(addLookup, (lu) => {
  if (lu) {
    const current = candyStore.getSpeciesCandyFor(lu.pokedexId);
    addSpeciesCandy.value = current > 0 ? String(current) : "";
  } else {
    addSpeciesCandy.value = "";
  }
});

/* ===== Button flash feedback helper ===== */
const importBtnFlash = ref(false);
const importBtnLabel = ref("");
const calcBtnFlash = ref(false);
const calcBtnLabel = ref("");

function flashBtn(flashRef: { value: boolean }, labelRef: { value: string }, msg: string, ms = 1500) {
  flashRef.value = true;
  labelRef.value = msg;
  setTimeout(() => { flashRef.value = false; labelRef.value = ""; }, ms);
}

// hover class control (replaces CSS :hover to avoid iOS sticky hover)
// On touch devices, iOS fires synthetic mouseenter after touchstart.
// We suppress mouse hover entirely once a touch is detected.
const hoveredTileId = ref<string | null>(null);
const pressingTileId = ref<string | null>(null);
let isTouchDevice = false;
const TILE_LONG_PRESS_MS = 300;
const TILE_LONG_PRESS_MOVE_TOLERANCE = 12;
let tilePressTimer: ReturnType<typeof setTimeout> | null = null;
/** 押している間の追跡（入力のまとめは trackPress.ts）。 */
let tilePress: Press | null = null;
let tileLongPressTriggered = false;
let suppressTileClick = false;
let suppressTileClickTimer: ReturnType<typeof setTimeout> | null = null;

function shouldShowTilePressFeedback(boxId: string): boolean {
  return pressingTileId.value === boxId && !calcLinkedBoxIds.value.has(boxId);
}

function clearTilePressTimer(): void {
  if (tilePressTimer) clearTimeout(tilePressTimer);
  tilePressTimer = null;
  pressingTileId.value = null;
}

function scheduleTileClickSuppressionClear(delay = 0): void {
  if (suppressTileClickTimer) clearTimeout(suppressTileClickTimer);
  suppressTileClickTimer = setTimeout(() => {
    suppressTileClick = false;
    tileLongPressTriggered = false;
    suppressTileClickTimer = null;
  }, delay);
}

/** タイルの長押しで計算機へ追加・削除する。押している間に指やマウスが動いたら（スクロール）やめる。 */
function onTilePress(event: Event, boxId: string): void {
  if (event.type === "touchstart") {
    // iOS はタッチの後に mouseenter を出すので、タッチを見たら hover を出さない
    isTouchDevice = true;
    hoveredTileId.value = null;
  }
  const press = trackPress(event, {
    move: (point) => {
      if (tilePressTimer && tilePress && Math.hypot(point.x - tilePress.x, point.y - tilePress.y) > TILE_LONG_PRESS_MOVE_TOLERANCE) {
        cancelTilePress();
      }
    },
    end: endTilePress,
  });
  if (!press) return;
  cancelTilePress();
  tilePress = press;
  tileLongPressTriggered = false;
  pressingTileId.value = boxId;
  tilePressTimer = setTimeout(() => {
    tilePressTimer = null;
    tileLongPressTriggered = true;
    suppressTileClick = true;
    pressingTileId.value = null;
    emit("toggle-calc", boxId);
    // 離したときの通知が来ない異常系でも抑止状態を残さない。
    scheduleTileClickSuppressionClear(1500);
  }, TILE_LONG_PRESS_MS);
}

function cancelTilePress(): void {
  clearTilePressTimer();
  tilePress?.stop();
  tilePress = null;
}

function endTilePress(): void {
  const touch = tilePress?.touch ?? false;
  clearTilePressTimer();
  tilePress = null;
  // iOSは指を離した後にclickを遅延合成するため、タッチだけ抑止を長めに保つ。
  if (tileLongPressTriggered) scheduleTileClickSuppressionClear(touch ? 500 : 0);
}

function consumeLongPressClick(event: MouseEvent): boolean {
  if (!suppressTileClick || !tileLongPressTriggered) return false;
  event.preventDefault();
  event.stopPropagation();
  suppressTileClick = false;
  tileLongPressTriggered = false;
  if (suppressTileClickTimer) clearTimeout(suppressTileClickTimer);
  suppressTileClickTimer = null;
  return true;
}

function onTileSelectClick(event: MouseEvent, id: string): void {
  if (consumeLongPressClick(event)) return;
  box.onSelectBox(id);
}

function onTileFavoriteClick(event: MouseEvent, id: string): void {
  if (consumeLongPressClick(event)) return;
  box.toggleFavoriteById(id);
}

function onTileMouseEnter(id: string) {
  if (!isTouchDevice) hoveredTileId.value = id;
}
function onTileMouseLeave() {
  if (!isTouchDevice) hoveredTileId.value = null;
}
onBeforeUnmount(() => {
  cancelTilePress();
  if (suppressTileClickTimer) clearTimeout(suppressTileClickTimer);
});

// .boxList の DOM 要素を composable の ResizeObserver に渡す
const boxListRef = ref<HTMLElement | null>(null);
watch(boxListRef, (el) => { box.boxListEl.value = el; }, { immediate: true });

function onApplyToCalcWithFlash() {
  const boxId = selectedBox.value?.id;
  if (!boxId) return;
  // 未追加なら計算機へ追加し、追加済みなら外す。フラッシュには押した結果を出す
  const removing = calcLinkedBoxIds.value.has(boxId);
  emit("apply-to-calc", boxId);
  flashBtn(calcBtnFlash, calcBtnLabel, `✓ ${t(removing ? "status.removedFromCalc" : "status.addedToCalc")}`, 1500);
}

function onDeleteSelectedRequest(trigger: EventTarget | null): void {
  if (selectedLinkedCalcRowCount.value > 0) {
    deleteConfirmRef.value?.open(trigger);
    return;
  }
  box.onDeleteSelected();
}

// 個体の削除を先に行う（履歴は個体と計算機の行を組で記録するので、行を消す前の状態が1件目に入る）。
// 続けて全スロットの連動行を消すと、削除の Undo で個体と行が一緒に戻る。
function onDeleteSelectedWithCalc(): void {
  const boxId = selectedBox.value?.id;
  if (!boxId) return;
  box.onDeleteSelected();
  calc.removeRowsByBoxIds([boxId]);
}

function onClearBoxWithCalc(): void {
  if (!boxEntries.value.length) return;
  const boxIds = boxEntries.value.map((entry) => entry.id);
  box.onClearBox();
  calc.removeRowsByBoxIds(boxIds);
}

function onImportWithFlash() {
  const added = box.onImport({ markFavorite: importFavorite.value });
  if (added > 0) {
    flashBtn(importBtnFlash, importBtnLabel, `✓ ${added}${t("box.import.addedUnit")}`, 1500);
  }
}

function onCreateToBox() {
  // 作成すると名前欄が書き換わって種族の判定が変わりうるので、在庫の入力値は作成前に確定させておく
  const lookup = addLookup.value;
  const rawCandy = String(addSpeciesCandy.value).trim();
  const mode = addToCalcChecked.value ? "toCalc" : "toBox";
  // 計算機への追加（親が "apply-to-calc" で行う）まで含めて履歴1件にする。
  // 断られた（名前が空・上限など）ときは、在庫・計算機・フォームを何も変えない
  const createdId = box.recordAddAsOne(() => {
    const id = box.onCreateManual({ mode, tagIds: boxAddSelectedTagIds.value });
    if (id === null) return null;

    // Save species candy stock if a value was entered and species is known
    if (lookup) {
      const parsedCandy = rawCandy === "" ? undefined : Math.max(0, Math.floor(Number(rawCandy) || 0));
      if (parsedCandy !== undefined) {
        calc.updateSpeciesCandy(lookup.pokedexId, parsedCandy);
      }
    }

    if (addToCalcChecked.value) emit("apply-to-calc", id);
    return id;
  });
  if (createdId === null) return;

  // Reset candy input for next add
  addSpeciesCandy.value = "";
  boxAddSelectedTagIds.value = [];
  boxAddNewTagName.value = "";
  boxAddTagError.value = "";
}

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const importFavorite = ref(false);

function onFileSelect(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    const text = reader.result;
    if (typeof text === "string" && text.length) {
      importText.value = text;
      importStatus.value = t("status.fileLoaded", { name: file.name });
    } else {
      importStatus.value = t("status.fileEmpty");
    }
  };
  reader.onerror = () => {
    importStatus.value = t("status.fileReadError");
  };
  reader.readAsText(file, "UTF-8");
  // 同じファイルを再選択できるようにリセット
  input.value = "";
}

function onPasteEvent(ev: ClipboardEvent) {
  const text = ev.clipboardData?.getData("text/plain");
  if (typeof text === "string" && text.length) {
    ev.preventDefault();
    importText.value = text;
    importStatus.value = t("status.pasted");
  }
}

async function onPasteImport() {
  try {
    if (navigator.clipboard?.readText) {
      const t0 = await navigator.clipboard.readText();
      if (typeof t0 === "string" && t0.length) {
        importText.value = t0;
        importStatus.value = t("status.pasted");
        return;
      }
    }
    importStatus.value = t("status.pasteNotAvailable");
  } catch {
    importStatus.value = t("status.pasteNotAvailable");
  }
}

/* ===== Hint tooltip ===== */
type BoxHintContent =
  | { kind: "text"; text: string }
  | { kind: "sleepDaily" };

const hintState = ref<{ visible: boolean; content: BoxHintContent; left: number; top: number }>({
  visible: false, content: { kind: "text", text: "" }, left: 0, top: 0,
});
const hintPopoverRef = ref<HTMLElement | null>(null);

/**
 * 計算機のヒントと同じく、開いた後に大きさを測って対象の近くへ置く（anchoredPlacement.ts）。
 * 位置はページ座標なので、ページがスクロールしても対象に付いて動く（.hintPopover--anchored）。
 */
async function showHint(ev: MouseEvent, content: BoxHintContent | string) {
  const anchor = (ev.currentTarget ?? ev.target) as Element;
  hintState.value = {
    visible: true,
    content: typeof content === "string" ? { kind: "text", text: content } : content,
    left: 0,
    top: 0,
  };
  await nextTick();
  if (hintPopoverRef.value) Object.assign(hintState.value, placeNearAnchor(anchor, hintPopoverRef.value));
}

function closeHint() {
  hintState.value.visible = false;
}

// スクロールしようとしたらヒントを閉じる（計算機・設定のヒントと同じ。useDismissOnScroll.ts）
useDismissOnScroll(() => hintState.value.visible, closeHint);

function openSettingsFromHint() {
  emit("open-settings");
  closeHint();
}

</script>
