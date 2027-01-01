# Notes

Notes are free-form text entries for capturing information. Each note belongs to
exactly one project and has the following attributes:

| Attribute       | Description                                                                 |
| --------------- | --------------------------------------------------------------------------- |
| [x] Title       | A short name for the note                                                   |
| [x] Description | The content of the note                                                     |
| [x] Comments    | Flat comments on the note, with markdown rendering, edit and delete         |
| [x] Attachments | Files attached to the note                                                  |
| [x] Labels      | Zero, one, or multiple labels for categorization                            |
| [x] Project     | The project the note belongs to (exactly one)                               |

## Management of Notes

[x] Create: after creating a note, the note dialog opens on the new object.

[x] Update: when a note is clicked, the note is displayed and the user can edit the note.

[x] Labels: labels are free-form strings set at creation and in the note dialog edit mode via the chip editor with autocomplete from existing labels; they are saved through the labels replace API (`POST /api/notes/:id/labels`).

[x] Label rules: note labels follow the task label rules — each name is trimmed, must be non-empty and at most 100 characters, duplicates are dropped preserving the first occurrence, and invalid input answers 400. A note create (with its labels) is transactional: a failing label leaves no note behind.

[x] Attachments: an upload larger than the configured `ATTACHMENT_MAX_SIZE` answers 413, removes the partial file and records no attachment; a file exactly at the limit is accepted. Attachment payloads never expose server file paths; downloads stream by attachment id with an RFC 6266 `Content-Disposition` carrying an ASCII fallback plus a UTF-8 `filename*`, so non-ASCII names download with their exact name. Inline audio attachments (e.g. `.mp3`) are served with their audio content type (`audio/mpeg`) under the sandbox CSP.
[x] Field validation: note create and update validate the title (non-empty, at most 200 characters) and description (at most 50,000 characters); invalid input answers 400 and persists nothing. Comment text must be a non-empty string of at most 50,000 characters (400 otherwise). Duplicate label inserts are ignored by the database constraint instead of failing the write.

[x] Notes list: notes are displayed as cards showing the title, creation date, a description preview of up to 5 lines, labels and the comment count; cards have a minimum height so notes without a description remain readable and clickable.

[x] Notes list search and label filter: the notes page offers a debounced search input; the search term is sent as `q` to `GET /api/notes` and matched server-side as a case-insensitive substring over the note title and description; the search respects visibility and composes with the project filter (a selected project restricts the search to its whole subtree); while searching, the results replace the normal list and an empty result set shows a "No notes found" state. A label filter additionally selects one or more existing labels (autocomplete from the labels in use); only notes carrying every selected label are shown, and the label filter composes with both the search results and the project subtree filter.

[x] Advanced menu: the note dialog offers an advanced menu with Delete; delete is no longer a standalone button.

[x] Project change: when a note is opened in edit mode, the project can be changed; the target project must be visible to the user.

[x] Archived projects (see [PROJECTS.md](PROJECTS.md)) are read-only: notes in them cannot be created or updated (including comments, labels, attachments) and notes cannot be moved into them; deleting a note is still allowed.

## API

- [x] `GET /api/notes` lists notes newest first (`dateCreated` DESC), visibility-scoped for non-admins. Optional composable query parameters: `projectId`, `projectIds` (comma-separated subtree), `q` (case-insensitive substring over title and description), `limit` (default 1000, maximum 1000; a larger, non-positive or non-integer value answers 400) and `offset` (default 0, non-negative integer).

## Visibility

- [x] Notes inherit the visibility of their project (see [PROJECTS.md](PROJECTS.md)): non-admin users can only list and see notes from public projects or restricted projects they are a member of; admins see all notes.
- [x] A note the user cannot see answers 404 on the note API, like a missing note.
- [x] Creating a note requires the target project to be visible to the user; updating, deleting and interacting with a note (comments, labels, attachments) requires the note to be visible to the user; changing the project requires the user to have the update permission on the target project (which must also be visible to the user).

_Implementation: [x]=Done [~]=Partial [ ]=Not Started | 2027-01-01_
