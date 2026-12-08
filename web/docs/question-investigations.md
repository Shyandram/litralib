# Research questions and the comparison workbench

The primary research interface is the [Research canvas](research-map.md). It supports starting from questions, claims, experiments or ideas, reviewing search results in a separate Candidates panel and keeping selected evidence in a saved map.

The earlier question/comparison workbench remains under **Paper connections → Options → Advanced investigation**. Both interfaces use account-owned saved workspaces and preserve custom canvas data. Independent-reader research uses a separate private key scope.

## Choose the interface

| Task | Starting point |
| --- | --- |
| Arrange a developing argument or experimental plan | Research canvas |
| Review many search results without drawing them | Canvas → Find related evidence → Candidates |
| Compare the same evidence dimension across papers | Advanced investigation → comparison |
| Read original PDF passages and create personal highlights | In-app reader, or the independent reader for local files |
| Request structural critique of a saved map | Canvas → Pi review |

## Advanced investigation flow

1. Enter a question and choose **Find relevant papers**. Follow **Find papers → Saved evidence → My answer**. Subquestions and manual paper selection are optional.
2. Phones start with paper cards. **Read evidence** opens a passage reading sheet; **Save passage** captures the selected source. Papers/Graph switches discovery views in this secondary interface.
3. Compare up to 12 papers along abstract, problem, method, contribution, results, limitations, takeaways or eligible original-paper highlights. Retrieval spans the permitted library rather than the discovery graph's drawing cap.
4. Review saved evidence. New passages start Unresolved; supports/challenges/context are your assessments. Evidence check filters current assessments and changed sources without discarding interpretations.
5. Write a provisional answer with stable evidence citations and next steps. **My questions** contains saved investigations, New and Export; Save is explicit and revision checked.

The advanced retrieval graph is a discovery view. The primary canvas has a different rule: transient candidates remain in its separate panel and only kept passages enter the saved research map. See the [mobile workbench review](research-mobile-ux.md) and [GraphRAG implementation](research-graphrag.md).

## Evidence and privacy

The server derives captured quotes and citation metadata from current permitted records. Client-supplied replacement quotes are ignored. Captures retain source kind, record/version and excerpt identity; original highlights also retain document/page provenance. Editing highlights, replacing insights or changing relevant metadata marks earlier captures outdated while retaining their snapshot. Missing/restricted sources remain explicit and exports recheck current access.

Original quotes, saved AI insights and personal interpretations have different meanings. Source freshness is not a truth score. Missing captured evidence is a gap in this investigation, not proof of a literature gap. Concept similarity is not agreement or contradiction detection.

Workspaces are private to their owner, stored in `settings.json` and included in administrative full metadata backups. Normal settings/paper/graph responses and other users' workspace APIs do not expose them. Visitors cannot open them. Removing an account removes its workspaces. Each account can save 30 workspaces, with up to 12 papers, 12 legacy subquestions and 80 evidence notes per workspace; canvas limits are documented separately.

## Validation and product direction

Workspace tests cover source forgery, ownership, policy changes, stale evidence, highlight privacy, revision conflicts, backup/reload and export. Browser checks cover both interfaces and mobile layouts. See [integration validation](integration-validation.md).

The product goal is a continuous trail from reading through evidence assessment to an answer that can be inspected later. Real research-task studies and larger retrieval/model evaluations remain useful next steps; the implementation does not establish market exclusivity or automatic scientific verification. Prior product references are recorded in [Product direction](../../PRODUCT.md) and the [paper-connections survey](paper-connections-survey.md).
