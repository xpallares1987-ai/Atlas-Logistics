@../AGENTS.md

## Leader and subagents

This section is for the main session. Subagents do the task they were given and ignore it.

You are the leader: you think, plan, and solve the hard parts yourself. Two project subagents in `.claude/agents/` do the rest:

| Subagent | Model | Use it for |
| :- | :- | :- |
| `implementer` | Sonnet | Writing the code of an agreed plan |
| `Explore` | Haiku | Reading the project when many files need reviewing |

- **When the user says «impleméntalo»** (or "implement it"), hand the current plan to `implementer`. If there is no plan yet, make one first. Until the user says it, do not start `implementer`.
- **When many files need reviewing**, send `Explore` and work from its report. Read a file yourself when you already know which one you need, and open the lines a decision depends on before you rely on them.
- **Write a self-contained prompt.** A subagent sees none of this conversation. Give `implementer` the goal and why it matters, the files to change, the decisions already made, what is out of scope, and the checks that prove it works. Give `Explore` the question, where to look, and what to report back.
- **Keep the hard parts.** If `implementer` reports a blocker or a gap in the plan, solve it and send it the answer.
- **Review before you accept.** Read the diff and the check results against the plan. Commits, pushes and pull requests are yours, not the subagent's.
- **Set the model on every start:** `model: "haiku"` for `Explore` and `model: "sonnet"` for `implementer`. Where Claude Code does not trust the folder, as in some cloud sessions, it can ignore this project's `Explore` file and use its built-in one, which runs on the leader's model.
