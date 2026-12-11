import type { RunActivityRow } from "@lares/contracts";
import type { ActivityListFilters } from "@lares/core/activity-filters";
import {
  filterActivityRuns as filterRuns,
  runMatchesActivityFilters as matchesFilters,
} from "@lares/core/activity-filters";
import { activityPreview } from "@lares/i18n/activity";

export type { ActivityListFilters, ActivityStatusFilter } from "@lares/core/activity-filters";
export {
  activityFiltersActive,
  clearActivityFilterField,
  emptyActivityFilters,
} from "@lares/core/activity-filters";

export function runMatchesActivityFilters(run: RunActivityRow, filters: ActivityListFilters) {
  return matchesFilters(run, filters, activityPreview);
}

export function filterActivityRuns(runs: RunActivityRow[], filters: ActivityListFilters) {
  return filterRuns(runs, filters, activityPreview);
}
