# toastieloader.github.io

The Toastie website: how to install the loader, how to use the CLI, how to write
a mod, and the mod list.

There is no build step. GitHub Pages serves these files as they are, and
`.nojekyll` stops it from running them through Jekyll first.

```
index.html                 the front page
mods.html                  the mod list, read from assets/data/mods.json
docs/install.html          installing, the game path, turning it off
docs/cli.html              create, build, dev, install and config
docs/mod-api.html          the mod folder, the info header, settings, assets
robots.txt                 lets crawlers in and names the sitemap
sitemap.xml                every page, with lastmod, for Google and Bing
styles.css                 all of the styling, including dark mode
assets/toastie-logo.png    the logo
assets/toastie-512.png     smaller sizes made from the logo
assets/favicon.ico         the browser tab icon
assets/og.png              the image shown when the site is shared
assets/og.jpg              the same image as JPEG, which is what the pages link
assets/data/mods.json      the mod list shown on mods.html
```

## Dark mode

The site follows your system setting. There is no button for it, so it cannot get
out of step with the rest of your PC.

## Updating the mod list

`assets/data/mods.json` is generated from the packed `.tfm` files themselves, so
the name, version, maker, description, icon and download link all come out of
the build:

```
node tools/build-catalogue.mjs ../mods/dist
```

That writes `assets/data/mods.json`, an icon per mod into `assets/mods/`, and a
page per mod in `mods/`. There is no second list to keep in step: publishing a
new `.tfm` release and running the script is the whole job.
