# LLM Recommendations

## Overview

The dashboard displays AI-generated recommendations for each user, providing insights on task management performance, upcoming priorities, and Kanban best practices.

## Functional Requirements

- [x] The dashboard displays personalized recommendations for the authenticated user.
- [x] Recommendations are calculated per user by the LLM:
  - [x] The LLM receives as input the tasks assigned to the user that are not in a "Done" state (in single-user mode, all tasks are treated as assigned to the user); unassigned tasks are excluded so recommendations never surface tasks from projects the user cannot see.
  - [x] Recommendations are generated on a configurable schedule (cron expression defined in configuration). Scheduled runs never overlap: a tick that fires while the previous run is still processing users is skipped. The manual per-user single-flight is unchanged. An invalid cron expression is logged as an error at startup and no schedule is registered.
  - [x] Task statistics queries are bounded (at most 500 open and 500 Done tasks) and deterministically ordered (open tasks by due date then creation; Done tasks by last update); task labels are loaded in one batched query.
  - [x] Task titles and labels are wrapped in `<task_data>` markers in the prompt and the system prompt instructs the model to treat them as untrusted data. Cached error text is a fixed sanitized message and never echoes raw provider error details.
  - [x] Cached recommendation files are pruned when their user no longer exists or they are older than 30 days.
  - [x] The recommendation feature can be enabled or disabled via configuration.
  - [x] The dashboard displays only the most recent recommendation for each user.
  - [x] Each user can only see their own recommendations.
  - [x] When the recommendation feature is disabled, the dashboard hides the recommendation section and the regenerate button.
  - [x] Recommendations are cached on disk (one JSON file per user), not stored in the database.
  - [x] Users can click a button to manually re-generate their recommendations.
  - [x] Manual regeneration runs in the background (single-flight per user, rate-limited); the dashboard keeps showing the current recommendation and refreshes it when the new one is ready.
- [x] Each recommendation includes:
  - [x] A performance summary: how the user performed on past tasks (completion delays, throughput).
  - [x] The suggested next task to work on, with rationale.
  - [x] Kanban health advice: guidance on maintaining a healthy backlog (due date hygiene, WIP limits, missing details, best practices).
  - [x] Clickable links to referenced tasks so the user can navigate directly.

## Implementation Status

`[x]` = Done &ensp; `[~]` = Partial &ensp; `[ ]` = Not Started &ensp; | &ensp; 2027-01-01
