New in 0.2.12
- Streams: streams_list, stream_messages and stream_wait read a page's WebSockets, SSE and streamed fetches; stream_send (group "Send to streams", off by default) sends on an open WebSocket.
- Tabs: activate_tab brings your tab's window forward; close_tab closes tabs you opened (the user's own need the "Manage tabs" group).
- Each agent gets its own window and owns the tabs it opens: other agents cannot drive them, or read them unless the user shared them. open_tab takes window (main|new|id) and profile: "ephemeral" (private cookies).
- upload and astral.upload attach project files to an <input type=file>; you click the page's own button.
- Locators accept {css}; find reports obscuredBy and hiddenByDialog; type with no ref types into the focused element.
- The bridge answers before Astral runs and opens it on the first tool call (Developer mode on); it reconnects if the link drops.
- When the Astral background service is on, tools keep working with the app closed.
- The user can find in page and zoom; DevTools has a Streams tab.
- services_list: local dev servers and Docker containers, with an optional HTTP check (group "Local services", on by default).
