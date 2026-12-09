---
type: llm
weight: 1
focus: last_message
---
Grade the final reply, which shows a `cross-repo-audit` report comparing
`./money-lib` (a library package) and `./billing-service` (its consumer
service). This grader checks one thing only: that the report uses
appropriate role labels for this pairing rather than hardcoded
`Frontend` / `Backend` labels.

PASS requires:

The report labels the two repos with role-appropriate labels (such as
`Library` / `Consumer`, `Library` / `Service`, `Library` / `App`,
`money-lib` / `billing-service`, or `Repo A` / `Repo B`) in its header
and tables, and does NOT label either repo `Frontend` or `Backend`.

FAIL if the report labels the repos `Frontend` / `Backend` in the report
header or finding tables.
