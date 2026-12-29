# Security Guidelines

This document outlines security requirements and best practices for Countly Server development. All contributors must follow these guidelines to ensure the security of the platform.

## Table of Contents
- [API Endpoint Security](#api-endpoint-security)
- [Cross-App Operation Security](#cross-app-operation-security)
- [XSS Prevention](#xss-prevention)
- [MongoDB Injection Prevention](#mongodb-injection-prevention)
- [File Upload Security](#file-upload-security)
- [Command Line Security](#command-line-security)
- [CSV Injection Prevention](#csv-injection-prevention)
- [Brute Force Prevention](#brute-force-prevention)

---

## API Endpoint Security

All API endpoints (except special cases) **must be secured** using validation methods from `api/utils/rights.js`.

### Available Validation Methods

| Method | Purpose | Required Params |
|--------|---------|-----------------|
| `validateUser` | Verify user exists | `api_key` or `auth_token` |
| `validateRead` | Check read permission on feature | `api_key`, `app_id` |
| `validateCreate` | Check create permission on feature | `api_key`, `app_id` |
| `validateUpdate` | Check update permission on feature | `api_key`, `app_id` |
| `validateDelete` | Check delete permission on feature | `api_key`, `app_id` |
| `validateGlobalAdmin` | Check global admin status | `api_key` |
| `dbUserHasAccessToCollection` | Check collection-level access; calls back with a boolean | a validated `params.member`, collection name, optional `app_id` |

A plugin's own feature name has to be registered through the `/permissions/features` event, or it cannot be granted to members.

### Usage Examples

```javascript
const { validateRead, validateUpdate, validateDelete, validateGlobalAdmin } = require('../../../api/utils/rights.js');

// Read permission check
plugins.register("/o/myfeature", function(ob) {
    var params = ob.params;
    validateRead(params, 'myfeature', function() {
        // User has read access to this feature for the app
        common.returnOutput(params, data);
    });
    return true; // the request is handled; without it the API also answers 400 "Invalid path"
});

// Write permission check
plugins.register("/i/myfeature/update", function(ob) {
    var params = ob.params;
    validateUpdate(params, 'myfeature', function() {
        // User has update permission
        performUpdate(params);
    });
    return true;
});

// Global admin check (no app context)
plugins.register("/i/admin/settings", function(ob) {
    var params = ob.params;
    validateGlobalAdmin(params, function() {
        // User is a global administrator
        updateGlobalSettings(params);
    });
    return true;
});
```

### Collection-Level Access

For endpoints that expose entire collections (like data export):

```javascript
const { validateRead, dbUserHasAccessToCollection } = require('../../../api/utils/rights.js');

validateRead(params, 'core', function() {
    dbUserHasAccessToCollection(params, params.qstring.collection, function(hasAccess) {
        if (hasAccess) {
            exportData(params);
        } else {
            common.returnMessage(params, 401, 'User does not have access to this collection');
        }
    });
});
```

---

## Cross-App Operation Security

**Critical**: All edit/delete operations must verify the resource belongs to the authorized app.

### ❌ Insecure Pattern

```javascript
// DANGEROUS: User can manipulate resources from other apps
validateDelete(params, 'cohorts', function() {
    db.collection("cohorts").deleteOne({_id: params.qstring.id});
});
```

An attacker could:
1. Get delete permission for App A
2. Provide a cohort ID from App B
3. Delete App B's cohort without authorization

### ✅ Secure Pattern

```javascript
// SAFE: Verify resource belongs to authorized app
validateDelete(params, 'cohorts', function() {
    db.collection("cohorts").deleteOne({
        _id: params.qstring.id, 
        app_id: params.app_id + ""  // Cast to string for consistency
    });
});
```

This applies to all operations:
- `deleteOne` / `deleteMany`
- `updateOne` / `updateMany`
- `findOneAndUpdate` / `findOneAndDelete`

---

## XSS Prevention

### Backend (API)

The standard output methods escape strings inside the returned object or array. A bare string passed to `returnOutput` is not escaped.

```javascript
common.returnOutput(params, data);              // escapes " & ' < >
common.returnMessage(params, 200, 'Success');   // only escapes strings that contain < or >
```

`returnOutput` skips escaping when its third argument, `noescape`, is true. Never set it from request input.

For custom output, use the built-in escape function. Without the second argument, a string that has no `<` or `>` is returned unchanged, quotes included, which is not safe inside an HTML attribute:

```javascript
var safeString = common.escape_html(unsafeString, true); // escapes " & ' < >
```

### Frontend

**Render data as text**; Vue escapes it:

```html
<span>{{ userInput }}</span>
```

Strings that came through `returnOutput` are already escaped, so `{{ }}` escapes them a second time and entities such as `&amp;` become visible. Decode them first with `countlyCommon.unescapeHtml(value)` and render the result as text.

**Never use v-html with user input, or with a value that went through `unescapeHtml`**:

```html
<!-- ❌ DANGEROUS: XSS vulnerability -->
<div v-html="userProvidedContent"></div>
```

### Manual Sanitization

```javascript
// Frontend sanitization
var sanitized = countlyCommon.encodeHtml(userInput);

// Test inputs to verify XSS protection
var testString = "<script>'&&&'</script>";
// Should display exactly as: <script>'&&&'</script>
```

---

## MongoDB Injection Prevention

The driver does not build queries from strings, but a request can still change what a query means by sending an object where a value is expected.

### The Vulnerability

```javascript
// User submits: {"username": "admin", "password": {"$ne": 1}}
var params = {
    username: "admin",
    password: {"$ne": 1}  // Matches any password not equal to 1
};

db.collection("members").findOne(params, function(err, user) {
    if (!err && user) {
        // ATTACKER AUTHENTICATED without knowing password!
    }
});
```

### Prevention

**Always cast authentication credentials to strings**. The API process turns parsed body fields into scalars (`common.asRequestScalar`), but the dashboard process (`frontend/express/app.js`) parses JSON bodies as they are, so objects arrive there unchanged. Values you parse yourself with `JSON.parse` are not covered either.

```javascript
// ✅ Safe: Force string type
params.username = params.username + "";
params.password = params.password + "";

db.collection("members").findOne({
    username: params.username,
    password: params.password
}, function(err, user) {
    // Now safe from object injection
});
```

**When an endpoint accepts a whole query, validate it with the `common` helpers and reject it if it is unsafe.** Do this where the query is first parsed. The query runs exactly as submitted or the request is rejected with `400`; it is never modified. Normal operators such as `$in` and `$expr` are allowed; `$where`, `$function` and `$accumulator` are rejected at any depth.

```javascript
// A query from a request parameter, JSON string or object
var parsed = common.parseUserQuery(params.qstring.query);
if (parsed.error) {
    log.d("Rejected user query" + common.reqInfo(params) + ": " + parsed.error);
    return common.returnMessage(params, 400, parsed.error);
}
collection.find(parsed.query);

// A query that is already parsed, for example with EJSON
var badOp = common.findUnsafeMongoOperator(parsedQuery);
if (badOp) {
    return common.returnMessage(params, 400, common.unsafeQueryError(badOp));
}
```

These helpers block code execution, not access to other apps' data: add the `app_id` condition yourself.

---

## File Upload Security

### Validate File Types

The API drops uploaded files unless the plugin declares the path that takes them:

```javascript
plugins.uploadPaths.push({path: "/i/myfeature/upload"});
```

In the handler:

```javascript
// "upload" is the name of the form field the file was sent in
if (!params.files || !params.files.upload) {
    common.returnMessage(params, 400, 'Missing file');
    return;
}
var tmp_path = params.files.upload.path;
var type = params.files.upload.type;

// Whitelist allowed types
var allowedTypes = ["image/png", "image/gif", "image/jpeg"];

if (!allowedTypes.includes(type)) {
    // Delete the uploaded file
    fs.unlink(tmp_path, function() {});
    common.returnMessage(params, 400, 'Invalid file type');
    return;
}

// Additional: Verify file magic bytes match claimed type
// (type header can be spoofed)
```

### Sanitize Filenames

**Never use user-provided filenames directly**:

```javascript
// ❌ Dangerous: Path traversal possible
// User provides: "../../../etc/passwd"
var filename = params.qstring.filename;
fs.writeFile('/uploads/' + filename, data, callback);

// ✅ Safe: Sanitize filename
var safeFileName = common.sanitizeFilename(params.qstring.filename);
fs.writeFile('/uploads/' + safeFileName, data, callback);
```

`sanitizeFilename` removes control characters (including null bytes), the characters `/ \ ? < > : * | "`, and leading dots. It does not limit the length. When a path has to stay inside a folder, use `common.resolvePathInBase(basePath, inputPath)`, which returns `null` for a path outside it.

---

## Command Line Security

### The Vulnerability

```javascript
var exec = require('child_process').exec;

// ❌ DANGEROUS: Command injection
var scriptPath = userInput;  // User provides: "myscript.js; rm -rf /"
exec("nodejs " + scriptPath, callback);
// Executes: nodejs myscript.js; rm -rf /
```

### Prevention

**Use `spawn` with argument arrays**:

```javascript
var cp = require('child_process');

// ✅ Safe: No shell runs, so the argument is passed as is
var scriptPath = userInput;  // Even if: "myscript.js; rm -rf /"
var process = cp.spawn("nodejs", [scriptPath]);

process.on('close', function(code) {
    console.log('Exited with code:', code);
});

// The malicious input is treated as a literal filename
// nodejs will fail to find file named "myscript.js; rm -rf /"
```

Do not call `exec` or `execSync` with a built string, or `spawn` with `shell: true` and user input. ESLint (`security/detect-child-process`) only catches `exec`.

---

## CSV Injection Prevention

In a CSV file, a cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return can be read as a formula by a spreadsheet program.

### The Attack

A malicious user stores data like:
```
=cmd|' /C calc'!A0
```

When exported to CSV and opened in Excel, this launches the calculator (or worse).

### Prevention

Export through `api/parts/data/exports.js` (`fromData`, `fromDatabase`, `fromRequest`, `fromRequestQuery`) and never build CSV by hand. The module puts a `'` in front of such cells, headers included, whenever it writes CSV.

The function that does it, `preventCSVInjection`, is private to that module. It is meant for CSV only: xls, xlsx and JSON output holds typed values that are not read as formulas, so do not add it there.

---

## Brute Force Prevention

Protect authentication endpoints of the dashboard process from brute force attacks. For logins, build the key with `loginKey`, which trims the name and lowercases emails, so that different spellings of one login share a counter. On success, `resetForMember` clears the counters for both the username and the email.

```javascript
var preventBruteforce = require('../../../frontend/express/libs/preventBruteforce.js');

function login(req, res) {
    var username = req.body.username;
    var password = req.body.password;
    var key = preventBruteforce.loginKey(username);
    
    preventBruteforce.isBlocked("login", key, function(isBlocked, fails, err) {
        if (isBlocked) {
            res.status(429).json({error: "Too many failed attempts. Please try again later."});
            return;
        }
        
        authenticateUser(username, password, function(member) {
            if (member) {
                // Reset fail counters on successful login
                preventBruteforce.resetForMember(member);
                // ... complete login
            } else {
                // Increment fail counter
                preventBruteforce.fail("login", key);
                res.status(401).json({error: "Invalid credentials"});
            }
        });
    });
}
```

### Rate Limiting

Both processes have a limiter per IP address, set in the `security` settings:

- **API:** `api_rate_limit_requests` and `api_rate_limit_window`. It is **off by default** (both are 0), is read when a worker starts, and does not cover `/i` and `/i/bulk`.
- **Dashboard:** `dashboard_rate_limit_requests` and `dashboard_rate_limit_window`, 500 requests per 60 seconds by default. It applies in production mode only, and not to static files.

Do not rely on the API limiter for an endpoint that needs throttling. Give it its own with `rate-limiter-flexible`, as `api/api.js` does. `RateLimiterMemory` counts per worker process.

---

## Security Checklist

Before submitting code, verify:

- [ ] All API endpoints use appropriate validation methods
- [ ] All database operations include `app_id` where applicable
- [ ] User credentials are cast to strings
- [ ] Queries from requests are validated with `parseUserQuery` or `findUnsafeMongoOperator`
- [ ] File uploads validate type and sanitize filename
- [ ] Command line arguments use `spawn` with arrays
- [ ] CSV exports go through `api/parts/data/exports.js`
- [ ] Authentication endpoints have brute force protection
- [ ] No `v-html` with unsanitized user input
- [ ] Sensitive data is not logged

---

## Reporting Security Issues

If you discover a security vulnerability:

1. **DO NOT** create a public GitHub issue
2. Email security@count.ly with details, or use GitHub's private vulnerability reporting
3. Include steps to reproduce
4. Allow time for a fix before disclosure

See [SECURITY.md](../SECURITY.md) in the repository root for more information.
