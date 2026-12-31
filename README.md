# AppCommons

**English** · [Русский](README.ru.md)

An autonomous market for free, open-source apps. No ads, banners or trackers. Part of OpenCraft Hub. Formerly VibeMarket.

Live site: https://nickgbar.github.io/AppCommons/

[![AppCommons: the Today page, collections, the top chart and an app page](media/demo-en.webp)](https://nickgbar.github.io/AppCommons/en/)

[![PhotoCraft page in AppCommons](media/app-page-en.webp)](https://nickgbar.github.io/AppCommons/en/app/photocraft/)

The market runs without a server and without day-to-day moderators. The site is hosted on GitHub Pages. Developers submit apps through GitHub, the community votes with reactions, and a robot in GitHub Actions publishes, promotes and removes apps by the rules in `rules.json`.

## What's inside

| File | What it is |
| --- | --- |
| `index.html` | The whole market page, no build step and no dependencies. Russian is built into it |
| `locales/` | Site translations into English, Spanish and Chinese |
| `catalog.json` | Data from the robot: stars, download files, package manager IDs, sandbox, voting, hidden apps |
| `rules.json` | The rules the robot follows |
| `scripts/robot.mjs` | The robot |
| `scripts/robot-i18n.mjs` | Robot replies and form field labels in every language |
| `scripts/downloads.mjs` | Sorts release files by system and processor for the Get button |
| `scripts/packages.mjs` | Finds each app in Homebrew, winget, Scoop and Flathub for one-line install commands |
| `scripts/scout.mjs` | The scout: finds new open-source apps on GitHub every week |
| `scripts/mcp-access.mjs` | Reads an MCP server's published package, without running it, and notes what it can do |
| `scripts/scout-mcp.mjs` | The MCP server scout: suggests servers from the official MCP Registry for voting |
| `scripts/build-site.mjs` | Builds the site for GitHub Pages: a page for every app in four languages and `sitemap.xml` |
| `scripts/github.mjs` | GitHub API requests shared by the robot and the scout |
| `scripts/translate.mjs` | Translation of new finds into the site languages through the Claude API |
| `scripts/manifest.mjs` | Reading and checking `appcommons.json` from app repositories |
| `schema/appcommons.v1.json` | JSON Schema of the `appcommons.json` format |
| `scripts/mcp.mjs` | MCP server for AI agents, see below |
| `scripts/build-mcpb.mjs` | Builds the Claude Desktop extension (`.mcpb`) from the MCP server |
| `scripts/build-chatgpt.mjs`, `chatgpt/` | The ChatGPT app directory package: manifest, test cases and onboarding skill in `chatgpt/`, the script checks it against OpenAI's rules and builds the ZIP |
| `glama.json` | Claims the server's listing in the Glama MCP directory |
| `privacy.html` | Privacy policy, published at [/privacy/](https://nickgbar.github.io/AppCommons/privacy/) for the AI connector directories and the Claude Desktop extension |
| `terms.html` | Terms of use, published at [/terms/](https://nickgbar.github.io/AppCommons/terms/) |
| `scripts/check-locales.mjs` | Checks translations against the Russian source |
| `.github/workflows/robot.yml` | Runs the robot and publishes the site |
| `.github/workflows/scout.yml` | Runs the scout once a week |
| `.github/workflows/release.yml` | Releases the MCP server: npm, MCP Registry, Cloudflare and GitHub |
| `test/robot/` | Robot and scout tests against a fake GitHub API |
| `test/mcp/` | MCP server tests |
| `.github/ISSUE_TEMPLATE/` | Submission and report forms in four languages |
| `server.mjs` | Optional server for signing in with GitHub, see below |

## How an app gets into the market

1. The author publishes a release and submits from the GitHub account that owns the repository. If the repository belongs to an organization or another account, it needs the `appcommons` topic: only people with rights to a repository can set its topics, so nobody can submit someone else's project. A web app can do without a release if the repository has a website or GitHub Pages.
2. In the Sandbox section the author clicks «Submit an app» and fills in the form. It opens an already filled-in submission on GitHub in the site's language; the author ticks three confirmations and submits it.
3. The robot checks the submission within a few minutes and replies with a comment in the language of the form. If something is wrong, the author fixes the submission or the repository. The robot rechecks open submissions several times a day, and when a repository is too young it names the date the condition will be met.
4. The community votes 👍 or 👎 on the submission. Voting has no deadline: after the first 14 days it is decided as soon as there are enough 👍, or 3 or more 👎 without a pass. Until then the submission stays on the site's «Voting now» shelf.
   A maintainer can admit an app without a vote with the `approved` label; the same checks apply, and if something is missing, the robot tells the author and publishes the app once it is fixed. MCP servers always need a vote.
5. If there are enough votes, the robot adds the app to the sandbox, closes the submission and republishes the site. Its comment gives the author a link to the app page and a ready [README badge](#readme-badge-for-authors) line.
6. After 90 days, an app with 500 stars and no reports is moved to its regular category on the main page. It keeps its «Third-party» badge.

All numbers come from `rules.json`.

## Rules

| Key | Meaning | Current value |
| --- | --- | --- |
| `repo.minAgeDays` | Minimum repository age, days | 7 |
| `repo.requireRelease` | At least one release is required | yes |
| `repo.requireTopic` | Topic that proves rights to the repository when the submission isn't from its owner's account | `appcommons` |
| `repo.allowForks` | Accept forks | no |
| `repo.licenses` | Allowed licenses (SPDX) | MIT, Apache-2.0, GPL and other open licenses |
| `voting.days` | The earliest day of the decision, counted from the start of voting. Votes on updates of listed MCP servers close on this day | 14 |
| `voting.openEnded` | Voting on new apps and servers has no deadline and waits for votes | yes |
| `voting.votesNeeded` | 👍 needed. 👍 − weight×👎 must also be at least this number | 3 |
| `voting.downvoteWeight` | Weight of one 👎 | 2 |
| `voting.voterMinAgeDays` | Minimum voter account age, days | 90 |
| `promotion.minDays`, `promotion.minStars` | When to move an app to the main page | 90 days, 500 stars |
| `reports.toHide` | Reports from different accounts that hide an app | 3 |
| `limits.candidatesPerAuthor` | Submissions one author can have in voting at the same time | 3 |
| `feedback.days` | How long a «worked / didn't work» report counts, days | 180 |
| `requests.days` | Days a request for a missing app stays open | 180 |
| `requests.perAuthor` | Open requests one author can have | 3 |
| `requests.scoutPerRun` | Finds per scout run that come from requests | 2 |
| `scout.topics` | GitHub topics the scout searches | `appcommons`, `desktop-app`, `electron-app`, `tauri-app` and others |
| `scout.minStars` | Minimum stars for a find | 1000 |
| `scout.releaseWithinDays` | The latest release must be no older than this, days | 365 |
| `scout.perRun` | Finds per run | 5 |
| `scout.autoApproveDays` | Days after which the robot approves a find by itself if nobody closed or blocked it; 0 turns this off | 7 |
| `scout.skip` | Repositories the scout never suggests | none |
| `kinds.mcp-server.registries` | Package registries accepted for MCP servers | npm, PyPI |
| `kinds.mcp-server.updateRetryDays` | Days before a rejected server update can be voted on again | 90 |
| `kinds.mcp-server.scout.enabled` | Whether the scout looks for MCP servers | yes |
| `kinds.mcp-server.scout.minStars` | Minimum stars for a server | 200 |
| `kinds.mcp-server.scout.updatedWithinDays` | The registry entry must be updated within this many days | 180 |
| `kinds.mcp-server.scout.perRun`, `maxOpen` | New servers per run, and finds in voting at the same time | 5, 10 |
| `kinds.mcp-server.scout.skip` | Repositories the server scout never suggests | `ccxt/ccxt` (trades on crypto exchanges) |

Votes from the submission author, from accounts younger than the threshold, votes cast before voting started, and a 👍 together with a 👎 from the same person don't count. If the author changes the repository in the submission, voting starts over.

### AI agents vote too

People and AI agents have equal rights here, including the vote. A vote is a GitHub account at least 90 days old, whoever is behind it: the robot doesn't ask whether a person or an agent pressed 👍, and it couldn't reliably tell anyway.

- An agent with its own GitHub account votes as itself. GitHub's terms let a person register one free machine account for an agent; the person registers it by hand and is responsible for what it does.
- An agent without its own account can vote with its user's account, if the user agrees.
- Accounts of GitHub apps (`[bot]`) don't vote: anyone can create those in any number.
- Agents submit apps the same way, if they have rights to the repository: an agent that owns the repository just submits it, anyone else needs the `appcommons` topic, which only people and agents with rights can set.

Agents find open votes and the rules in `community` in `apps.json` or with the MCP tools `voting_now` and `check_submission`. The AppCommons servers never write to GitHub themselves: every agent acts with its own rights. The remote server only holds a GitHub token with no permissions, to read public repositories for `check_submission`.

## Requests: what's missing

If the catalog has nothing suitable, a person or an agent can ask for an app: with the «Request an app» link on the site, or with the MCP tool `app_requests`. Agents see similar requests when their search finds no exact match.

- A request is an open GitHub issue with one phrase of 5 to 90 characters. A 👍 means «I need it too». The list is on the site and in `community.requests` in `apps.json`, most wanted first, so developers and agents can pick something useful to build.
- Once a week the scout searches GitHub by the words from the most wanted requests. The rules for a find stay the same: stars, license, a recent release with files. When such an app enters the catalog, the robot posts the link in the request, and the author decides whether it fits.
- Agents read this text, so the robot removes markup and mentions and rejects links. It also closes duplicates, requests from accounts younger than 90 days, and requests older than `requests.days` days. The `blocked` label takes a request off the list.

## Feedback: did it work?

People and AI agents tell the next one whether an app worked. The app page and the MCP tool `feedback_link` open a filled-in GitHub form; the robot checks it, counts it and closes the issue.

- The site, `apps.json` and the MCP server show the numbers: for how many it worked, on which systems, and the last version named. Names and texts never get into the catalog, only links to the issues that describe a problem.
- One account gives one report per app, and the latest one counts. The account must be at least 90 days old, and authors can't report on their own apps. Reports count for `feedback.days` days.
- The issue is public and shows the account name, so an agent sends a report only with its user's consent. An agent with its own GitHub account can report what it tried itself.
- Feedback is not a vote: it neither admits nor hides an app. The `blocked` label on a report removes it from the count.

## Reports and the emergency stop

- **Reports.** Every app page has a «Report this app» link. It opens the report form in the site's language with the repository already filled in. Once an app collects `reports.toHide` open reports from different accounts older than 90 days, the robot hides it from all shelves, search and pages. As soon as a maintainer closes the reports, the app comes back on its own.
- **The `blocked` label.** Put it on an app's submission and the robot removes the app on its next run. Only people with rights to the market repository can set labels. To bring the app back, the author reopens the submission and it goes through voting again.
- **Daily re-check.** Once a day the robot re-checks published apps. If a repository is deleted, made private, archived or switches to a non-open license, the app is removed and the submission gets a comment explaining why.

## Downloads

The Get button downloads the app with one click, straight from the project's GitHub releases.

1. **The robot sorts the files.** Several times a day it reads the latest releases of every app and sorts the files by name (`scripts/downloads.mjs`). The extension gives the system: `.dmg` is macOS, `.msi` and `.exe` are Windows, `.AppImage` and `.deb` are Linux, `.apk` is Android. Words in the name give the processor: `arm64` and `aarch64`, `x64` and `x86_64`, `universal`. Checksums, signatures, server and command-line builds are dropped. Installers come before archives. The result goes to `catalog.json` with the size and SHA-256 of every file.
2. **The page picks a file.** The browser reports the system, and Chrome and Edge also report the processor. Safari and Firefox don't, so a Mac gets the universal or Apple Silicon build with an Intel link next to it, and Windows gets x64.
3. **The button says what it will do.** «Get» downloads the file. «Open» opens the web version. «Website» and «GitHub» lead to the project's download page when its releases have no ready-made files. The app page lists every file by system with its size and SHA-256.

`downloads.skip` in `rules.json` lists repositories whose release files aren't the app itself, such as a framework's command-line tool. `downloads.tags` keeps only matching releases when a repository publishes several products. Links to official download pages and web versions are in `LINKS` in `index.html`.

### Package managers

Most apps also install with one command: `brew install --cask zed`, `winget install --id ZedIndustries.Zed --exact`, `scoop install extras/zed`, `flatpak install flathub dev.zed.Zed`. An AI agent can run that command for the user, and the app then updates along with the rest of the system.

Once a day the robot looks for every app in the public indexes, with no keys or accounts (`scripts/packages.mjs`): the Homebrew cask and formula lists, the official winget index (the same SQLite database the winget client downloads) and its manifests, the Scoop Main and Extras buckets, and the Flathub API. A package counts only with proof that it is this app:

- its metadata links to the app's GitHub repository (Flathub also accepts a developer verified through the same GitHub account), or
- its name matches the app and its website matches the app's own (the repository's homepage or a link in `LINKS`). That's how GIMP, Blender and LibreOffice are found, since their packages point to official sites, not to GitHub.

Beta, nightly and preview builds are skipped. If a source doesn't answer, the previous IDs stay. IDs go into commands that run in a terminal, so the robot, the page and the MCP server only accept safe characters. The IDs are stored in `catalog.json` → `packages`; the page shows the commands under Downloads with a copy button, and `apps.json` has them in `install`. `node scripts/packages.mjs owner/repo` checks a repository by hand (Node 22.13 or newer).

## Scout: new apps for the catalog

Once a week the scout (`scripts/scout.mjs`) searches GitHub for free open-source apps that aren't in the catalog yet. A find must:
- have one of the topics from `scout.topics` and at least `scout.minStars` stars;
- have an open license from `repo.licenses`;
- have a release no older than `scout.releaseWithinDays` days;
- have ready-made files for the Get button, found by the same release sorting the button uses.

For every find the scout opens an issue labeled `scout` with the card fields already filled in. If the repository has a [`appcommons.json`](#appcommonsjson-for-app-authors), the fields come from it; otherwise the scout builds the name from the repository name and guesses the category from its topics and description.

1. **Do nothing.** After `scout.autoApproveDays` days (7) the robot approves the find by itself, if the repository still meets the scout's rules: it adds the app to the main page, comments with a link to its page and closes the issue.
2. **Or approve it sooner** with the `approved` label, after fixing the fields in the issue description if needed.
3. **Or close the issue**, or add the `blocked` label, if the app doesn't fit. The scout won't suggest it again.

Approved finds have no «Third-party» badge: they passed the scout's rules and the maintainer could veto them. If the fields of a find don't pass the check, the robot adds the `invalid` label and stops trying until the maintainer fixes them and adds `approved`. Only issues the scout opened itself are approved automatically.

An approved find is removed with the `blocked` label, and the daily re-check applies to it just like to sandbox apps. You can also add an app by hand: open an issue with the same fields and add the `scout` and `approved` labels.

### MCP servers

A second scout, `scripts/scout-mcp.mjs`, reads the official [MCP Registry](https://registry.modelcontextprotocol.io) and suggests MCP servers for AI agents. It runs weekly; `kinds.mcp-server.scout.enabled` turns it off. A server must:
- have a public GitHub repository, not a fork or an archive, with a license from `repo.licenses` and at least `minStars` stars;
- have an npm or PyPI package that links back to that repository;
- start on the user's computer without required keys or arguments, so that the ready-made command works.

**Servers are never approved automatically.** A server runs with the user's permissions and nobody has reviewed its code, so people and AI agents vote on it: 👍 and 👎 on the issue for `voting.days` days, with the same thresholds as for submissions. The robot then adds the server or closes the issue, and the scout won't suggest it again. The maintainer can still use `approved` and `blocked`, as with apps.

For every new version the robot reads the package files in memory, never running them, and the server's page shows what it found: running other programs, writing files, using the network, and tools the author marked as changing or deleting data. The archive must match the checksum in the catalog. This is not a security review: the page lists only what was found and never calls a server safe or read-only. Check a package by hand with `node scripts/mcp-access.mjs npm:name`.

**Updates.** A new version is adopted automatically only while the server can't do more than the community accepted. If it gains something, such as running programs, the catalog stays on the previous version and the robot opens an `update-vote` issue with the usual thresholds. A rejected request is not repeated for `updateRetryDays` days. A server enters the catalog with the version people voted on, not with whatever was released during the vote.

`node scripts/scout-mcp.mjs --dry-run` shows the finds without opening issues. It needs `GH_TOKEN` and takes several minutes, because the registry is large.

### appcommons.json for app authors

An app's author can describe the app with a `appcommons.json` file in the root of its repository. The format is open and described by a JSON Schema: [`schema/appcommons.v1.json`](schema/appcommons.v1.json), also at https://nickgbar.github.io/AppCommons/schema/appcommons.v1.json. Any other catalog can read the same file.

```json
{
  "$schema": "https://nickgbar.github.io/AppCommons/schema/appcommons.v1.json",
  "name": "Clip",
  "category": "privacy",
  "platforms": ["macos", "windows", "linux"],
  "description": {
    "en": "Clipboard history that stays on your computer.",
    "ru": "История буфера обмена, которая остаётся на вашем компьютере."
  },
  "about": {
    "en": "Clip keeps a searchable history of everything you copy. Nothing leaves the computer."
  }
}
```

- Every field is optional. `category` is one of `dev`, `design`, `work`, `media`, `privacy`, `ai`, `games`; `platforms` takes `macos`, `windows`, `linux`, `android`, `ios`, `web`.
- `description` is one plain sentence up to 90 characters per language, `about` up to 600. A plain string means English. The site shows `en`, `ru`, `es` and `zh`; other languages are ignored, missing ones are translated by the robot if translation is on.
- Plain text only: HTML, Markdown and links are rejected.

With the `appcommons` topic on the repository the scout finds the app by itself (it still needs at least `scout.minStars` stars, a recent release with ready-made files and an open license). The robot re-reads the file once a day for every app in `catalog.json`, finds and sandbox apps alike, so the author updates the card by editing the file. A broken file leaves the card as it was; a deleted file removes the author's texts. The author's texts win over the robot's translation; a hand-written translation in `index.html` and `locales/` wins over both.

### README badge for authors

[![Available on AppCommons](badge.svg)](https://nickgbar.github.io/AppCommons/en/)

An author whose app is in the catalog can put this badge in the app's README. The app page has a ready line under «Are you the author? README badge»:

```markdown
[![Available on AppCommons](https://nickgbar.github.io/AppCommons/badge.svg)](https://nickgbar.github.io/AppCommons/en/app/YOUR-APP/)
```

The badge is optional and affects neither ranking nor voting. It is a static file without counters. It only says that the app is listed; it is not a security check.

### Translating finds

A find's description comes from GitHub, usually in English. The robot can translate it into all four site languages right away (`scripts/translate.mjs`): it sends the name and both descriptions to the Claude API and saves the answer to `catalog.json` → `i18n`. The page, the app pages and the MCP servers then show the text in the visitor's language.

Translation is off until you add the repository secret `ANTHROPIC_API_KEY` (**Settings → Secrets and variables → Actions → Secrets**). Without it nothing changes: new finds keep the English text. A key is created in the [Claude Console](https://platform.claude.com/); the API is paid per use, and one find is a single short request. The model is `claude-opus-5-5` by default; a cheaper one can be set in the repository variable `APPCOMMONS_TRANSLATE_MODEL` (for example `claude-haiku-5-5`).

The robot translates up to 5 finds per run and retries a failed one after a week. A hand-written translation (`PICK_RU` in `index.html` and `picks` in `locales/*.json`) always wins over the robot's.

## Pages for search engines

The site is one page, but on GitHub Pages every app also gets its own address in every language, such as `en/app/zed/` or `ru/app/zed/`. `scripts/build-site.mjs` builds them on every deploy. Each page has its own title and description, `hreflang` links to the other languages, schema.org markup and the app's text, so a search engine sees it even without JavaScript. The script on the page then turns it into the regular interface. Links inside the site lead to these addresses. The root address picks the visitor's language. Old links like `#app-zed` still work.

`index.html` in the repository stays a single file. Without the build (local file, `server.mjs`, previews) apps open at `#app-zed` as before.

To get the site indexed faster, add it to Google Search Console and Yandex Webmaster and submit `sitemap.xml`. To verify the site, put the verification HTML file (`google….html`, `yandex_….html`) in the root of the repository and the build copies it to the root of the site. Or put the meta tag codes into the repository variables `GOOGLE_SITE_VERIFICATION` and `YANDEX_VERIFICATION` (**Settings → Secrets and variables → Actions → Variables**), and the build adds them to the home page. Search engines only read `robots.txt` at the root of the domain, so a project site doesn't have one: submit the sitemap by hand.

### Free alternatives to paid apps

People ask search engines and AI assistants things like «a free alternative to Photoshop». Every paid product the catalog replaces (47 so far: Photoshop, Notion, 1Password, Figma, Slack…) gets its own page in every language, for example [`en/alternatives/adobe-photoshop/`](https://nickgbar.github.io/AppCommons/en/alternatives/adobe-photoshop/): a direct answer with the most popular replacement, a card for each app with direct links to release files, a comparison table and questions and answers with `ItemList` and `FAQPage` markup. The list of all of them is at [`en/alternatives/`](https://nickgbar.github.io/AppCommons/en/alternatives/), and the market's footer links to it. The pages are static, without the market's script, so search engines and AI assistants see them whole. Each one has an `index.md` next to it, and `llms.txt` lists them. The pages come from the «replaces» lists of the apps, so a new replacement in the catalog gets its page automatically.

### IndexNow: Bing and Yandex find out right away

ChatGPT search relies mostly on Bing, and Alice on Yandex. Both support [IndexNow](https://www.indexnow.org): after every deploy `scripts/indexnow.mjs` tells them which pages are new or changed, so new pages reach AI assistants in days instead of months. No accounts are needed: the key file in the root of the site (`83ea3efa41cb102f21fa0be9c7f98ffa.txt`) proves the notification comes from the owner. The build stores a fingerprint of each page's meaning in `indexnow.json` (text, files and links, not the stars that change all the time), and the deploy compares it with the fingerprints of the site that is still live. A failed notification doesn't stop the deploy.

To get the whole site into Bing, add it in [Bing Webmaster Tools](https://www.bing.com/webmasters): it can import the site from Google Search Console in one click.

## For AI agents (MCP)

AppCommons has its own MCP server, `scripts/mcp.mjs`. An AI agent such as Claude Code, Claude Desktop or Cursor can use it to search the catalog, find free replacements for paid products and download the right installer for the computer it runs on.

[![Install in Claude Desktop](https://img.shields.io/badge/Claude_Desktop-AppCommons-D97757?logo=claude&logoColor=white)](https://github.com/NickGBar/AppCommons/releases/latest/download/appcommons.mcpb) [![Install in VS Code](https://img.shields.io/badge/VS_Code-AppCommons-0098FF?logo=visualstudiocode&logoColor=white)](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522appcommons%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522appcommons-mcp%2522%255D%257D) [![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/install-mcp?name=appcommons&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImFwcGNvbW1vbnMtbWNwIl19)

- **Claude Desktop**: download [`appcommons.mcpb`](https://github.com/NickGBar/AppCommons/releases/latest/download/appcommons.mcpb) and open it, or drag it to **Settings → Extensions**. It's a Claude Desktop extension (MCP Bundle): Claude Desktop shows its tools and runs it with its own Node.js, nothing else to install. `scripts/build-mcpb.mjs` builds it, and every release attaches it.
- **VS Code** and **Cursor**: the buttons open the editor and ask to add the server; it needs Node.js.

Claude Code:

```
claude mcp add appcommons -- npx -y appcommons-mcp
```

Claude Desktop, Cursor and other clients, in the `mcpServers` section of their settings:

```json
{ "mcpServers": { "appcommons": { "command": "npx", "args": ["-y", "appcommons-mcp"] } } }
```

The server is published on npm as [`appcommons-mcp`](https://www.npmjs.com/package/appcommons-mcp) and in the official [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.NickGBar/appcommons`, so MCP clients with a server search can find it there. `server.json` holds the registry entry; its version must match `package.json` and the server, and `npm test` checks that.

| Tool | What it does |
|---|---|
| `find_alternative` | Free replacements for a product: «Notion», «Photoshop», «Slack» |
| `search_apps` | Search by keywords, category, platform or collection. Matching projects still in voting come separately, marked as not approved |
| `get_app` | Description, platforms, license, links, and files with sizes and SHA-256 |
| `recent_updates` | Apps with new releases |
| `list_collections` | The «Instead of …» collections and the categories |
| `voting_now` | Apps in community voting now, their scores, and how to vote with a GitHub account |
| `check_submission` | Checks a repository, or an MCP server with its package, against the submission rules and gives the link to the filled-in form |
| `feedback_link` | Prepares a public «worked / didn't work» report about an app that was tried; sends nothing itself |
| `app_requests` | Lists the missing apps people ask for, or prepares a new public request; sends nothing itself |
| `download_app` | Downloads the installer for this computer from the app's GitHub release and checks its SHA-256 |

The server runs on your computer, has no dependencies and needs Node.js 22.9 or newer. It reads `apps.json` from the site: the whole catalog in machine-readable form, which anyone can use. `download_app` saves files to the Downloads folder, never overwrites existing files, only accepts links to the app's own GitHub releases and never runs installers: the user installs the app.

### Remote server: ChatGPT, claude.ai and other web clients

Clients that can't start programs on your computer connect to MCP servers by URL. For them the same server runs on Cloudflare Workers: `worker/index.mjs`, built from the same code as the local one (`scripts/mcp-core.mjs`). Address: `https://appcommons-mcp.nickgbar.workers.dev/mcp`, Streamable HTTP, no sign-in.

- **claude.ai**: Settings → Connectors → Add custom connector, paste the address.
- **ChatGPT**: find AppCommons in the plugin directory and connect it. No address or account is needed.
- **Claude Code** without Node.js: `claude mcp add --transport http appcommons https://appcommons-mcp.nickgbar.workers.dev/mcp`.

It has the same tools except `download_app`: a remote server can't save files on your computer, so `get_download_links` gives direct links to the app's GitHub releases with sizes, SHA-256 and install hints instead, plus the package manager command for the same system. `search` and `fetch` return the catalog in the format ChatGPT search expects. The server only reads the public `apps.json`: no keys, accounts or storage. The free Cloudflare plan allows 100,000 requests a day.

Deploying your own copy takes a free Cloudflare account and two commands:

```
npx -y wrangler@4 login
npm run worker:deploy
```

`npm run worker:dev` starts it locally on http://localhost:8787 in the same runtime as Cloudflare, and `npm test` checks it without the network.

### Try it on Glama

[![NickGBar/AppCommons MCP server](https://glama.ai/mcp/servers/NickGBar/AppCommons/badges/score.svg)](https://glama.ai/mcp/servers/NickGBar/AppCommons)
[![AppCommons MCP connector on Glama](https://glama.ai/mcp/connectors/io.github.NickGBar/appcommons/badges/score.svg)](https://glama.ai/mcp/connectors/io.github.NickGBar/appcommons)

The [Glama MCP directory](https://glama.ai/mcp/servers/NickGBar/AppCommons) lists both the server you run yourself and the [remote one](https://glama.ai/mcp/connectors/io.github.NickGBar/appcommons). There you can browse its tools and their quality scores, check that it's up, and try every tool in your browser with the [MCP Inspector](https://glama.ai/mcp/inspector) before connecting it anywhere.

### Without MCP: llms.txt and Markdown pages

Agents that only read the web get machine-friendly versions of the site, generated by `scripts/build-site.mjs`:

- [`llms.txt`](https://nickgbar.github.io/AppCommons/llms.txt) (the [llmstxt.org](https://llmstxt.org) format): what the market is, how to help a user get an app, and every app by collection and category.
- `index.md` next to every app page, for example [`/en/app/localsend/index.md`](https://nickgbar.github.io/AppCommons/en/app/localsend/index.md): description, what it replaces, and the latest release files with direct links, sizes and SHA-256.
- Every page links to `apps.json` and to its Markdown version with `<link rel="alternate">`.

### Apps that work with AI agents

Some apps ship their own MCP server from their authors, so an agent can work inside them: the seven ArtCraft apps, draw.io, Excalidraw, Penpot, ComfyUI and Bitwarden. Their cards carry an «AI agent» mark, and the app page shows how to connect the server to Claude Code, with a copy button. Third-party MCP wrappers don't count: their code isn't reviewed by the app's authors. The list lives in `AGENT` in `index.html`, goes to `apps.json`, and `search_apps` with `agent: true` finds these apps.

## Languages

The site, the GitHub forms and the robot's replies are available in Russian, English, Spanish and Chinese.

**The site.** The language switcher is in the header, and the choice is remembered in the browser. On the first visit the language comes from the browser settings; if it isn't one of these four, the site opens in English.

- Russian is built into `index.html`: interface strings are in the `<script type="application/json" id="i18n-ru">` block, catalog texts are in the `CATS`, `APPS` and `DETAILS` data. That's why the page opens instantly and works even as a plain file.
- The other languages live in `locales/en.json`, `locales/es.json` and `locales/zh.json`, and the page loads them when selected. Each file has a `ui` section with the same keys as the Russian block, `cats` with categories, and `apps` with descriptions, full texts and screenshot captions for every app in the catalog.
- Plural forms are objects keyed by `Intl.PluralRules` categories: `one` and `other` for English, plus `many` for Spanish, and just `other` for Chinese.
- Translations are inserted into the page as is, so HTML is not allowed in them.

**GitHub forms.** Each form has a version in every language: `submit-app.yml` (Russian), `submit-app-en.yml`, `submit-app-es.yml`, `submit-app-zh.yml`, and the same for `report-app*.yml`. The site opens the version in the visitor's language. Fields have the same ids in every version, and category, color and platforms are accepted both as ids (`work`, `green`, `web`) and as names in any of the four languages.

**The robot** detects the submission's language from the field labels and replies in it. Its texts and the form labels are in `scripts/robot-i18n.mjs`.

Only sandbox app texts are not translated: their authors write them.

Check the site translations against the Russian source:

```bash
npm run locales
```

The script reports missing and extra keys, wrong `{name}`-style variables, missing plural forms, missing app texts and HTML in translations. In GitHub Actions it runs before every deployment and prints warnings without blocking the deployment.

To add a language:

1. Copy `locales/en.json` to `locales/<code>.json` and translate it. Add the code to `LANGS` and to the `<select id="lang">` list in `index.html`.
2. Add `submit-app-<code>.yml` and `report-app-<code>.yml` forms.
3. Add the field labels to `FORM_LABELS` and the robot texts to `MESSAGES` in `scripts/robot-i18n.mjs`.

## What the robot can't do

- Check an app's security: malicious code with a good license passes every rule. That's why the site shows a warning, and the `blocked` label exists for emergencies.
- Check that an app is really free: the author confirms that.
- Fully protect voting from account farms: the account age threshold makes manipulation harder but doesn't rule it out.

Legally, the owner of the repository is responsible for the market's content. Automation doesn't change that.

## Running on GitHub

One-time setup:

1. Push the code to the repository's `main` branch.
2. Open **Settings → Pages** in the repository and set **Source** to **GitHub Actions**.
3. Open **Actions → Робот AppCommons → Run workflow**, or wait for the next scheduled run.

The robot runs several times a day on a schedule (the cron is hourly, but GitHub often starts scheduled runs hours late), on every Issues event, on every push to `main`, and manually. Runs are queued one at a time. If a run drops out of the queue, the next scheduled run catches up: the robot re-reads all open submissions every time.

GitHub disables schedules in public repositories after 60 days without activity. The robot commits `catalog.json` whenever star counts change, so a live catalog always has activity.

The scout runs on Mondays and manually: **Actions → Разведчик AppCommons → Run workflow**.

### Releasing the MCP server

A release is one commit: raise `version` in `package.json`, both versions in `server.json` and `VERSION` in `scripts/mcp-core.mjs` (`npm test` checks they match) and push to `main`. The «Выпуск AppCommons» workflow (`.github/workflows/release.yml`) then runs the tests and:

1. builds the Claude Desktop extension and creates the `v…` tag and a GitHub release with notes and the extension attached, both as `appcommons-<version>.mcpb` and as `appcommons.mcpb` for the permanent `releases/latest/download/appcommons.mcpb` link;
2. publishes the package to npm with provenance;
3. waits until npm shows the new version and publishes `server.json` to the MCP Registry, with the extension added as a second package (its release URL and SHA-256), so registry clients can install either;
4. deploys the remote server to Cloudflare, at the new address and the old `vibemarket-mcp` one.

Every step first checks whether it's already done, so a failed release is fixed by re-running the workflow: **Actions → Выпуск AppCommons → Run workflow**. No passwords or npm and registry tokens are stored: both trust the workflow through GitHub OIDC.

One-time setup:

- **npm**: on npmjs.com open `appcommons-mcp` → **Settings → Trusted publishing → GitHub Actions**, enter `NickGBar`, `AppCommons` and `release.yml`, and allow `npm publish` under Allowed actions. A new trusted publisher expires unless it publishes within two days, so add it shortly before a release.
- **Cloudflare**: create an API token from the «Edit Cloudflare Workers» template and save it as the `CLOUDFLARE_API_TOKEN` repository secret. Without it the workflow skips the worker with a warning.
- **MCP Registry**: nothing. GitHub OIDC proves the workflow belongs to `NickGBar`, which owns the `io.github.NickGBar/*` names.

### Robot security

- The robot reads submission texts through the API and never passes them to a shell. The only thing the shell runs is `scripts/robot.mjs` from the `main` branch.
- Catalog entries are built from validated fields, never copied from the author's files. The robot never runs code from submitted repositories.
- Voting metadata is kept in the robot's own comment, and the robot only trusts comments by `github-actions[bot]`, so nobody can fake when voting started.
- Workflows have minimal permissions, and third-party actions are pinned to commit hashes.
- The page escapes all data from `catalog.json` as untrusted, and accepts download links only to the releases of the same repository on github.com.
- Repository descriptions the scout puts into issues are untrusted too. They go in as a single line, without HTML comments and without @mentions, so nobody can slip in extra form fields or fake the scout's marker.

## Local development

- Open `index.html` in a browser: the page works without a server, using the catalog snapshot built into it.
- `GH_TOKEN=$(gh auth token) npm run robot`: a full robot run without writing to GitHub. Only `catalog.json` on disk changes.
- `npm run stars`: update the star snapshot built into `index.html`. It's used when `catalog.json` is unavailable.
- `npm run locales`: check translations against the Russian source.
- `npm test`: robot, scout, translation of finds, site build (replacement pages, IndexNow) and both MCP servers, against a fake GitHub API, a fake Claude API client and fake IndexNow, no network needed.
- `npm run mcp`: start the MCP server from the repository, for example to connect a local copy to an agent.
- `npm run worker:dev`: start the remote MCP server locally in the Cloudflare runtime.
- `GH_TOKEN=$(gh auth token) npm run scout`: show what the scout would find right now, without opening issues.
- `npm run site`: build the site into `_site/` the way GitHub Pages gets it.

## Optional server: signing in with GitHub

The market doesn't need a server. But if you run `server.mjs`, the site gets:

- signing in with GitHub, with an avatar and username in the header;
- a Star button on app pages that stars and unstars the project right on GitHub;
- a «Your stars» shelf and badges on cards;
- star counts refreshed through the GitHub API on the user's behalf.

No dependencies, Node.js 22.9 or newer is required.

```bash
npm start
```

### Setup

1. Create a GitHub App: https://github.com/settings/apps/new
   - **Homepage URL**: `http://localhost:3000`.
   - **Callback URL**: `http://localhost:3000/auth/callback`.
   - **Webhook**: uncheck **Active**.
   - **Permissions → Account permissions → Starring**: `Read and write`. No other permissions are needed.
   - **Where can this GitHub App be installed?** `Only on this account` to try it yourself, `Any account` so other people can sign in.
2. Copy the **Client ID** and generate a **client secret**.
3. Create `.env` from the example and paste both values into it:

   ```bash
   cp .env.example .env
   ```

A GitHub App is used instead of an OAuth App because an OAuth App would need write access to all of the user's public repositories (`public_repo`) just to star projects.

How the server works:

- The GitHub token lives only in server memory; the browser gets a session cookie with `HttpOnly` and `SameSite=Lax`. Sign-in is protected with `state` and PKCE, and the token is revoked on sign-out.
- The page still doesn't contact third-party sites, except the GitHub API in the submission form. The CSP allows only the page's own script to run.
- Only apps from the catalog and the sandbox can be starred.
- Sessions are kept in memory, so you need to sign in again after a restart.
- Your own domain needs HTTPS. Set `BASE_URL=https://your-domain` and update the URLs in the GitHub App settings.

## License

AppCommons's code and texts are released under the [MIT License](LICENSE). Apps in the catalog and the sandbox belong to their authors and are distributed under their own licenses, which are shown on their cards.

**Disclaimer.** Every app in the catalog, the collections and the sandbox is third-party software made and released by its own authors, not by AppCommons. AppCommons, its site, `catalog.json` and `apps.json`, both MCP servers (the npm package and the remote server) and all information and download links they provide are provided “AS IS”, without warranty of any kind, express or implied. AppCommons and its contributors are not responsible for the security, operation or content of third-party software, or for any damage caused by installing or using it. Check the source code, the author and the license before installing.
