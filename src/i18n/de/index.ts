import type { EnglishCatalog } from '../en/index.ts'
import type { Translation } from '../types.ts'
import { adviceRatingDe } from './adviceRating.ts'
import { brewAdviceDe } from './brewAdvice.ts'
import { brewDe } from './brew.ts'
import { builderDe } from './builder.ts'
import { commonDe } from './common.ts'
import { insightsDe } from './insights.ts'
import { kaffeeKachelDe } from './kaffeeKachel.ts'
import { libraryDe } from './library.ts'
import { liveTdsNoticeDe } from './liveTdsNotice.ts'
import { newCoffeeDe } from './newCoffee.ts'
import { settingsDe } from './settings.ts'
import { shellDe } from './shell.ts'

export const areas = { common: commonDe, shell: shellDe, brew: brewDe, insights: insightsDe, library: libraryDe, builder: builderDe, settings: settingsDe, newCoffee: newCoffeeDe, liveTdsNotice: liveTdsNoticeDe, brewAdvice: brewAdviceDe, adviceRating: adviceRatingDe, kaffeeKachel: kaffeeKachelDe } as const

export const de: Translation<EnglishCatalog> = { ...commonDe, ...shellDe, ...brewDe, ...insightsDe, ...libraryDe, ...builderDe, ...settingsDe, ...newCoffeeDe, ...liveTdsNoticeDe, ...brewAdviceDe, ...adviceRatingDe, ...kaffeeKachelDe }
