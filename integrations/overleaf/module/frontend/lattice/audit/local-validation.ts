// SPDX-License-Identifier: Apache-2.0
// TypeScript port of the supported-type/required-field and local rules from pinned Lattice scan.rs.
// See upstream.json for provenance, adaptations and uncovered rules.
import {authorNames,plainBibtex} from './author-names'
import type { BibliographyField } from "../../bibliography-fields"
export type Finding = { code: string; message: string }
const SUPPORTED_TYPES = new Set(["article","book","booklet","conference","inbook","incollection","inproceedings","manual","mastersthesis","misc","phdthesis","proceedings","techreport","unpublished","collection","electronic","mvbook","mvcollection","mvproceedings","online","patent","periodical","reference","report","suppbook","suppcollection","suppperiodical","thesis","www","artwork","audio","bibnote","commentary","customa","customb","customc","customd","custome","customf","dataset","entryset","image","jurisdiction","legal","legislation","letter","movie","music","performance","review","set","software","standard","video","xdata"])
const REQUIRED_FIELDS: [string[], string[]][] = [
  [
    [
      "article"
    ],
    [
      "author",
      "title",
      "journal",
      "year or date"
    ]
  ],
  [
    [
      "book",
      "mvbook",
      "reference",
      "suppbook"
    ],
    [
      "author or editor",
      "title",
      "publisher",
      "year or date"
    ]
  ],
  [
    [
      "inproceedings",
      "conference"
    ],
    [
      "author",
      "title",
      "booktitle",
      "year or date"
    ]
  ],
  [
    [
      "incollection",
      "suppcollection"
    ],
    [
      "author",
      "title",
      "booktitle",
      "publisher",
      "year or date"
    ]
  ],
  [
    [
      "inbook"
    ],
    [
      "author or editor",
      "title",
      "chapter or pages",
      "publisher",
      "year or date"
    ]
  ],
  [
    [
      "mastersthesis",
      "phdthesis"
    ],
    [
      "author",
      "title",
      "school",
      "year or date"
    ]
  ],
  [
    [
      "thesis",
      "techreport",
      "report"
    ],
    [
      "author",
      "title",
      "institution",
      "year or date"
    ]
  ],
  [
    [
      "proceedings",
      "collection",
      "mvcollection",
      "mvproceedings"
    ],
    [
      "title",
      "year or date"
    ]
  ],
  [
    [
      "unpublished"
    ],
    [
      "author",
      "title",
      "note"
    ]
  ],
  [
    [
      "online",
      "electronic",
      "www"
    ],
    [
      "author or editor",
      "title",
      "url",
      "year or date"
    ]
  ],
  [
    [
      "booklet",
      "manual",
      "periodical",
      "suppperiodical"
    ],
    [
      "title"
    ]
  ],
  [
    [
      "patent"
    ],
    [
      "author or editor",
      "title",
      "number",
      "year or date"
    ]
  ]
]
export function localValidation(kind: string, values: Map<string, BibliographyField>, partial: boolean): Finding[] {
  const issues: Finding[] = []
  const add = (code: string, message: string) => { if (issues.length < 20) issues.push({ code, message: message.slice(0, 400) }) }
  if (!SUPPORTED_TYPES.has(kind)) add('unknown-entry-type', `Unknown bibliography entry type: ${kind}.`)
  for (const [name, field] of values) if (field.literal && !field.value.trim()) add('empty-field', `Empty ${name} field.`)
  const authors=values.get('author')
  if(authors?.literal && !/\\/.test(plainBibtex(authors.value))){
    const names=authorNames(authors.value)
    if(new Set(names).size!==names.length)add('repeated-authors', "Repeated author names; verify against the publication's author list before removing duplicates.")
  }
  if (partial) add('unparsed-fields', 'Some fields could not be parsed. Required-field and venue checks are incomplete.')
  const present = (name: string) => Boolean(values.get(name)?.value.trim())
  // Any nonempty inheritance source may supply otherwise absent required/venue fields.
  const inherits = ['crossref', 'xref', 'xdata'].some(present)
  if (!partial && !inherits) {
    const required = REQUIRED_FIELDS.find(([types]) => types.includes(kind))?.[1] || []
    for (const requirement of required) {
      if (!requirement.split(' or ').some(present) && !(requirement === 'journal' && present('journaltitle'))) add('missing-field', `Missing ${requirement} field for ${kind} entry.`)
    }
    if (kind === 'article' && !values.has('journal') && !values.has('journaltitle') && values.has('booktitle')) add('article-uses-booktitle', 'Article entry uses booktitle instead of journal.')
    if (['inproceedings', 'conference'].includes(kind) && !values.has('booktitle') && (values.has('journal') || values.has('journaltitle'))) add('proceedings-uses-journal', `${kind === 'conference' ? 'Conference' : 'Inproceedings'} entry uses journal instead of booktitle.`)
  }
  const year = values.get('year')
  if (year?.literal && year.value.trim() && !/\\/.test(year.value) && !/^\d{4}$/.test(year.value.trim())) add('invalid-year', 'Invalid literal year; expected four digits.')
  return issues
}
