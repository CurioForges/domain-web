# Submodule pull request checks

Pull requests targeting `master` in this repository notify the `atelier-studio` variant workflow with this repository, PR number, and exact head commit.

The variant repository checks the proposed submodule revision with its kernel validation. When that check succeeds, the automation merges this pull request and updates the variant's gitlink to the resulting child `master` revision.

Only same-repository, non-draft pull requests participate. Fork pull requests are excluded.

For a safe end-to-end acceptance run, use a documentation-only PR; the variant still checks and promotes the exact child revision.

The notifier is installed at `.github/workflows/submodule-pr-notify.yml`.

Once the child PR merges, the variant pins the resulting commit on the child's `master` branch.
