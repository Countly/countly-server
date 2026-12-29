# CLAUDE.md - Countly Server

Countly is a plugin-based product analytics platform. This is the legacy server: Node.js 22+ (26 by default), MongoDB, and a Vue 2 / Element UI / Backbone dashboard. It runs as two processes, the API (`api/api.js`, port 3001, which also runs the jobs) and the dashboard (`frontend/express/app.js`, port 6001). There is no ClickHouse, Kafka, ingestor, aggregator or separate job server here; those belong to the newer platform.

## Quick Commands

```bash
# Run from source (needs MongoDB, npm install, the config files below and npx grunt dist-all)
node api/api.js
node frontend/express/app.js

npx grunt dist-all           # Rebuild all static assets (required after JS changes)
npx grunt locales            # Rebuild locale files
npx grunt sass               # Compile SCSS only

# Lint
npm run lint                 # Whole repository, as CI does
countly plugin lint name     # One plugin (lintfix to fix)
countly shellcheck           # All shell scripts

# Tests
npx mocha --exit test/unit-tests/<file>.js   # One unit test file; most need no server or database
countly plugin test name     # One enabled plugin, against a running server with a global admin
npm test                     # Everything; needs a prepared server, see test/README.md
```

`countly` is the installed CLI (`bin/commands/countly.sh`); it only exists on a machine where the server was installed. Without it, `countly plugin test name` is `node bin/commands/scripts/plugin.js test name`. See `test/README.md`.

A new checkout has no config files. Copy these samples: `api/config.sample.js` and `frontend/express/config.sample.js` to `config.js` beside them, `plugins/plugins.default.json` to `plugins/plugins.json`, and `frontend/express/public/javascripts/countly/countly.config.sample.js` to `countly.config.js` beside it. `.vscode/devsetup.sh` does this only in a new clone of `master` that it makes itself, not in the current checkout.

## Critical Security Rules

1. **Every API endpoint validates rights** with `validateRead`, `validateCreate`, `validateUpdate` or `validateDelete` from `api/utils/rights.js` (`validateGlobalAdmin` for server-wide actions).

2. **Every query on a collection shared between apps includes `app_id`**, writes above all. The validators only prove rights on the `app_id` in the request, so an `_id` alone lets a member reach another app's document:
   ```javascript
   db.collection("items").deleteOne({_id: id, app_id: params.app_id + ""});
   ```
   Per-app collections (`'mydata' + appId`) are scoped by their name instead; build it from the validated `params.app_id`.

3. **Cast user input to strings before using it for authentication** (`params.username + ""`). The API process turns parsed body fields into scalars, but the dashboard process parses JSON bodies as they are, so `{"$ne": 1}` can arrive as an object there. The same goes for anything the API parses itself, such as `params.qstring.args`.

4. **Use `spawn` with an argument array, never `exec` with a built string.** ESLint catches `exec` with a built string (`security/detect-child-process`), but not `execSync` or `spawn` with `shell: true`; the rule covers those too.

5. **Never put user data in `v-html`.** `common.returnOutput()` escapes HTML in its strings, so API data reaches the dashboard already escaped and `{{ }}` escapes it a second time. When entities such as `&amp;` show up, decode the value with `countlyCommon.unescapeHtml` and render it as text, never with `v-html`.

6. **Validate user-supplied Mongo queries: reject, never strip.** Any query or filter that comes from a request and reaches `find`/`aggregate`/`update`/`delete` is checked at the endpoint where it is first parsed, not inside deep helpers or the `/drill/preprocess_query` hook. It runs exactly as submitted or the request gets a `400`.
   ```javascript
   // query from a request param, string or object
   var parsed = common.parseUserQuery(params.qstring.query);
   if (parsed.error) {
       log.d("Rejected user query" + common.reqInfo(params) + ": " + parsed.error);
       return common.returnMessage(params, 400, parsed.error);
   }
   // run parsed.query as is

   // already parsed (EJSON in dbviewer, or nested in a saved payload)
   var badOp = common.findUnsafeMongoOperator(parsedQuery);
   if (badOp) {
       var error = common.unsafeQueryError(badOp);
       log.d("Rejected user query" + common.reqInfo(params) + ": " + error);
       return common.returnMessage(params, 400, error);
   }
   ```
   `$expr` is allowed; `$where`, `$function` and `$accumulator` are rejected at any depth, also inside `$expr`. Log at the call site with the file's `log` and `common.reqInfo(params)`, which leaves out the api_key. Do not pass `params` into `parseUserQuery` and do not log inside it.

