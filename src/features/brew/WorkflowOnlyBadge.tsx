import { isWorkflowOnlyProfileId } from '../../api/decaid/workflowProfileFallback.ts'
import { t } from '../../i18n/index.ts'

export function WorkflowOnlyBadge({ profileId }: { profileId: string }) {
  if (!isWorkflowOnlyProfileId(profileId)) return null
  return <small style={{ display: 'block', fontSize: '0.36em', fontWeight: 500, lineHeight: 1.3, opacity: 0.72 }}>{t('brew.profile.workflowOnly')}</small>
}
