# framesrc Figma plugin: privacy policy

Effective December 29, 2026.

The framesrc plugin copies designs between a Figma file and design files on your own computer. It collects no data about you, and it sends nothing to the plugin's developer or to anyone else.

## What the plugin reads

When you pull, push or link frames, the plugin reads the open Figma file. That includes layers, text, images, variables, text and effect styles, and components, including components from libraries the file uses. It doesn't read your Figma account details.

## Where that data goes

Only to your own computer. The plugin connects to one address: `http://localhost:4400`. That's the `framesrc serve` program you start yourself, in a folder you choose. Figma blocks every other address, because it's the only address the plugin's manifest allows.

- **Pull** asks that program for the design files in the folder and builds them in the Figma file.
- **Push** sends the design files made from the Figma file to that program. Nothing is written until you choose **Write files**. The program then saves them as files in that folder.

What happens to those files after that, for example committing them to a Git repository or sharing them, is up to you.

The plugin has no server of its own. It doesn't use analytics, tracking, advertising or crash reporting, and it doesn't store anything in Figma's client storage.

## What the plugin stores in the Figma file

To keep syncs accurate, the plugin stores data on the layers, variables and styles it manages, and on the document. That data includes:

- which design file each layer, variable or style belongs to;
- a copy of what the last pull put there;
- which frames sync, and which you stopped syncing.

This data is part of the Figma file. Anyone who can open the file can read it. Deleting a layer deletes its data.

## The framesrc command

`framesrc serve` runs on your computer, listens only on `127.0.0.1`, and writes only inside the `tokens/`, `components/`, `screens/` and `assets/` folders of the project you serve. It doesn't send data anywhere either.

## Responsibility

The plugin's developer, not Figma, is responsible for how the plugin handles the data it processes. Figma's own handling of your files is covered by [Figma's privacy policy](https://www.figma.com/privacy/).

## Changes

If the plugin starts handling data differently, this page will be updated before that version is published, and the date above will change. The full history of this page is in the framesrc repository.

## Contact

Questions about this policy: email [privacy@framesrc.dev](mailto:privacy@framesrc.dev), or open an issue at [github.com/jrfal/framesrc](https://github.com/jrfal/framesrc/issues).
