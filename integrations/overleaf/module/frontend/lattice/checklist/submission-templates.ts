// SPDX-License-Identifier: Apache-2.0
// Extracted from pinned Lattice app-settings.ts; see templates-upstream.json.
type SubmissionTemplate = {name: string; items: {title: string; file?: string; source?: string}[]};
const SUBMISSION_TEMPLATES_KEY = "lattice.submission-templates.v1";
function safely<T>(action: () => T, fallback: T): T { try { return action(); } catch { return fallback; } }
const optionalText = (value: unknown) => typeof value === "string" && value ? value : undefined;

export function loadSubmissionTemplates(readSetting: () => string | null): SubmissionTemplate[] {
  return safely(() => {
    const value = JSON.parse(readSetting() ?? "[]") as unknown;
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry: unknown) => {
      const template = entry as Partial<Record<keyof SubmissionTemplate, unknown>> | null;
      if (typeof template?.name !== "string" || !Array.isArray(template.items)) return [];
      const items = template.items.flatMap((line: unknown) => {
        const item = line as Record<string, unknown> | null;
        return typeof item?.title === "string" && item.title
          ? [{ title: item.title, file: optionalText(item.file), source: optionalText(item.source) }]
          : [];
      });
      return [{ name: template.name, items }];
    });
  }, []);
}

export const saveSubmissionTemplates = (templates: SubmissionTemplate[], persistSetting: (key: string, value: string) => unknown) =>
  persistSetting(SUBMISSION_TEMPLATES_KEY, JSON.stringify(templates));

