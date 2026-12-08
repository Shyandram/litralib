// SPDX-License-Identifier: Apache-2.0
// Extracted from pinned Lattice app-settings.ts; see templates-upstream.json.

const SUBMISSION_TEMPLATES_KEY = "lattice.submission-templates.v1";
function safely   (action         , fallback   )    { try { return action(); } catch { return fallback; } }
const optionalText = (value         ) => typeof value === "string" && value ? value : undefined;

export function loadSubmissionTemplates(readSetting                     )                       {
  return safely(() => {
    const value = JSON.parse(readSetting() ?? "[]")           ;
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry         ) => {
      const template = entry                                                             ;
      if (typeof template?.name !== "string" || !Array.isArray(template.items)) return [];
      const items = template.items.flatMap((line         ) => {
        const item = line                                  ;
        return typeof item?.title === "string" && item.title
          ? [{ title: item.title, file: optionalText(item.file), source: optionalText(item.source) }]
          : [];
      });
      return [{ name: template.name, items }];
    });
  }, []);
}

export const saveSubmissionTemplates = (templates                      , persistSetting                                         ) =>
  persistSetting(SUBMISSION_TEMPLATES_KEY, JSON.stringify(templates));
