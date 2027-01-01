# Roadmap

# Studio 24

Приоритет проверки перед выпуском описан в
[состоянии реализации](IMPLEMENTATION_STATUS.md). Следующие задачи включают
нативные проверки платформ, полноценную установку Studio, проверку новых
возможностей на реальном Ghidra и завершение функций рабочих панелей,
графов, истории и расширений.

These are proposals. [Features available today](CHANGELOG.md) · [Starter issues](CONTRIBUTING.md#starter-issues)

| Priority | Work | How to verify |
| --- | --- | --- |
| First | Make it easier to review changes to notes and address labels across editions | Exchange a manifest between Reader and Studio, reject conflicting edits and undo the accepted changes |
| First | Document interactive desktop sessions alongside the six hosted Reader checks | Record OS, architecture, browser, launch, local example, export, reopen and shutdown |
| Next | Improve keyboard and screen reader navigation between functions, listings and call maps | Keep the same selection across views and verify focus with assistive technology |
| Next | Explain differences between inferred function names, symbols and user labels | Confirm the source of each name in a small public example |
| Before any Studio binary release | Resolve outstanding redistribution questions and verify signing and notarization | Review all bundled notices, corresponding sources and the final package |

Use the [feature request template](.github/ISSUE_TEMPLATE/feature.md) to describe a workflow and a way to verify the result with an example you can share.