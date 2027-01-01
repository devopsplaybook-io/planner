# Notifications

The application sends Web Push notifications (PWA) to remind users about upcoming task due dates and to tell them when a voice recording has finished processing. Notifications are delivered even when the application is closed; an open page also receives them as in-app toasts.

| Feature               | Description                                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [x] Opt-in            | Users enable or disable notifications per browser/device from the Settings page (browser notification permission is requested on enable) |
| [x] Feedback          | A failed subscription attempt is reported on the Settings page instead of failing silently                                               |
| [x] Day before        | A "Task due tomorrow" notification is sent the day before a task's due date                                                              |
| [x] Day of            | A "Task due today" notification is sent on the day of a task's due date                                                                  |
| [x] Overdue           | A "Task overdue" notification is sent while a task is past its due date, at most once per day per task                                   |
| [x] Notification time | Reminders are sent from a configured hour of the day onwards (default 9:00)                                                              |
| [x] Timezone          | "Today", "tomorrow" and the notification hour are evaluated in a configurable timezone (server timezone when none is set); the hour never comes from the server clock, so users east or west of the server are notified from their own configured hour (tests cover both directions) |
| [x] No duplicates     | Each reminder is sent at most once per task, due date, and reminder kind; nothing is consumed while no device is subscribed. Delivery is claimed per (task, due date, kind, user, channel) before sending; unsubscribed recipients are never claimed, and a transient delivery failure releases the claim so a later run retries |
| [x] Bounded runs      | Reminder evaluation pages through candidates in keyset order (200 rows per page, at most 100 pages), looks back 30 days for overdue tasks, and prunes delivery-log rows older than 90 days; push subscriptions are loaded in chunked batched lookups |
| [x] Invalid schedule  | An invalid `WEB_PUSH_SCHEDULE_CRON` is logged as an error at startup and no cron job is scheduled |
| [x] Completed tasks   | Tasks with the final status ("Done") do not trigger notifications                                                                        |
| [x] Audience          | Reminders go only to the assignees of the task, filtered by project visibility: admins see every project, public projects reach every authenticated user, restricted projects only their members; tasks without assignees remind nobody |
| [x] Daily digest      | Optional per-user preference: one consolidated notification listing the day's due and overdue tasks instead of one notification per task (Settings → Notifications; applies to every device of the user) |
| [x] Dictation ready   | When a short dictation or an imported meeting finishes, the owning user receives a "Dictation ready"/"Meeting ready" notification that deep-links to `/inbox?jobId=<id>`. Per-user preference `dictation` (default on) and the global `DICTATION_NOTIFY_READY` kill switch; sent only on success, never on failure |
| [x] Content-free      | The dictation payload carries only a generic title/body, a tag, the inbox URL and `kind: "dictation"` — never audio, transcript, summary, action items or error text. Push failures are logged and never fail the job |
| [x] In-app toast      | The service worker forwards every displayed notification to open pages, which show an in-app toast and refresh the inbox badge; the dictation link opens the finished job directly |
| [x] Open task         | Clicking a notification opens (or focuses) the application on the related task                                                           |
| [x] Cleanup           | Expired push subscriptions are automatically removed when delivery fails                                                                 |
| [x] Endpoint validation | A subscription endpoint must be a public HTTPS URL: no `http:`, no credentials, no `localhost`/`.local`/`.internal` host and no loopback, private, link-local or reserved IP literal. Malformed or non-HTTPS endpoints are rejected with 400 on subscribe. Before every send the hostname is also resolved and delivery is blocked if **any** resolved address is private, loopback, link-local, multicast or reserved (blocked rows are deleted); the connection's own DNS lookup repeats the check so a rebinding answer cannot be used. Redirects are never followed and their target is re-validated, and each send has a 10 s socket timeout with a 15 s hard deadline |
| [x] Key bounds | Subscription keys must be unpadded base64url and bounded (`p256dh` ≤ 128, `auth` ≤ 64 chars); oversized or malformed keys are rejected with 400 and never stored |
| [x] Bounded query     | A reminder run only loads tasks whose due date is before local midnight of the day after tomorrow (overdue tasks included, Done tasks excluded), instead of scanning every task with a due date |
| [x] Batched lookups   | Push subscriptions are loaded once per run and grouped per user instead of being queried inside the per-recipient loop |
| [x] No overlap        | A reminder run that fires while the previous one is still running is skipped |

_Implementation: [x]=Done [~]=Partial [ ]=Not Started | 2027-01-01_
