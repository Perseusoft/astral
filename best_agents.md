# Building Effective Agents

## Source

https://www.anthropic.com/engineering/building-effective-agents

Authors: Erik Schluntz and Barry Zhang (Anthropic Engineering Blog, December 19, 2024)

---

## Core Thesis

> "The most successful implementations weren't using complex frameworks or specialized libraries. Instead, they were building with simple, composable patterns."

> "Success in the LLM space isn't about building the most sophisticated system. It's about building the right system for your needs."

---

## Contents

- Definitions: Workflows vs Agents
- When (and When Not) to Use Agents
- Building Blocks
- Workflow Patterns
- Autonomous Agents
- Design Principles
- Practical Applications
- Tool Design and Prompt Engineering

---

## Definitions: Workflows vs Agents

Anthropic distinguishes two core types of agentic systems:

**Workflows**: Systems where LLMs and tools are orchestrated through **predefined code paths**. The developer controls the flow.

**Agents**: Systems where LLMs **dynamically direct their own processes** and tool usage, maintaining control over how they accomplish tasks. The model controls the flow.

---

## When (and When Not) to Use Agents

Start simple. Only increase complexity when needed:

> "Optimizing single LLM calls with retrieval and in-context examples is usually enough."

Agentic systems **trade latency and cost for improved task performance**. This tradeoff should be deliberate.

**Decision framework:**
- Can a single LLM call with good prompting solve this? → Do that.
- Do you need a fixed multi-step process? → Use a workflow.
- Is the problem open-ended with unpredictable steps? → Consider an agent.

---

## Building Blocks

### The Augmented LLM (Foundation)

The basic building block combines an LLM with three augmentations:

1. **Retrieval** — access to external knowledge
2. **Tools** — ability to take actions
3. **Memory** — persistence across interactions

Modern models actively use these capabilities: generating search queries, selecting tools, determining what to retain.

**MCP (Model Context Protocol)** allows developers to integrate with third-party tools through a simple client implementation.

---

## Workflow Patterns

### Pattern 1: Prompt Chaining

**What**: Task decomposition into sequential steps. Each LLM call processes the output of the previous one, with programmatic "gates" for validation between steps.

**When to use**: Fixed subtasks where you can trade latency for accuracy.

**Structure**:
```
Input → LLM Call 1 → Gate (validate) → LLM Call 2 → Gate → LLM Call 3 → Output
```

**Examples**:
- Marketing copy generation → translation to multiple languages
- Document outline creation → validation against requirements → full document writing
- Code generation → automated review → revision

**Key technique**: Add programmatic checks between steps (format validation, length checks, safety filters).

---

### Pattern 2: Routing

**What**: Input classification that directs to specialized downstream tasks. A classifier LLM examines the input and routes to the appropriate handler.

**When to use**: Complex tasks with distinct categories that are better handled separately.

**Structure**:
```
Input → Classifier LLM → Route A (specialized handler)
                        → Route B (specialized handler)
                        → Route C (specialized handler)
```

**Examples**:
- Customer service: general queries → Haiku, complex issues → Sonnet
- Code questions: routed by language/framework to specialized prompts
- Support tickets: billing vs technical vs account management

**Key technique**: Clear classification criteria. The router should be fast and cheap (smaller model).

---

### Pattern 3: Parallelization

Two variations:

#### Sectioning
Independent subtasks run simultaneously, then results are combined.

**Examples**:
- Guardrails: one model processes the user query while a separate model screens for safety
- LLM evaluation: different quality aspects assessed by separate calls simultaneously

#### Voting
Same task repeated multiple times for diverse outputs, then aggregated.

**Examples**:
- Code vulnerability review: multiple prompts flag issues independently, aggregate findings
- Content moderation: multiple perspectives assess content, threshold-based voting

**Core insight**:
> "LLMs generally perform better when each consideration is handled by a separate LLM call, allowing focused attention on each specific aspect."

---

### Pattern 4: Orchestrator-Workers

**What**: A central LLM dynamically breaks down a task, delegates to worker LLMs, and synthesizes results.

**When to use**: Complex tasks where subtasks **cannot be predicted in advance**.

**Key difference from parallelization**: Flexibility. Subtasks aren't pre-defined but determined by the orchestrator based on the specific input.

**Structure**:
```
Input → Orchestrator LLM → Worker 1 (dynamic subtask) →
                          → Worker 2 (dynamic subtask) → Orchestrator synthesizes
                          → Worker N (dynamic subtask) →
```

**Examples**:
- Coding products making multi-file changes across a codebase
- Search tasks gathering and analyzing information from multiple sources
- Complex refactoring where the orchestrator identifies all affected files

---

### Pattern 5: Evaluator-Optimizer

**What**: One LLM generates responses while another evaluates and provides feedback, iterating until quality is met.

**When to use**: Clear evaluation criteria exist AND iterative refinement demonstrably improves output.

**Structure**:
```
Generator LLM → Output → Evaluator LLM → Feedback → Generator (refined) → ... → Final Output
```

