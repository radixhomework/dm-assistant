# offline-shell Specification

## Purpose

Makes DM Assistant an installable PWA whose shell opens without a network: the application can be installed from the browser, its page survives a lost connection, and no world data is kept on the device by the offline cache.

## Requirements

### Requirement: Installable application
The application SHALL be installable from the browser. Its build SHALL carry a web manifest, served by the application process from the same origin as the shell, naming the application, its icons, the start page, a standalone display and the background and theme colors of the inherited visual theme. The page SHALL reference the manifest.

#### Scenario: Browser offers the installation
- **WHEN** a visitor opens the application in a browser that supports web app installation
- **THEN** the browser offers to install it, and the installed application opens in its own window from the start page

#### Scenario: The manifest is served by the single door
- **WHEN** a client requests the web manifest
- **THEN** the application process answers it with a success status and a JSON content type, and no other origin is involved

### Requirement: Shell available offline
After the shell has been loaded once with the network up, the application SHALL open without a network: the page, its scripts, styles, icons and fonts SHALL be served from the browser's offline cache. Every application route SHALL resolve to that page. In that state the application SHALL display that it is not answering and offer to retry, and SHALL NOT display a blank page or the browser's own error page.

#### Scenario: Offline reload
- **WHEN** a visitor who has already opened the application reloads any application route while the device has no network
- **THEN** the application page is displayed, saying that the application is not answering, with a way to retry

#### Scenario: Retry once the network is back
- **WHEN** the visitor presses Retry and the network is back
- **THEN** the application leaves the not-answering state and proceeds as it does online

#### Scenario: Theme fonts offline
- **WHEN** the application is displayed offline
- **THEN** its text uses the theme's fonts, not the browser's defaults

### Requirement: No world data in the offline cache
The application's offline cache SHALL store nothing from `/api` and `/mcp`. Requests under those paths SHALL always go to the network, and SHALL fail as network failures when it is gone.

#### Scenario: An API call offline
- **WHEN** the application is offline and calls an endpoint under `/api`
- **THEN** the call fails as a network failure and no stored answer is returned

#### Scenario: Nothing under the API paths is precached
- **WHEN** the build output's offline cache inventory is inspected
- **THEN** it lists no path under `/api` or `/mcp`

### Requirement: A new version takes effect between sessions
The application SHALL check for a new deployed version of the shell. A new version SHALL NOT be applied under a tab that is open; once a tab of the application has discovered it, it SHALL be served at the first start of the application that finds no tab open. When no tab is open while the new version is deployed, the next start SHALL display the version it has, discover the new one, and the new one SHALL be served at the following start.

#### Scenario: An edit survives a deployment
- **WHEN** a new version is deployed while a tab of the application is open with an edit in progress
- **THEN** the tab is not reloaded and the edit is not lost

#### Scenario: The next start gets the new version
- **WHEN** an open tab of the application discovers a new version, every tab is then closed, and the application is opened again
- **THEN** the new version of the shell is displayed

#### Scenario: The application was closed during the deployment
- **WHEN** a new version is deployed while no tab of the application is open, and the application is then opened, closed and opened again
- **THEN** the first start displays the previous version, and the second the new one
