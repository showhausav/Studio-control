# Show Haus AV Studio Control 8.1.1

An administrator dashboard for Home Assistant OS on amd64. Uses Supervisor ingress and Home Assistant's Core API. Review code before installing. No external dashboard port, GitHub credentials or separate bridge token required.

[Add this repository to Home Assistant](https://my.home-assistant.io/redirect/supervisor_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fshowhausav%2FStudio-control)

## First installation and V7 migration

1. This repository link works only once the release is published. On the Dell, make a Home Assistant backup including the local app. Download it and save the backup emergency kit privately. Leave V7 installed. Record its Map devices selections, power unit and energy periods.
2. Under Settings → Apps → Install app → ⋮ → Repositories, add https://github.com/showhausav/Studio-control once. Select Show Haus AV Studio Control under the repository heading. Check version 8.1.1 before installing. The Dell builds the container on first installation.
3. Start the new app and select Open Web UI. A local app and repository app have separate IDs and separate storage. If you have the old app's extracted data/mappings.json, select Settings → Backups in V8 and import only that JSON. Otherwise use Map devices to reselect the entities. A whole HA backup cannot go into the JSON importer. Keep every backup and exported file private.
4. Match live readings to Home Assistant. Verify the doors, lighting, alarm and climate while onsite. Check scene settings before use. No scene runs during install. Follow [setup](studio_control/DOCS.md) to enable optional devices. Verify the phone and wall display at their actual sizes.
5. Once satisfied, stop V7, disable its start on boot and sidebar entry, then enable those options for V8. Point the iPhone launcher at the new sidebar page. If needed stop V8 and reopen V7. Nothing here rewrites Alarmo or Home Assistant automations.

## Later releases

Use Settings → Backups in the app for portable JSON and Home Assistant backups for history and complete recovery. Check Settings → Updates, review changes and back up before applying. Keep the same repository URL. To roll back restore the earlier app backup from Home Assistant. Do not enable unattended updates until you have tested a restore.

For maintainers, update the version, displayed version and release notes together. Push changes to a working branch, verify the checks and require passing checks on pull requests before merging to main. The included workflow runs tests and builds a local test image. It cannot enforce branch rules or deploy to a host. Home Assistant fetches the repository. There is no GitHub token on the host.
