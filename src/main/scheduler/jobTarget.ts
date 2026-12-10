const analysisCheckPrefix = 'replica:task-check:'
export const isAnalysisCheckJob = (id: string) => id.startsWith(analysisCheckPrefix)
export const analysisCheckJobId = (taskId: string) => analysisCheckPrefix + taskId
export const analysisCheckTaskId = (id: string) => id.slice(analysisCheckPrefix.length)
export const CRON_JOB_TARGET_SQL =
  "(id GLOB '" + analysisCheckPrefix + "*' OR (agent_id IS NOT NULL AND task_prompt != ''))"
