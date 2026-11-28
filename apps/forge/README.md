# Forge app

The Atlassian Forge app lives here: manifest, resolvers, the issue panel,
the workflow validator, the Rovo agent, the MCP tools and the triggers.
It imports the engine from `packages/engine`.

## Set up (once per developer)

```bash
npm install -g @forge/cli
forge login
forge site provision        # demo site: Jira, Confluence, JSM, Rovo, 90 days
```

Then scaffold the app in this folder with `forge create` (UI Kit template),
keep `manifest.yml` here, and deploy with `forge deploy` and
`forge install --site <your-demo-site>`.

The `rovo:mcp` module is off by default: a site or org admin enables it per
site before an MCP client can connect.
