# Browser tests

Playwright tests that load the built front end in Chromium from the real app. The
app runs without a window, with a scratch `HOME` and a copy of the fixture
database, so nothing is mocked.

```sh
npm --prefix gui ci
gui/node_modules/.bin/playwright install chromium   # once
sh e2e/browser/run.sh
```

`run.sh` builds the front end and the release binary, starts the app, runs the
tests, and stops the app. `KEEP_TMP=1` keeps the scratch folder with the app's
logs. Test output goes to `e2e/browser/test-results/`.

The tests check that the sidebar shows the fixture data, that nothing throws, and
that the command palette, New Session, Settings and Digest open. They do not test
the native window, which uses WebKit.

`sh e2e/dev-server/run.sh` runs a second, smaller set against the vite dev server
(`npm --prefix gui run dev`), which has fixture data and needs no app.
