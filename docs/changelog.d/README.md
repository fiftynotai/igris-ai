# Changelog fragments

Write a brief's changelog text here, in its own file. Do not add it to a
changelog directly. Each brief has its own files, so two branches that each
close a different brief do not conflict on the changelog. `/release` moves the
text into the version section and deletes the files.

## Where

| Text for | File |
|---|---|
| `CHANGELOG.md` | `docs/changelog.d/root/<BRIEF_ID>.md` |
| `cli/CHANGELOG.md` | `docs/changelog.d/cli/<BRIEF_ID>.md` |

`TARGETS` maps each subfolder to its changelog. Write one file for each
changelog that needs text. Create the subfolder if it is missing: git drops it
when a release removes its last file.

The folder is outside `files` in `cli/package.json`, so fragments never ship in
the npm package. The collated `cli/CHANGELOG.md` does.

## Format

```markdown
### Fixed

- **What changed, in one line (TD-123).** Why it matters, and how to use it.
```

- The first line is `### <Section>`. The sections are Added, Changed,
  Deprecated, Removed, Fixed, Security and Breaking Changes. A file may hold
  several, each once.
- The first line under a section starts with `- `.
- Name the brief id in the entry.
- Outside a code block, use no `#` or `##` heading and no `---`, `***`, `___`
  or `===` line. Close every code block.
- Use LF line endings, no byte order mark and no NUL byte.

Check your files before you commit:

```bash
bash core/scripts/changelog_fragments.sh check
```

It names each broken rule with its line, and exits 1. The header of that script
holds the exact rules.

The check does not see:

- the wrong section, or text that is not true
- text meant for the other changelog
- a brief that wrote no fragment
- an HTML comment or tag that is left open

A fragment is named by brief id, so a project whose ids do not fit the shape
`bash core/scripts/brief_closes.sh is-id <id>` accepts cannot name one.

## At a release

Step 3 of the `/release` skill runs the collation. To see the result first:

```bash
bash core/scripts/changelog_fragments.sh collate --version X.Y.Z --date YYYY-MM-DD --dry-run
```

- It refuses, and writes nothing, when a fragment is malformed or not committed.
- Text already under `## [Unreleased]` moves into the version unchanged.
- A fragment merged after a release was cut waits for the next release.
- An old-style `[Unreleased]` entry merged after a release cut can land under
  the released version without a conflict. Turn it into a fragment before you
  merge that branch.
- The cli text adds to the npm package only when it is collated. After a
  collation that changes `cli/CHANGELOG.md`, run the package size test:
  `cd cli && npx vitest run src/__tests__/tarball.test.ts`. Its size checks
  skip when `cli/dist` is not built, and a skip proves nothing.

Fragments are scanned for secrets like any other file. The `CHANGELOG.md`
exemption does not cover them.
