# Venue catalog editions

An Admin can import a JSON file in **Settings → Venue ratings**. Each file contains one dated edition. Edition names are immutable once imported so prior results can retain their provenance. A backup includes the imported editions.

The bundled CCF seventh edition contains 681 rows across ten domains. The normalized MIT-licensed transcription was checked against the formal PDF by domain, type, rank, sequence, abbreviation and full name. Two independently hosted PDF copies had SHA-256 `271b630b576bf8a4f802e767f5694caded93680e22b3a19bef7902591c45c1d3`. [CCF official catalog](https://www.ccf.org.cn/Academic_Evaluation/By_category/) · [Lishui University copy](https://kyc.lsu.edu.cn/2026/0518/c1772a367789/page.htm) · [Second PDF copy](https://scdm-shu.github.io/ccf/2026-CCF-Ranking.pdf) · [Transcription project](https://github.com/haozhou-wong/ccf-recommended-list-2026-markdown) · [License](ccf-data-license.txt)

The bundled NYCU CS 115年 (2026) edition follows the final consolidated table and retains each department’s classification. The combined ICCV/ECCV, SIGGRAPH/SIGGRAPH Asia and NOMS/IM rows each map to their two conferences. [NYCU official list](https://ord.nycu.edu.tw/ord/ch/app/data/doc?detailNo=1211580162366246912&module=nycu0039&type=s)

Use the official CCF seventh edition, the Clarivate Master Journal List, or authorized Journal Citation Reports data when adding the other editions. [CCF official catalog](https://www.ccf.org.cn/Academic_Evaluation/By_category/) · [Clarivate Master Journal List](https://mjl.clarivate.com/) · [Journal Citation Reports](https://jcr.clarivate.com/)

```json
{
  "catalog": "jcr",
  "edition": "Test fixture for 2024",
  "checkedAt": "2026-12-06",
  "coveredYear": 2024,
  "sourceUrl": "https://jcr.clarivate.com/",
  "entries": [
    {
      "kind": "journal",
      "title": "Example Journal",
      "issns": ["1558-2191"],
      "rank": "Q2",
      "category": "Example subject",
      "position": 34,
      "total": 100
    }
  ]
}
```

| Catalog | Venue type | Rank values | Match |
| --- | --- | --- | --- |
| `ccf` | journal or conference | `A`, `B`, `C` | ISSN or exact venue name and approved aliases |
| `nycu` | conference | `top`, `important` | Exact venue name and approved aliases |
| `scie` | journal | `indexed`, `not-indexed` | ISSN/eISSN |
| `jcr` | journal | `Q1` through `Q4` | ISSN/eISSN and subject category |

Use `aliases` for confirmed alternate venue names. When a journal belongs to several JCR categories, add a row per category. Use `coveredYear` only when the source supports that publication year. The interface shows the selected edition and verification date. Unmatched journals and venues display an unverified status, and conference rankings carry a track verification status.
