// One set of aggregate limits for both writes and restores, so accepted state always fits in a restorable backup.
export const SETTINGS_LIMITS = Object.freeze({ accounts: 2_000, pendingApplications: 500, tagSuggestions: 20_000, feedback: 10_000, sharedTags: 10_000, researchWorkspaces: 500 });
