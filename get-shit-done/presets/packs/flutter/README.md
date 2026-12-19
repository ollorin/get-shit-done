# Flutter stack rules

A rule pack for projects that build a Flutter app: secrets, state and errors, platform permissions, store requirements and tests.

- Install with `gsd-tools pack install flutter` from the project root.
- The pack copies `.claude/rules/flutter.md` only where that file is absent; a second install skips it.
- The rule file applies to Dart files, `pubspec.yaml` and `analysis_options.yaml` (its `paths` frontmatter).
- It adds no settings and no hooks, so there is no `manual_settings` to apply.
- Edit the copied file in the project; a later install never overwrites it.
