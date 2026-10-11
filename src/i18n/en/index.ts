import { adviceRatingEn } from './adviceRating.ts'
import { brewAdviceEn } from './brewAdvice.ts'
import { brewEn } from './brew.ts'
import { builderEn } from './builder.ts'
import { commonEn } from './common.ts'
import { insightsEn } from './insights.ts'
import { kaffeeKachelEn } from './kaffeeKachel.ts'
import { libraryEn } from './library.ts'
import { liveTdsNoticeEn } from './liveTdsNotice.ts'
import { newCoffeeEn } from './newCoffee.ts'
import { settingsEn } from './settings.ts'
import { shellEn } from './shell.ts'

/** English source catalog: the released Bestpresso wording, verbatim. Keys are grouped by feature area. */
export const areas = { common: commonEn, shell: shellEn, brew: brewEn, insights: insightsEn, library: libraryEn, builder: builderEn, settings: settingsEn, newCoffee: newCoffeeEn, liveTdsNotice: liveTdsNoticeEn, brewAdvice: brewAdviceEn, adviceRating: adviceRatingEn, kaffeeKachel: kaffeeKachelEn } as const

export const en = { ...commonEn, ...shellEn, ...brewEn, ...insightsEn, ...libraryEn, ...builderEn, ...settingsEn, ...newCoffeeEn, ...liveTdsNoticeEn, ...brewAdviceEn, ...adviceRatingEn, ...kaffeeKachelEn } as const

export type EnglishCatalog = typeof en
