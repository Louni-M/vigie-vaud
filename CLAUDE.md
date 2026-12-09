## Domain docs

The product, the code and the docs are in French. Write every new doc in French, and follow the format of the file you add to.

Issues live in GitHub Issues, managed with the `gh` CLI.

- `GLOSSARY.md`: the domain vocabulary, under `## Langage`. Read it before working in an area. When a plan, issue, commit or test names a domain concept, use the glossary's term, never a synonym listed under `_À éviter_`. A concept missing from it gets an entry rather than a new word.
- `docs/adr/`: the decisions, numbered `NNNN-titre.md`. Read the ADRs that touch the area before planning or changing it. When a change contradicts one, say so explicitly and why it is worth reopening; never override it silently.
- `docs/sources.md`: the inventory of data sources (used, rejected, not found) with their access path. Read it before adding, changing or debugging a source; update it when a source changes.
- `docs/recherche/`: research notes, one per question, each tied to the issue that asked it.
- `docs/solutions/`: documented solutions to past problems (bugs, best practices, workflow patterns), organized by category with YAML frontmatter (`module`, `tags`, `problem_type`). Read them when implementing or debugging in a documented area.
- `docs/feuille-de-route.md` (temporary): milestones J0–J7, phase 2, backlog and the owner's actions, until they move to GitHub milestones and issues.

## Code standards

- `CODING_STANDARDS.md`: the rules code in this repo follows, each with the commits it came from. Read it before writing or reviewing code; update it when a change establishes or retires a rule.
- `REVIEW.md`: how code review behaves here (it includes `CODING_STANDARDS.md`). Read it before reviewing a change; update it when the team settles what a severity means or what not to flag.
