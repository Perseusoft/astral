New in 0.2.13
- services_list: dev servers and Docker containers on this computer; probe=true adds an HTTP status and title per port.
- Saved API requests: request_list, request_run, request_save, request_history, request_evidence (.astral/requests/, {{variables}}, assertions, timings); astral.request in scripts. Secrets are sent but never shown to you.
- Fixed crashes: a tab opened, closed or shared while you are connected; list_tabs or reading a tab right after open_tab. A tab you open is still shared automatically.
- The write-guide prompt now also asks for a Findings list (error, visual, language, responsive; layout_check on mobile and tablet), kept out of the guide.
- macOS: ad and tracker blocking is on by default and covers your tabs. A request to an ad or tracker host may be blocked by the user's content blocking setting; nothing marks it as blocked. localhost, 127.0.0.1, ::1 and *.local are never blocked.
- Windows: Developer mode does not start when Astral runs as administrator; if tools never connect, ask the user to start it normally.
