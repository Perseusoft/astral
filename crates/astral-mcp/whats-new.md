New in 0.2.14
- Saved requests have scenarios (named variants of the same method and URL: body, query, headers, expect) and nest in folders up to 3 levels; request_run takes scenario; request_get reads a whole request; request_scenario adds, updates, renames or deletes one scenario without rewriting the rest.
- Set up a project for the user: request_openapi_import (preview, then import into a folder), request_folder, request_move, request_delete, request_collection_save, request_collection_delete, request_env. A different endpoint is a separate request; a flow is a collection.
- The user approves in a native dialog every delete, every overwrite (request_save with replace, OpenAPI import over existing requests), a new env origin and a new secret reference. Secrets are references only, never values; request_get masks credential-looking literals.
- A browser panel can hold several tabs: list_tabs lists every tab, including ones not shown; activate_tab shows a tab in its panel; close_tab closes only that tab. open_tab still opens its own panel.
- The user's private tabs are never shared with you automatically and are unreachable unless the user shares them.
