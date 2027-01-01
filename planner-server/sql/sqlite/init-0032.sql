-- Label uniqueness for notes and task templates (mirroring task_labels) and
-- composite indexes for the dateCreated DESC list queries.
DELETE FROM note_labels WHERE id NOT IN (SELECT MIN(id) FROM note_labels GROUP BY noteId, name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_note_labels_noteId_name ON note_labels(noteId, name);
DELETE FROM task_template_labels WHERE id NOT IN (SELECT MIN(id) FROM task_template_labels GROUP BY templateId, name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_template_labels_templateId_name ON task_template_labels(templateId, name);
CREATE INDEX IF NOT EXISTS idx_tasks_dateCreated ON tasks(dateCreated);
CREATE INDEX IF NOT EXISTS idx_tasks_projectId_dateCreated ON tasks(projectId, dateCreated);
CREATE INDEX IF NOT EXISTS idx_notes_dateCreated ON notes(dateCreated);
CREATE INDEX IF NOT EXISTS idx_notes_projectId_dateCreated ON notes(projectId, dateCreated);
CREATE INDEX IF NOT EXISTS idx_task_templates_dateCreated ON task_templates(dateCreated);
CREATE INDEX IF NOT EXISTS idx_task_templates_projectId_dateCreated ON task_templates(projectId, dateCreated);
