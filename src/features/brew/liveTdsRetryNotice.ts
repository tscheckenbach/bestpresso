import { t } from '../../i18n/index.ts'
import { LIVE_TDS_ERROR_IDS } from './liveTds.ts'
import type { LiveTdsRetryInfo } from './liveTdsRetry.ts'

/** Reconnect wording is reserved for a detected disconnect; all other retries name the real code. */
export const liveTdsRetryNotice = (retry: LiveTdsRetryInfo) => retry.reason === 'disconnected'
  ? t('brew.liveTds.reconnecting', { attempt: String(retry.attempt), attempts: String(retry.attempts) })
  : t('liveTdsNotice.repeating', { code: LIVE_TDS_ERROR_IDS[retry.code], attempt: String(retry.attempt), attempts: String(retry.attempts) })