## File Locations

| What | Where |
|------|-------|
| Plugin code | `plugins/<name>/api/api.js` |
| Vue views | `plugins/<name>/frontend/public/javascripts/countly.views.js` |
| Templates | `plugins/<name>/frontend/public/templates/` |
| Localization | `plugins/<name>/frontend/public/localization/<name>.properties` |
| Tests | `plugins/<name>/tests.js` or `plugins/<name>/tests/index.js` |

## Creating API Endpoints

```javascript
var plugins = require('../../pluginManager.js');
var common = require('../../../api/utils/common.js');
const { validateRead } = require('../../../api/utils/rights.js');

const FEATURE_NAME = 'myfeature';

// Makes the feature available in member permissions
plugins.register("/permissions/features", function(ob) {
    ob.features.push(FEATURE_NAME);
});

plugins.register("/o/myfeature", function(ob) {
    var params = ob.params;
    validateRead(params, FEATURE_NAME, function() {
        var validation = common.validateArgs(params.qstring, {
            'id': { 'required': true, 'type': 'String' }
        }, true);
        if (!validation.obj) {
            common.returnMessage(params, 400, 'Error: ' + validation.errors);
            return;
        }
        common.db.collection('mydata').findOne(
            {_id: validation.obj.id, app_id: params.app_id + ""},
            function(err, result) {
                common.returnOutput(params, result || {});
            }
        );
    });
    return true;
});
```

The handler must return something truthy (`true` or a promise) when it takes the request. Otherwise the API also answers `400 Invalid path`.

## Creating Vue Components

```javascript
var MyComponent = countlyVue.views.create({
    template: countlyVue.T("/myplugin/templates/main.html"),
    mixins: [countlyVue.mixins.auth(FEATURE_NAME)],
    methods: {
        refresh: function() {
            // Called by the dashboard's periodic refresh
        }
    }
});

app.route('/dashboard/myfeature', 'myfeature', function() {
    this.renderWhenReady(new countlyVue.views.BackboneWrapper({ component: MyComponent }));
});
```

## MongoDB Patterns

Always pass a projection when you need only some fields. For documents read or written on every request, use the batchers instead of direct calls:

```javascript
common.readBatcher.getOne("collection", {_id: id}, projection, callback);  // cached read
common.writeBatcher.add("collection", id, {$inc: {count: 1}});             // merged writes, upserts by default
```

## Plugin Lifecycle Hooks

A plugin that stores data per app or per user must handle these. App hooks pass `ob.appId`; user hooks pass `ob.app_id`.

```javascript
plugins.register("/i/apps/create", function(ob) {
    common.db.collection('mydata' + ob.appId).createIndex({"field": 1}, function() {});
});

plugins.register("/i/apps/delete", function(ob) {
    common.db.collection('mydata' + ob.appId).drop(function() {});
});

plugins.register("/i/app_users/delete", function(ob) {
    common.db.collection("mydata" + ob.app_id).deleteMany({uid: {$in: ob.uids}}, function() {});
});
```

Also handle:
- `/i/apps/reset` and `/i/apps/clear_all`: delete all of the app's data and recreate the indexes.
- `/i/apps/clear`: delete only data older than `ob.moment`. Do not share a handler with the two above.
- `/i/app_users/export`: add the user's data to the export.
- `/i/device_id`: two users were merged; move data from `ob.oldUser.uid` to `ob.newUser.uid`. Return the promise: the merge is retried later only when a returned promise rejects, so the handler must be safe to repeat.

`CODING_GUIDELINES.md` has examples for most of these.

Record create, update and delete actions with `plugins.dispatch("/systemlogs", {params, action, data})` and add a `systemlogs.action.<action>` string.

## CSS/Styling

- SCSS, BEM naming with the `cly-vue-` prefix
- Bulma classes use the `bu-` prefix
- Use `@use`, never `@import`

## Detailed Documentation

- `CODING_GUIDELINES.md` - Full development standards
- `docs/SECURITY.md` - Security requirements
- `docs/VUEJS_GUIDELINES.md` - Vue patterns
- `docs/CSS_STYLE_GUIDE.md` - SASS/BEM conventions
- `docs/UI_TESTING.md` - Cypress testing
- `test/README.md` - Test suite documentation
- `plugins/empty/` - Sample plugin structure
