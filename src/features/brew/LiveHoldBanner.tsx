import { t } from '../../i18n/index.ts'

export type LiveHoldNotice = 'water' | 'connection' | 'scale' | 'sleeping'

interface LiveHoldBannerProps {
  notices: LiveHoldNotice[]
}

const noticeText = (notice: LiveHoldNotice) => {
  if (notice === 'water') return t('brew.liveHold.water')
  if (notice === 'connection') return t('brew.liveHold.connection')
  if (notice === 'scale') return t('brew.liveHold.scale')
  return t('brew.liveHold.sleeping')
}

/** Notices are supplied in safety priority: water, machine connection, scale, then sleep. */
export function LiveHoldBanner({ notices }: LiveHoldBannerProps) {
  if (notices.length === 0) return null
  return <aside className="live-hold-banner" role="status" aria-live="polite" aria-label={t('brew.liveHold.ariaLabel')}>
    <ul>{notices.map((notice) => <li className={`live-hold-banner__item live-hold-banner__item--${notice}`} key={notice}>{noticeText(notice)}</li>)}</ul>
  </aside>
}
