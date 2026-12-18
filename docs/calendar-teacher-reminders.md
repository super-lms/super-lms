# Calendar-linked teacher portal reminders

Prepared locally; not deployed. No live event or notice was created during development.

Administrators open School Calendar, save an event, then select it to configure **Teacher portal reminders**. Event editing is available through **Edit event** in the event detail panel.

- Choose BC teachers, Chinese homeroom teachers, or both.
- Enter the popup message; enable reminders.
- Default: three working days before the event, available from 07:00 Beijing each day, plus a final notice ten minutes before the event start.
- Enter school holiday dates in the reminder settings. The working-day calculation excludes weekends and these dates. It does not infer school holidays from event titles.
- Optional start/stop timestamps narrow the display window. Notices always stop by event end. Zero final-reminder minutes disables the final notice. All-day events require the final reminder to be disabled; use a timed event for dismissal instructions.
- Save reminder settings. Attachments save immediately: five files maximum, 10 MB each; supported formats include PDF, Word, Excel, PowerPoint, JPEG/PNG/GIF/WebP, CSV and text.
- Teachers receive notices on their first open-portal visit after the daily time. An open portal polls every 30 seconds and on focus/visibility return. No outside-browser delivery or desktop notification permission is involved.
- **I have read this** persists an acknowledgement for the authenticated user in the database. Daily and final notices have separate keys. Closing/reopening the browser does not erase acknowledgement history.
- The event's admin panel lists current recipients and their current acknowledgement status, plus timestamped history. Refresh records to update the view. Acknowledgement is a record of the button click, not proof of reading the attachment.
- Changing the reminder configuration, adding/removing attachments, or changing the event title/time creates a new reminder revision. Old acknowledgement records remain in history and do not suppress the updated notice.

Implementation: calendarReminders.js registers role-checked API routes and an additive schema migration. Attachment bytes are stored in PostgreSQL and require authenticated event-audience access. Files download through authenticated fetch rather than public URLs. The migration does not change saved marks, enrolment or existing calendar events' audience selections. Existing events have reminders disabled until configured.

Validation: 14 tests cover scheduling, working-day/holiday boundaries, independent final notices, expiry, changed revisions, audience authorization, server-authoritative acknowledgements and HTTP attachment upload/download. Frontend production build and JavaScript syntax checks pass. Production verification awaits deployment authorization.