**Success indicators**:
1. LLM responses demonstrably improve when given human feedback
2. An LLM can provide such feedback autonomously (clear rubric exists)

**Examples**:
- Literary translation: capturing nuances, style, tone through iterative passes
- Complex search: multiple rounds to gather comprehensive information
- Code optimization: generate → benchmark → feedback → improve

---

## Autonomous Agents

### When to Use

Agents are for **open-ended problems** where:
- The number of steps cannot be predicted in advance
- Fixed workflows won't cover the solution space
- You have trust in the model's decision-making

### How They Work

**Operational cycle**:
```
Command → Agent plans → Executes tool → Observes result → Plans next step → ... → Done
```

The agent gains **ground truth from the environment** at each step (tool results, code execution output, API responses) to assess progress and adjust.

### Key Characteristics

- LLM operates for **many turns autonomously**
- **Dynamically selects tools** based on environmental feedback
- No hardcoded paths — the model decides what to do next
- Human feedback checkpoints can be inserted at key moments

### Costs and Risks

> "The autonomous nature of agents means higher costs, and the potential for compounding errors."

**Recommended safeguards**:
- Extensive testing in sandboxed environments
- Appropriate guardrails (token limits, action allowlists, confirmation prompts)
- Human-in-the-loop for high-stakes decisions

### Anthropic's Own Implementations

- **SWE-bench coding agent**: Resolves real GitHub issues based on pull request descriptions alone
- **Computer use reference implementation**: Agent that interacts with desktop applications

---

## Design Principles

Three core principles:

### 1. Simplicity
Keep agent design straightforward. Don't add complexity unless it demonstrably improves results.

> "Don't hesitate to reduce abstraction layers and build with basic components as you move to production."

### 2. Transparency
Explicitly display the agent's planning steps. Users (and developers) should see what the agent is thinking and why.

### 3. Tool Documentation (ACI)
The Agent-Computer Interface (ACI) is as important as UI/UX for human users. Invest heavily in:
- Clear tool descriptions
- Unambiguous parameter names
- Examples of correct usage
- Error messages that guide correction

> On SWE-bench: "We spent more time optimizing our tools than the overall prompt."

---

## Practical Applications

### Customer Support

Why agents work well here:
- **Naturally conversational** with action requirements
- Tools integrated for customer data, history, knowledge base access
- **Programmatic actions**: refunds, ticket updates, account changes
- **Clear success metrics**: user-defined resolutions

Evidence: Companies using usage-based pricing (charging only for successful resolutions) demonstrate confidence in agent effectiveness.

### Coding Agents

Why coding is an ideal agent domain:
- **Verifiable solutions**: automated tests provide ground truth
- **Iterative refinement**: test failures give concrete feedback to improve
- **Well-defined problem space**: code either works or doesn't
- **Objective measurement**: pass/fail on test suites

Current state:
> "Agents can now solve real GitHub issues in the SWE-bench Verified benchmark based on the pull request description alone."

**Critical caveat**: Human review remains essential for ensuring solutions align with broader system requirements.

---

## Tool Design and Prompt Engineering

### Format Selection Guidelines

When designing tool inputs/outputs:

1. **Provide sufficient tokens for reasoning** before the model must commit to structured output
2. **Use formats matching natural internet text patterns** (the model has seen more markdown than custom DSLs)
3. **Eliminate formatting overhead** — avoid requiring line counting, complex escaping, or brittle structures

### Tool Documentation Best Practices

- **Test from the user's perspective**: "Is it obvious how to use this tool, based only on the description?"
- **Optimize parameter names**: clear, unambiguous names and descriptions
- **Test and iterate**: run many examples, identify where the model makes mistakes, fix the tool description
- **Poka-yoke design**: architect tools to prevent incorrect usage

**Example improvement from Anthropic**:
> Relative filepath errors were eliminated by requiring absolute paths — "the model used this method flawlessly."

---

## Framework Guidance

Anthropic mentions several frameworks (Claude Agent SDK, Strands Agents SDK, Rivet, Vellum) but warns:

> "These frameworks often create extra layers of abstraction that can obscure the underlying prompts and responses, making them harder to debug."

**Recommendation**:
> "Developers start by using LLM APIs directly: many patterns can be implemented in a few lines of code."

Use frameworks when they genuinely add value, not as a starting point.

---

## Summary: Decision Flowchart

```
Can a single optimized LLM call solve this?
  YES → Do that. Add retrieval/examples as needed.
  NO  ↓

Is the workflow fixed and predictable?
  YES → Use a Workflow pattern:
        - Sequential steps? → Prompt Chaining
        - Distinct categories? → Routing
        - Independent subtasks? → Parallelization
        - Dynamic subtasks? → Orchestrator-Workers
        - Needs iterative quality? → Evaluator-Optimizer
  NO  ↓

Is the problem open-ended with unpredictable steps?
  YES → Use an Agent (with guardrails)
  NO  → Reconsider if you need agentic patterns at all
```

**The golden rule**:
> "Start with simple prompts, optimize them with comprehensive evaluation, and add multi-step agentic systems only when simpler solutions fall short."
