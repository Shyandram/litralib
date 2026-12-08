# Writer venue kits

Each folder here is one template writers can start a project from. A folder holds the venue's files as published, plus
`template.json` (name, main document, compiler and the license check). `template.json` is never copied into a project.

A kit is bundled only when its own files state terms that allow redistribution. Kits with no stated terms are not
bundled: an Admin who has the right to use one can upload its zip in Settings, Writer templates.

License check of 2026-11-10:

| Kit | Official source | Terms found | Decision |
| --- | --- | --- | --- |
| IEEEtran 1.8b | https://ctan.org/pkg/ieeetran | LPPL 1.3, stated in README, the class and each sample | Bundled |
| elsarticle 3.5 | https://ctan.org/pkg/elsarticle | LPPL 1.3 or later, stated in README and manifest.txt | Bundled |
| llncs 2.26 | https://ctan.org/pkg/llncs | CC BY 4.0 or later, stated in README.md (splncs04.bst: LPPL) | Bundled |
| acmart | https://ctan.org/pkg/acmart | LPPL 1.3, stated in README | Admin upload only |
| CVPR author kit | https://github.com/cvpr-org/author-kit | No license in the repository | Admin upload only |
| NeurIPS style files | https://media.neurips.cc/Conferences/NeurIPS2025/Styles.zip | No license stated in the style or sample | Admin upload only |
| ICLR template | https://github.com/ICLR/Master-Template | No license in the repository | Admin upload only |
| ICML style files | https://media.icml.cc/Conferences/ICML2026/Styles/icml2026.zip | Only the .bst states terms (LPPL); the style and sample state none | Admin upload only |

Notes:

- `kit-ieeetran` is the complete CTAN folder, unchanged.
- `kit-elsarticle` is the complete CTAN folder, unchanged, plus `elsarticle.cls`, unpacked from the folder's own
  `elsarticle.dtx` with `tex elsarticle.ins` (the LPPL allows distributing this alongside the unchanged package).
- `kit-llncs` is the complete CTAN folder, unchanged, plus `main.tex`, a short starter written for LitraLib, because
  the package has no sample paper.
- acmart may be bundled later: its terms allow it, but the official archive holds only sources to unpack, and its
  unpacked samples expect their figures in the same folder as the class, so a faithful kit needs a layout decision.
- To add a kit: read its license, copy its files unchanged into `kit-<name>/`, add `template.json` with the license
  name, the file that states it, an https source and the date checked, and add a row above.
