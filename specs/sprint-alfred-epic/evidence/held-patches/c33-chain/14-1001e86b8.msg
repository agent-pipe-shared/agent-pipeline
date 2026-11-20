feat(architecture): the default size budgets 500 and 2,500 no longer open the size-budget class

The advisory class now reports only where a project configured sizeBudgets; without configuration the evaluation returns an empty advisory that says it is not configured. A configured budget is evaluated exactly as before. No reader compares a stored fitness label or advisory with a fresh one, so no status or exit code changes; the tests that pinned the defaults now use explicit budgets.

AI-Assisted: true
Dispatch: C33-AFE (goldfish)
