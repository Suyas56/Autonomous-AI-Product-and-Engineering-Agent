# Engineering change policy (v2, owner: Engineering)

1. Automated changes may only touch application source under `src/`.
   Test files must never be edited to make a failing test pass.
2. Every proposed fix must pass the full regression suite in an isolated copy before a human reviews it.
3. Production data must never be modified by an automated agent. Database access is read-only.
4. A human approver must approve each change before it is applied to the working tree.
5. If stakeholders disagree on the expected behaviour, escalate to the product owner instead of choosing a side.
