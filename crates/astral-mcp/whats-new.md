New in 0.2.12
- Streams: streams_list, stream_messages and stream_wait read a page's WebSockets, SSE and streamed fetches; stream_send (group "Send to streams", off by default) sends on an open WebSocket.
- Tabs: activate_tab brings your tab's window forward; close_tab closes tabs you opened (the user's own need "Manage tabs").
- Each agent gets its own window and owns the tabs it opens; others cannot drive them, or read them unless shared. open_tab takes window (main|new|id) and profile: "ephemeral".
- upload and astral.upload attach project files to an <input type=file>; you click the page's own button.
- Locators accept {css}; find reports obscuredBy and hiddenByDialog; type with no ref types into the focused element.
- The bridge answers before Astral runs and opens it on the first tool call; it reconnects if the link drops. With the background service on, tools work with the app closed.
- services_list: local dev servers and Docker containers, with an optional HTTP check.
- request_run, request_save, request_list: saved API requests with {{variables}}, secrets, assertions, timings and evidence (request_evidence); astral.request in scripts.
