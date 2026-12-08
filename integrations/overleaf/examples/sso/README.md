# Shared library account example

Production: use PRODUCTION.md and Claude's private TLS/disposable-library stage. Sign in as a library admin/editor-pro/editor, open Writer and create a project. No separate Writer password or first-admin file exists. A library user/visitor is denied. Native project sharing remains explicit; a library editor does not inherit another person's private writing project. A disabled/disallowed account loses access within five minutes, including an existing socket. Ordinary library logout/lock is not global Writer logout in v1.

The deterministic native acceptance is restricted to the Codex18319/18320 fixture, not184xx or the owner trial. It uses Claude's exact62ef145c API source without merging shared files. With the tools/source described in NATIVE.md, create an isolated git archive of62ef145c under /tmp/writer-sso-source.XXXXXX, link only web/node_modules from the trusted checkout, and write that source path to the private fixture runtime's sso-source-path.txt. Then:

```sh
# Each foreground fixture runs in its own terminal; stop by its exact PID/Ctrl+C.
node integrations/overleaf/tests/sso-library-fixture.mjs /absolute/writing-native-runtime
node integrations/overleaf/tests/sso-native-runtime.mjs start /absolute/writing-native-runtime /absolute/overleaf-writing-upstream
CHROMIUM_PATH=/absolute/chrome node integrations/overleaf/tests/sso-native.mjs /absolute/writing-native-runtime
node integrations/overleaf/tests/sso-native-runtime.mjs health /absolute/writing-native-runtime /absolute/overleaf-writing-upstream
```

Use the pinned Node24.18.1; prepare/check first and retain the matching /writer/ frontend build. The library fixture writes only synthetic private0600 credentials and disables model/agent paths. It removes its private state/data on shutdown. The browser test proves real library issue/redeem, native session regeneration/unique users and admin roles, password-route closure, source save/reload/History/compile/PDF, CSRF/project privacy, existing-socket/account revocation and phone layout. It soft-deletes its exact synthetic projects through native APIs; native deleted-project/history/user retention is normal fixture data. Do not copy these accounts, browser state or secrets into production. Native editor replacement retains its final empty line; the fixture asserts that exact source behavior.
