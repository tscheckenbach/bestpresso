import { getDecaidEndpoints } from '../../api/decaid/config.ts'
import type { DecaidProfile, DecaidWorkflow, DecaidWorkflowContext, DecaidWorkflowPatch } from '../../api/decaid/types.ts'

const STORE_NAMESPACE = 'streamline-app'
export const CLEANING_RESTORE_STORE_KEY = 'bestpresso-cleaning-restore'

type RestoreFetch = (input: string, init?: RequestInit) => Promise<Response>

interface CleaningRestoreStoreDependencies {
  fetch: RestoreFetch
  now: () => Date
  apiBase: string
  warn?: (message: string, error: unknown) => void
}

export interface StoredCleaningRestore {
  profile: DecaidProfile
  context?: DecaidWorkflowContext
  savedAt: string
}

type CleaningRestorePatch = DecaidWorkflowPatch & { profile: DecaidProfile }

interface CleaningRestoreOperations {
  getWorkflow: () => Promise<DecaidWorkflow>
  updateWorkflow: (patch: DecaidWorkflowPatch) => Promise<DecaidWorkflow>
  setMachineProfile: (profile: DecaidProfile) => Promise<unknown>
  onRestoreReady?: (patch: DecaidWorkflowPatch) => void
  onRestored: (workflow: DecaidWorkflow) => void
}

export type CleaningRestoreDecision =
  | { action: 'none' }
  | { action: 'restore'; patch: CleaningRestorePatch }

const isObject = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
)

function storedCleaningRestore(value: unknown): StoredCleaningRestore | null {
  if (!isObject(value) || !isObject(value.profile)) return null
  if (typeof value.profile.title !== 'string' || value.profile.title.trim() === '') return null
  if (value.context !== undefined && !isObject(value.context)) return null
  if (typeof value.savedAt !== 'string' || !Number.isFinite(Date.parse(value.savedAt))) return null
  return {
    profile: value.profile as DecaidProfile,
    ...(value.context === undefined ? {} : { context: value.context as DecaidWorkflowContext }),
    savedAt: value.savedAt,
  }
}

export function cleaningRestoreDecision(workflow: DecaidWorkflow, stored: unknown): CleaningRestoreDecision {
  const restore = storedCleaningRestore(stored)
  if (workflow.profile?.beverage_type?.trim().toLowerCase() !== 'cleaning' || !restore) return { action: 'none' }
  return {
    action: 'restore',
    patch: {
      profile: restore.profile,
      ...(restore.context === undefined ? {} : { context: restore.context }),
    },
  }
}

export function createCleaningRestoreStore(dependencies: CleaningRestoreStoreDependencies) {
  let warned = false
  let pendingSave: Promise<void> | null = null

  const warnOnce = (error: unknown) => {
    if (warned) return
    warned = true
    dependencies.warn?.('Bestpresso cleaning profile restore is unavailable.', error)
  }

  const storeUrl = `${dependencies.apiBase}/store/${STORE_NAMESPACE}/${encodeURIComponent(CLEANING_RESTORE_STORE_KEY)}`

  const saveCleaningRestore = (patch: DecaidWorkflowPatch): Promise<void> => {
    const profile = patch.profile
    if (!profile?.title?.trim()) return Promise.resolve()
    const request = (async () => {
      try {
        const response = await dependencies.fetch(storeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile,
            ...(patch.context === undefined ? {} : { context: patch.context }),
            savedAt: dependencies.now().toISOString(),
          }),
        })
        if (!response.ok) throw new Error(`Decaid store write returned ${response.status}`)
      } catch (error) {
        warnOnce(error)
      }
    })()
    pendingSave = request
    void request.finally(() => { if (pendingSave === request) pendingSave = null })
    return request
  }

  const loadCleaningRestore = async (): Promise<StoredCleaningRestore | null> => {
    try {
      const response = await dependencies.fetch(storeUrl)
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`Decaid store read returned ${response.status}`)
      const value = await response.json() as unknown
      if (value === null) return null
      const stored = storedCleaningRestore(value)
      if (!stored) warnOnce(new Error('Decaid store returned an invalid cleaning restore value'))
      return stored
    } catch (error) {
      warnOnce(error)
      return null
    }
  }

  const clearCleaningRestore = async (): Promise<void> => {
    try {
      await pendingSave
      const response = await dependencies.fetch(storeUrl, { method: 'DELETE' })
      if (!response.ok && response.status !== 404) throw new Error(`Decaid store delete returned ${response.status}`)
    } catch (error) {
      warnOnce(error)
    }
  }

  const bootCleaningRestore = async (operations: CleaningRestoreOperations): Promise<void> => {
    try {
      const [workflow, stored] = await Promise.all([operations.getWorkflow(), loadCleaningRestore()])
      const decision = cleaningRestoreDecision(workflow, stored)
      if (decision.action === 'none') return
      operations.onRestoreReady?.(decision.patch)
      await operations.setMachineProfile(decision.patch.profile)
      const restoredWorkflow = await operations.updateWorkflow(decision.patch)
      await clearCleaningRestore()
      operations.onRestored(restoredWorkflow)
    } catch (error) {
      warnOnce(error)
    }
  }

  return { saveCleaningRestore, loadCleaningRestore, clearCleaningRestore, bootCleaningRestore }
}

let browserStore: ReturnType<typeof createCleaningRestoreStore> | null = null

function getBrowserStore() {
  browserStore ??= createCleaningRestoreStore({
    fetch: (input, init) => fetch(input, init),
    now: () => new Date(),
    apiBase: getDecaidEndpoints().apiBase,
    warn: (message, error) => console.warn(message, error),
  })
  return browserStore
}

export const saveCleaningRestore = (patch: DecaidWorkflowPatch) => getBrowserStore().saveCleaningRestore(patch)
export const loadCleaningRestore = () => getBrowserStore().loadCleaningRestore()
export const clearCleaningRestore = () => getBrowserStore().clearCleaningRestore()
export const bootCleaningRestore = (operations: CleaningRestoreOperations) => getBrowserStore().bootCleaningRestore(operations)
