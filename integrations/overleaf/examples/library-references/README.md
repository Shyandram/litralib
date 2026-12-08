# References from your library

Writer people who signed in with their LitraLib account can cite papers from their own library without copying BibTeX by hand. Open the **LitraLib** tab in the left rail; the section **References from your library** appears above the research-map tools.

## Try it

1. Create `refs.bib` in a project (the panel asks for a `.bib` file when none exists). Paste:

   ```bibtex
   @inproceedings{resnet,
     title = {Deep Residual Learning for Image Recognition},
     author = {Kaiming He and Xiangyu Zhang and Shaoqing Ren and Jian Sun},
     year = {2016},
     doi = {10.1109/CVPR.2016.90},
     note = {keep}
   }
   ```

2. Search your library for the paper (title, author or DOI) and choose **Use in this project**.
   - When the same DOI or arXiv ID is already in a `.bib` file, the panel offers **Link this entry**. Linking keeps your key (`resnet`) and changes no text.
   - Otherwise it previews a new entry, for example `@misc{author2026fixture, …}`, and **Add to refs.bib** types it into the editor. It is an ordinary edit: collaborators see it live, History records it and **Ctrl+Z** removes it.
   - With several `.bib` files, choose the file first.

3. Cite the key as usual: `\cite{resnet}`.

## When the library record changes

The **Linked in this project** list shows each key's state for you:

| State | Meaning |
| --- | --- |
| Up to date | The entry agrees with the library record you linked. |
| Library changed | The record changed. **Review changes** lists only the changed fields; **Apply to refs.bib** edits the entry in the editor (keeps the key and fields the library does not have, such as `note`). |
| Matches the library | The record changed but the entry already agrees; **Mark up to date**. |
| Entry not found | The key is no longer in a `.bib` file (deleted, renamed or undone). Unlink it or add the paper again. |
| Key used twice / Different paper | Fix the duplicate key, or the entry no longer describes the linked paper. Nothing is changed automatically. |
| Not available to you | The paper is not in your library, or you are not signed in with a library account. Collaborators only see papers their own account can read. |

**Open in LitraLib ↗** opens the paper page in the library; **Show entry** jumps to the entry in the source.

## Limits

- Matching is exact: a link that already exists, the same normalized DOI or the same arXiv ID. Linking an entry without a shared identifier requires the same title.
- Library text is inserted as literal BibTeX; nothing from the library is run as TeX.
- Links belong to the project and are removed with it. Removing a link never removes the entry.
- Token-based research-map access is unchanged and sits under **Research maps and token access**.
