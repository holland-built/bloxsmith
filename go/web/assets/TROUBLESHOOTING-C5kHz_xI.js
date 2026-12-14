var e=`# Troubleshooting

| What you see | What it means | What to do |
|---|---|---|
| Vault locked | Bloxsmith cannot read your saved keys. | Unlock it with the vault passphrase. |
| Couldn't load | A request failed, so the result is unknown. | Press Try again or Refresh. If it still fails, check the connection in Settings > Connections. |
| No permission or HTTP 403 | Infoblox refused this request. The message alone does not identify the missing permission. | Ask your Infoblox account administrator to check the key's permissions. Settings > Connections > Test MCP checks its AI connection. |
| Look only, or a write button is off | Changes are switched off, or your key cannot make this change. | Check the account in Settings > Allow changes. Allow changes only for the intended account. |
| The demo server never joins the Infoblox Portal | The join step failed. An expired join token is one possible reason. | Check the run's error. If it names the join token, save a fresh token on Demos > Demo server. Remove the failed run before building again. |
| Demo server not ready | A setting or required tool is missing. | Open Demos > Demo server and press Preview. Fix the failed check it names. The Docker version cannot run this job. |
| Port 8080 is already in use | Another program is using that port. | Change PORT in docker-compose.yml, or start Bloxsmith with a different port. |
| macOS says the app cannot be opened | The downloaded program is not signed by Apple. | Check that you downloaded it from the Bloxsmith release page. Right-click the program and choose Open. |
| Windows SmartScreen blocks the program | The downloaded program is not signed by Microsoft. | Check that you downloaded it from the Bloxsmith release page. Choose More info, then Run anyway. |
| Activity says Not verified | Bloxsmith could not check the log. The checking key or log file may be missing or unreadable. | Read the reason beside the message. Keep the noc-audit-trust volume when replacing a Docker container. |

The macOS and Windows signing messages concern the downloaded program, not the Docker installation.

For an Infoblox AI connection permission failure, the administrator can check membership of ib-mcp-server-user for reads or ib-mcp-server-admin for changes. A custom role can grant the same permissions. Adding a group is not a fix for every HTTP 403.

An empty list and a failed load mean different things. A failed load cannot prove that there are no devices, incidents or changes.
`;export{e as default};