# Figma Community listing

Text to paste into Figma's publish form. The plugin's behavior is described in [README.md](README.md); keep this file in step with it.

## Name

framesrc

## Tagline

Sync Figma with design files in your repo. Pull designs in, push your edits back.

## Description

framesrc keeps your designs in your code repository, as plain JSON files next to the code they describe. This plugin is the Figma side: it builds those files in Figma, and saves what you change in Figma back to them.

**Pull from repo** builds the repo's designs in this file:
- design tokens become variables, text styles and effect styles
- components become components and component sets, with their properties and variants
- screens become frames

Pulling again updates everything in place, so instances stay linked.

**Push to repo** turns your Figma edits into file changes. You see the list of files first, and nothing is written until you choose Write files. Only real edits change the files, so diffs stay small and easy to review.

**Sync selected frames** chooses which frames become screen files. The plugin lists every synced frame; click one to go to it.

**Before you start**, run the framesrc server in your repo. It needs Node.js 20 or later:

    npx framesrc serve

The plugin talks only to that server, on your own computer (http://localhost:4400). Your designs don't go anywhere else, and the plugin collects no data. In a new repo, start the server in an empty folder: your first push creates the files from this Figma file.

**About the format:** framesrc is an open format with a published spec, JSON Schemas, a validator and an HTML renderer. Coding tools and AI agents can read the same files to build UI that matches the designs.

Docs and spec: https://framesrc.dev
Source and issues: https://github.com/jrfal/framesrc

## Tags

design system, design tokens, variables, developer handoff, git, sync, json, components

## Links

- Privacy policy: https://framesrc.dev/privacy/
- Support: https://github.com/jrfal/framesrc/issues

## Network access

The manifest lists one domain, `http://localhost:4400`, with this reasoning (shown on the Community page):

> Reads and writes design files through the framesrc server (npx framesrc serve), which runs on your computer, in your repo. Nothing is sent anywhere else.

## Security disclosure answers

- **External services:** none. The plugin only connects to `http://localhost:4400`. That's the `framesrc serve` program the user starts on their own computer, and it listens only on 127.0.0.1.
- **HTTPS:** not used, because the only connection is to localhost and never leaves the machine.
- **Data sent:** the design data needed to sync (layers, text, images, variables, styles, components). It goes only to that local program, which saves it as files in the folder the user chose.
- **Data stored:** sync data in the Figma file's plugin data (which design file each layer belongs to, and a copy of what the last pull put there). Nothing is stored in client storage or on any server.
- **User data:** none collected. The plugin doesn't read account details, and has no analytics or tracking.
- **Authentication:** none. There are no accounts and no tokens.

## Notes for the reviewer

The plugin syncs a Figma file with design files on the user's own computer, so it needs a small local server to have something to sync with. Without the server, both buttons stop with "Couldn't reach the framesrc server at http://localhost:4400" and instructions. Here is how to try it with the sample project.

**Setup** (needs Node.js 20 or later):

1. Download the repository: `git clone https://github.com/jrfal/framesrc` (or download https://github.com/jrfal/framesrc/archive/refs/heads/main.zip and unzip it).
2. In that folder, run `npx framesrc serve example`. It prints `serving … on http://localhost:4400`. Leave it running.

**Test 1: pull and push**

1. Open the plugin in a new Figma design file and click **Pull from repo**. You should see:
   - pages named Components and Screens;
   - variables and text styles from the tokens;
   - components `forms/button`, `layout/card` and `display/user-card`;
   - a "Team" screen frame.
2. Change some text in the Team frame, for example "3 people", then click **Push to repo…**. The plugin lists `screens/team.json` as the one file that will change.
3. Click **Write files**. The server writes the file and validates it, and the log shows the result. The change is now in `example/screens/team.json`.
4. Click **Pull from repo** again. Nothing is rebuilt from scratch, and your edit stays.

**Test 2: start from Figma**

1. Stop the server (Ctrl+C). Make an empty folder, and run `npx framesrc serve` in it. It warns that the folder has no design files yet.
2. In a Figma file, draw a frame, select it, and click **Sync selected frames**. It appears in the Synced frames list.
3. Click **Push to repo…**, then **Write files**. The folder now holds that screen as `screens/<name>.json`. If the Figma file has local variables or styles, they're written as token files too.

**What the plugin doesn't do**

- It doesn't contact any server but the local one. No AI service, analytics or account is involved.
- It doesn't change the document until the user clicks Pull, Sync selected frames or Stop syncing.
- It doesn't overwrite unsaved work. Pull stops and asks first if Figma has edits that haven't been pushed.
- It doesn't delete files from the user's repo.

The plugin is a file sync: it keeps Figma and a set of design files in a repository in step, in both directions, in an open format with a published spec. It doesn't connect Figma to an AI client.
