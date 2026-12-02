# plugins/

Convention for specialized phase plugins, added later **without touching core**.

```
plugins/<plugin-name>/
  plugin.json     # { "name", "version", "phases": ["..."], "agents": ["..."] }
  agents/*.md     # optional extra subagent definitions
  index.ts        # optional: exports hooks the core loader calls
```

The core loader (introduced when first needed, not in M1) discovers folders here at startup.
Nothing in this directory is loaded yet.
