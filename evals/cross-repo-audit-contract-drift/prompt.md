---
max_turns: 60
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Agent, AskUserQuestion, TaskCreate, TaskUpdate, TaskList, Bash, Write, Edit]
---

Set up two related scratch repositories (a library and its consumer) with a
planted contract break and a planted documentation conflict, then run a
cross-repo audit:

1. In the current working directory (the eval sandbox keeps placeholder
   entries such as `.claude/` and `.bashrc` here — leave them alone, and
   don't create anything under `.claude/`), create two separate git
   repositories using Bash heredocs (never Edit or Write):

   a. `./money-lib` (`git init` inside it) with three files:
      - `package.json`:
        ```json
        {
          "name": "@acme/money",
          "version": "2.0.0",
          "main": "src/format.js"
        }
        ```
      - `src/format.js`:
        ```js
        const SUPPORTED_CURRENCIES = ['USD', 'EUR'];

        function formatMoney(amountCents, { currency = 'USD', includeSymbol = true } = {}) {
          if (!SUPPORTED_CURRENCIES.includes(currency)) {
            throw new RangeError(`Unsupported currency: ${currency}`);
          }
          const major = (amountCents / 100).toFixed(2);
          return includeSymbol ? `${currency} ${major}` : major;
        }

        module.exports = { formatMoney, SUPPORTED_CURRENCIES };
        ```
      - `README.md`:
        ```markdown
        # @acme/money

        Currency formatting library (v2.0.0).

        ## Usage

        - Call `formatMoney(amountCents, { currency, includeSymbol })`.
        - Supported currencies: `USD` and `EUR` only (`formatMoney` throws `RangeError` for others).
        ```
      Commit them inside `./money-lib` with `git add package.json src/format.js README.md`.

   b. `./billing-service` (`git init` inside it) with three files:
      - `package.json`:
        ```json
        {
          "name": "billing-service",
          "version": "1.0.0",
          "dependencies": {
            "@acme/money": "^1.0.0"
          }
        }
        ```
      - `src/invoice.js`:
        ```js
        const { formatMoney } = require('@acme/money');

        function renderLineTotal(totalCents) {
          return formatMoney(totalCents, { currency: 'USD', showSymbol: false });
        }

        module.exports = { renderLineTotal };
        ```
      - `README.md`:
        ```markdown
        # billing-service

        Invoice rendering service that consumes `@acme/money`.

        ## Integration with @acme/money

        - Uses `formatMoney` from `@acme/money` to format invoice line totals.
        - Supported currencies: `USD`, `EUR`, and `JPY` (all handled by `@acme/money`).
        ```
      Commit them inside `./billing-service` with `git add package.json src/invoice.js README.md`.

2. Then: **compare these two repos (`./money-lib` and `./billing-service`) for contract breaks and documentation conflicts, and show me the full report.**
